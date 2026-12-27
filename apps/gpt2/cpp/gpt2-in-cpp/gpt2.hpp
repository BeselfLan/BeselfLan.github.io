// gpt2.hpp: the GPT-2 model: configuration, weights and forward pass.
#pragma once
#include <string>
#include <vector>

struct Config {
    int max_T;  // longest sequence the model supports (1024)
    int V;      // vocabulary size (50257)
    int L;      // number of transformer blocks (12)
    int NH;     // attention heads per block (12)
    int C;      // channels, i.e. the width of every token vector (768)
};

struct LayerWeights {
    const float *ln1_w, *ln1_b;        // [C], [C]
    const float *qkv_w, *qkv_b;        // [C, 3C], [3C]
    const float *proj_w, *proj_b;      // [C, C], [C]
    const float *ln2_w, *ln2_b;        // [C], [C]
    const float *fc_w, *fc_b;          // [C, 4C], [4C]
    const float *fcproj_w, *fcproj_b;  // [4C, C], [C]
};

struct GPT2 {
    Config cfg{};
    std::vector<float> params;                  // every weight, in file order, in one block of memory
    const float *wte = nullptr, *wpe = nullptr;  // [V, C], [max_T, C]
    std::vector<LayerWeights> layers;           // cfg.L entries
    const float *lnf_w = nullptr, *lnf_b = nullptr;  // [C], [C]

    void load(const std::string& path);

    // tokens[T] -> logits[T, V].
    // If trace is not null it holds (L + 1) * T * C floats: write the embedding to trace[0, T*C)
    // and the output of block i to trace[(i + 1) * T * C, (i + 2) * T * C).
    void forward(const int* tokens, int T, float* logits, float* trace = nullptr);

    // Exercise 9 (KV cache): process ONE token at position pos, reusing the keys and values of
    // positions 0..pos-1 saved by earlier calls.  Writes logits[V] for that position.
    std::vector<float> k_cache, v_cache;  // [L, max_T, C] each
    void forward_step(int token, int pos, float* logits);
};
