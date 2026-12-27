// ops.hpp: the building blocks of GPT-2.
// All tensors are float32 and row-major: element [t][c] of a [T, C] tensor is x[t * C + c].
#pragma once

// out[T, OC] = x[T, C] @ W[C, OC] + b[OC].  b may be nullptr (no bias).
void matmul(float* out, const float* x, const float* W, const float* b, int T, int C, int OC);

// Layer normalization of each row, eps = 1e-5.  out, x: [T, C].  gamma, beta: [C].
void layernorm(float* out, const float* x, const float* gamma, const float* beta, int T, int C);

// GELU, tanh approximation (the version GPT-2 uses).  out, x: [N].  out may equal x.
void gelu(float* out, const float* x, int N);

// Softmax of one row of length N.  Must not overflow for large inputs.  out may equal x.
void softmax(float* out, const float* x, int N);

// Causal multi-head self-attention.
// qkv: [T, 3C]; row t is [q (C floats) | k (C floats) | v (C floats)].
// NH heads, each of size HS = C / NH; head h uses columns [h*HS, (h+1)*HS) of q, k and v.
// out: [T, C], the heads' outputs side by side.
void attention(float* out, const float* qkv, int T, int C, int NH);

// logits[T, V] = x[T, C] @ wte[V, C]^T.  GPT-2 reuses the token embedding as its output layer.
void lm_head(float* logits, const float* x, const float* wte, int T, int C, int V);

// out[i] = a[i] + b[i].  out may equal a.
void add(float* out, const float* a, const float* b, int N);
