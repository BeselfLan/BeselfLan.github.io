// ops.cpp: Exercises 3 and 5. Implement each operation, then run ./test_ops.
#include "ops.hpp"

#include <cmath>
#include <cstring>
#include <vector>
#include <limits>

#include "testlib.hpp"

using namespace std;

// x: [T, C] W: [C, OC] b[OC,]
void matmul(float* out, const float* x, const float* W, const float* b, int T, int C, int OC) {
    PROFILE("matmul");
    // TODO (Exercise 3): out[t][o] = b[o] + sum over c of x[t][c] * W[c][o]
    
    // // slow matmul
    // for (int t = 0; t < T; t++) {
    //     for (int o = 0; o < OC; o++) {
    //         sum = 0.0f;
    //         for (int c = 0; c < C; c++) {
    //             sum += x[t * C + c] * W[c * OC + o];
    //         }
    //         out[t * OC + o] = sum + b[o];
    //     }
    // }

    // fast matmul from looping contiguous memory
    #pragma omp parallel for
    for (int t = 0; t < T; t++) {
        for (int o = 0; o < OC; o++) {
            out[t * OC + o] = b[o];
        }
        for (int c = 0; c < C; c++) {
            for (int o = 0; o < OC; o++) {
                out[t * OC + o] += x[t * C + c] * W[c * OC + o];
            }
        }
    }
}

// out [T, C], g [C,], b [C,]
void layernorm(float* out, const float* x, const float* gamma, const float* beta, int T, int C) {
    PROFILE("layernorm");
    // TODO (Exercise 3)

    vector<float> mean(T, 0.0f);

    for (int t = 0; t < T; t++) {
        for (int c = 0; c < C; c++) {
            mean[t] += x[t * C + c];
        }
        mean[t] /= C;
    }

    vector<float> var(T, 0.0f);
    float diff;

    for (int t = 0; t < T; t++)
    {
        for (int c = 0; c < C; c++) {
            diff = x[t * C + c] - mean[t];
            var[t] += diff * diff;
        }
        var[t] /= C;
    }

    for (int t = 0; t < T; t++) {
        for (int c = 0; c < C; c++) {
            out[t * C + c] = ((x[t * C + c] - mean[t]) / sqrt(var[t] + 1e-5)) * gamma[c] + beta[c];
        }
    }
    
}

// X [T, C]
void gelu(float* out, const float* x, int N) {
    PROFILE("gelu");
    // TODO (Exercise 3)

    for (int n = 0; n < N; n++) {
        out[n] = 0.5 * x[n] * (1 + tanh(sqrt(2 / M_PI) * (x[n] + 0.044715f * x[n] * x[n] * x[n])));
    }
}

// call on each row length N
void softmax(float* out, const float* x, int N) {
    // TODO (Exercise 3). No PROFILE here: attention calls this thousands of times.

    float e_max = x[0];
    float e_sum = 0;

    for (int n = 1; n < N; n++) {
        if (x[n] > e_max) {
            e_max = x[n];
        }
    }

    for (int n = 0; n < N; n++) {
        out[n] = exp(x[n] - e_max);
        e_sum += out[n];
    }

    for (int n = 0; n < N; n++) {
        out[n] /= e_sum;
    }
}

void attention(float* out, const float* qkv, int T, int C, int NH) {
    PROFILE("attention");
    // TODO (Exercise 5)

    vector<float> q(T * C);
    vector<float> k(T * C);
    vector<float> v(T * C);

    // get q, k, v
    for (int t = 0; t < T; t++) {
        for (int c = 0; c < 3 * C; c++) {
            if (c < C) {
                q[t * C + c] = qkv[t * 3 * C + c];
            } else if (c < 2 * C) {
                k[t * C + c - C] = qkv[t * 3 * C + c];
            } else {
                v[t * C + c - 2 * C] = qkv[t * 3 * C + c];
            }
        }
    }

    // get scores
    vector<float> scores(NH * T * T, 0.0f);
    int HS = C / NH;

    #pragma omp parallel for
    for (int nh = 0; nh < NH; nh++) {
        for (int t = 0; t < T; t++) {
            for (int hs = 0; hs < HS; hs++) {
                for (int t2 = 0; t2 < T; t2++) {
                    scores[(nh * T + t) * T + t2] += q[t * C + nh * HS + hs] * k[t2 * C + nh * HS + hs] / sqrt(HS);
                }
            }
        }
    }

    // apply mask
    vector<float> sm_scores(NH * T * T, 0.0f);
    const float neg_inf = -numeric_limits<float>::infinity();

    #pragma omp parallel for
    for (int nh = 0; nh < NH; nh++) {
        for (int t1 = 0; t1 < T; t1++) {
            for (int t2 = 0; t2 < T; t2++) {
                if (t2 > t1) {
                    scores[(nh * T + t1) * T + t2] = neg_inf;
                }
            }
            softmax(&sm_scores.data()[(nh * T + t1) * T] , &scores[(nh * T + t1) * T], T);
        }
    }

    // multiply with v
    #pragma omp parallel for
    for (int nh = 0; nh < NH; nh++) {
        for (int t = 0; t < T; t++) {
            for (int hs = 0; hs < HS; hs++) {
                float acc = 0.0f;
                for (int t2 = 0; t2 < T; t2++) {
                    acc += sm_scores[(nh * T + t) * T + t2] * v[t2 * C + nh * HS + hs];
                }
                out[t * C + nh * HS + hs] = acc;
            }
        }
    }
}

// x: [T, C], wte: [V, C]
void lm_head(float* logits, const float* x, const float* wte, int T, int C, int V) {
    PROFILE("lm_head");
    // TODO (Exercise 3)

    for (int t = 0; t < T; t++) {
        #pragma omp parallel for
        for (int v = 0; v < V; v++) {
            float sum = 0.0f;
            #pragma omp simd reduction(+ : sum) // allow compiler to rearrange addition order for optimization
            for (int c = 0; c < C; c++) {
                sum += x[t * C + c] * wte[v * C + c];
            }
            logits[t * V + v] = sum;
        }
    }    
}

void add(float* out, const float* a, const float* b, int N) {
    for (int i = 0; i < N; i++) out[i] = a[i] + b[i];
}
