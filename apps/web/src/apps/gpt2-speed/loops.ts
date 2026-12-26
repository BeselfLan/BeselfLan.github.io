// The two inner loops of `matmul` in the owner's ops.cpp (GPT2-In-Cpp), ported
// to JavaScript line for line, for one token `t`: out[t][o] = b[o] + the sum
// over c of x[t][c] * W[c][o]. `originalRow` is the commented-out slow one and
// `swappedRow` the current one. The only change in work between them is the
// order: the original walks down W's columns (a stride of OC), and the swapped
// one walks along W's rows, the order it is stored in.
//
// Keep them as they are. code.ts shows these bodies in the window, and
// loops.test.ts fails when the two differ. This file has no imports.

export function originalRow(
  out: Float32Array,
  x: Float32Array,
  W: Float32Array,
  b: Float32Array,
  t: number,
  C: number,
  OC: number,
): void {
  for (let o = 0; o < OC; o++) {
    let sum = 0;
    for (let c = 0; c < C; c++) {
      sum += x[t * C + c] * W[c * OC + o];
    }
    out[t * OC + o] = sum + b[o];
  }
}

export function swappedRow(
  out: Float32Array,
  x: Float32Array,
  W: Float32Array,
  b: Float32Array,
  t: number,
  C: number,
  OC: number,
): void {
  for (let o = 0; o < OC; o++) {
    out[t * OC + o] = b[o];
  }
  for (let c = 0; c < C; c++) {
    for (let o = 0; o < OC; o++) {
      out[t * OC + o] += x[t * C + c] * W[c * OC + o];
    }
  }
}

export const LOOPS = { original: originalRow, swapped: swappedRow };
