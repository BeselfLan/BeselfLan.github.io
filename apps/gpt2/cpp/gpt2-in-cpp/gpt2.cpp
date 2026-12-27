// gpt2.cpp: Exercises 4, 6 and 9.
#include "gpt2.hpp"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <algorithm>

#include "ops.hpp"

using namespace std;

void GPT2::load(const string& path) {
    FILE* f = fopen(path.c_str(), "rb");
    if (!f) {
        fprintf(stderr, "cannot open %s (run make_refs.py first)\n", path.c_str());
        exit(1);
    }

    int header[8];
    if (fread(header, sizeof(int), 8, f) != 8 || header[0] != 20261126) {
        fprintf(stderr, "%s: bad header\n", path.c_str());
        exit(1);
    }
    cfg = {header[1], header[2], header[3], header[4], header[5]};

    fseek(f, 0, SEEK_END);
    size_t n_floats = (ftell(f) - sizeof(header)) / sizeof(float);
    fseek(f, sizeof(header), SEEK_SET);
    params.resize(n_floats);
    if (fread(params.data(), sizeof(float), n_floats, f) != n_floats) {
        fprintf(stderr, "%s: truncated\n", path.c_str());
        exit(1);
    }
    fclose(f);

    // take(n) returns a pointer to the next n floats of params and moves past them.
    const float* p = params.data();
    auto take = [&p](size_t n) {
        const float* start = p;
        p += n;
        return start;
    };
    const size_t C = cfg.C, V = cfg.V, maxT = cfg.max_T;
    layers.resize(cfg.L);

    // TODO (Exercise 4): point wte, wpe, every field of layers[i], lnf_w and lnf_b into params,
    // in the order make_refs.py wrote them.  For example:  wte = take(V * C);

    wte = take(V * C);
    wpe = take(maxT * C);

    for (int i = 0; i < cfg.L; i++) {
        LayerWeights& l = layers[i];
        l.ln1_w = take(C);
        l.ln1_b = take(C);
        l.qkv_w = take(C * 3 * C);
        l.qkv_b = take(3 * C);
        l.proj_w = take(C * C);
        l.proj_b = take(C);
        l.ln2_w = take(C);
        l.ln2_b = take(C);
        l.fc_w = take(C * 4 * C);
        l.fc_b = take(4 * C);
        l.fcproj_w = take(4 * C * C);
        l.fcproj_b = take(C);
    }

    lnf_w = take(C);
    lnf_b = take(C);

    if (p != params.data() + params.size()) {
        fprintf(stderr, "load: used %td of %zu floats, so the order or a size is wrong\n",
        p - params.data(), params.size());
        exit(1);
    }
    printf("loaded %zu parameters: L=%d NH=%d C=%d V=%d\n", params.size(), cfg.L, cfg.NH, cfg.C, cfg.V);
}

void GPT2::forward(const int* tokens, int T, float* logits, float* trace) {
    // TODO (Exercise 6)

    int C = cfg.C;
    int OC = cfg.C * 3;
    int NH = cfg.NH;
    int V = cfg.V;

    vector<float> x(T * C, 0.0f);
    vector<float> norm(T * C, 0.0f);
    vector<float> qkv(T * C * 3, 0.0f);
    vector<float> atten(T * C, 0.0f);
    vector<float> proj(T * C, 0.0f);
    vector<float> norm2(T * C, 0.0f);
    vector<float> fc(T * C * 4, 0.0f);
    vector<float> g(T * C * 4, 0.0f);
    vector<float> mlp(T * C, 0.0f);
    vector<float> ln_f(T * C, 0.0f);

    // get x
    for (int t = 0; t < T; t++) {
        for (int c = 0; c < C; c++) {
            x[t * C + c] = wte[tokens[t] * C + c] + wpe[t * C + c];
        }
    }
    if (trace) copy(x.begin(), x.end(), trace);

    for (int i = 0; i < cfg.L; i++) {
        // normalization + attention

        LayerWeights& l = layers[i];

        layernorm(norm.data(), x.data(), l.ln1_w, l.ln1_b, T, C);
        matmul(qkv.data(), norm.data(), l.qkv_w, l.qkv_b, T, C, OC);
        attention(atten.data(), qkv.data(), T, C, NH);
        matmul(proj.data(), atten.data(), l.proj_w, l.proj_b, T, C, C);
        add(x.data(), x.data(), proj.data(), T * C);

        // mlp forward computation

        layernorm(norm2.data(), x.data(), l.ln2_w, l.ln2_b, T, C);
        matmul(fc.data(), norm2.data(), l.fc_w, l.fc_b, T, C, C * 4);
        gelu(g.data(), fc.data(), T * C * 4);
        matmul(mlp.data(), g.data(), l.fcproj_w, l.fcproj_b, T, C * 4, C);
        add(x.data(), x.data(), mlp.data(), T * C);

        if (trace) copy(x.begin(), x.end(), trace + (size_t)(i + 1) * T * C);
    }

    layernorm(ln_f.data(), x.data(), lnf_w, lnf_b, T, C);
    lm_head(logits, ln_f.data(), wte, T, C, V);
}

// logits is T x 3 * C
void GPT2::forward_step(int token, int pos, float* logits) {
    // TODO (Exercise 9)
    int max_T = cfg.max_T;
    int L = cfg.L;
    int C = cfg.C;
    int OC = cfg.C * 3;
    int NH = cfg.NH;
    int V = cfg.V;

    if (k_cache.empty() || v_cache.empty()) {
        k_cache.resize(L * max_T * C);
        v_cache.resize(L * max_T * C);
    }

    vector<float> x(C, 0.0f);
    vector<float> norm(C, 0.0f);
    vector<float> qkv(C * 3, 0.0f);
    vector<float> atten(C, 0.0f);
    vector<float> proj(C, 0.0f);
    vector<float> norm2(C, 0.0f);
    vector<float> fc(C * 4, 0.0f);
    vector<float> g(C * 4, 0.0f);
    vector<float> mlp(C, 0.0f);
    vector<float> ln_f(C, 0.0f);

    // get x
    for (int c = 0; c < C; c++) {
        x[c] = wte[token * C + c] + wpe[pos * C + c];
    }

    for (int i = 0; i < cfg.L; i++) {
        // normalization + attention

        LayerWeights& l = layers[i];

        layernorm(norm.data(), x.data(), l.ln1_w, l.ln1_b, 1, C);
        matmul(qkv.data(), norm.data(), l.qkv_w, l.qkv_b, 1, C, OC);

        for (int c = 0; c < C; c++) {
            k_cache[i * max_T * C + pos * C + c] = qkv[C + c];
            v_cache[i * max_T * C + pos * C + c] = qkv[2 * C + c];
        }

        // use kv cache to calculate atten
        const float* k = &k_cache[i * max_T * C];
        const float* vals = &v_cache[i * max_T * C];
        int HS = C / NH;

        #pragma omp parallel for
        for (int nh = 0; nh < NH; nh++) {
            // [k k k k - - -]^t * q, split k and q into NH sections (C/NH)
            // pos x NH, NH x 1 = score (pos x 1)
            vector<float> s((pos + 1), 0.0f);
            for (int t = 0; t <= pos; t++) {
                float sum = 0.0f;
                for (int hs = 0; hs < HS; hs++) {
                    sum += qkv[nh * HS + hs] * k[(t * NH + nh) * HS + hs];
                }
                s[t] = sum / sqrt(HS);
            }
            
            softmax(s.data(), s.data(), pos + 1);

            // [s s s s - - -] * [v1 v2 v3 v4 - - -]
            // 1 x pos, HS x pos = 1 x C
            for (int hs = 0; hs < HS; hs++) {
                float sum = 0.0f;
                for (int t = 0; t <= pos; t++) {
                    sum += s[t] * vals[(t * NH + nh) * HS + hs];
                }
                atten[nh * HS + hs] = sum;
            }
        }

        matmul(proj.data(), atten.data(), l.proj_w, l.proj_b, 1, C, C);
        add(x.data(), x.data(), proj.data(), 1 * C);

        // mlp forward computation

        layernorm(norm2.data(), x.data(), l.ln2_w, l.ln2_b, 1, C);
        matmul(fc.data(), norm2.data(), l.fc_w, l.fc_b, 1, C, C * 4);
        gelu(g.data(), fc.data(), 1 * C * 4);
        matmul(mlp.data(), g.data(), l.fcproj_w, l.fcproj_b, 1, C * 4, C);
        add(x.data(), x.data(), mlp.data(), 1 * C);
    }

    layernorm(ln_f.data(), x.data(), lnf_w, lnf_b, 1, C);
    lm_head(logits, ln_f.data(), wte, 1, C, V);
}
