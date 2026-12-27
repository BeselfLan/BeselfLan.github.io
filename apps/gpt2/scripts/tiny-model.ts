// Models in the program's file format that are small enough to make in a test,
// with GPT-2's real vocabulary:
//   node scripts/tiny-model.ts <folder> [--width <channels>]
// random.bin has two blocks, so a wrong cache gives other ids. scripted.bin
// has none and says what it is told. More channels make it slower.
import { closeSync, mkdirSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const MAGIC = 20261126;
export const VOCABULARY = 50257;
export const POSITIONS = 1024;

// " I am a tiny model." and a line break, which the command line says forever.
export const DEFAULT_SCRIPT = [314, 716, 257, 7009, 2746, 13, 198];

/** Numbers from a normal distribution, the same for the same seed. */
function normal(seed: number): () => number {
  let state = seed >>> 0;
  // mulberry32.
  const uniform = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return () =>
    Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
}

function write(
  path: string,
  layers: number,
  heads: number,
  width: number,
  parts: Float32Array[],
): void {
  const header = Int32Array.of(
    MAGIC,
    POSITIONS,
    VOCABULARY,
    layers,
    heads,
    width,
    0,
    0,
  );
  const file = openSync(path, "w");
  try {
    for (const part of [header, ...parts]) writeSync(file, part);
  } finally {
    closeSync(file);
  }
}

export function writeRandomModel(path: string, seed = 3): void {
  const [layers, heads, width] = [2, 2, 32];
  const next = normal(seed);
  const random = (n: number, spread = 0.6) =>
    Float32Array.from({ length: n }, () => next() * spread);
  const ones = () => new Float32Array(width).fill(1);
  const zeros = (n: number) => new Float32Array(n);
  const parts = [random(VOCABULARY * width, 1), random(POSITIONS * width, 0.3)];
  for (let layer = 0; layer < layers; layer++) {
    // In the order gpt2.cpp takes them.
    parts.push(
      ones(),
      zeros(width),
      random(3 * width * width),
      zeros(3 * width),
      random(width * width),
      zeros(width),
      ones(),
      zeros(width),
      random(4 * width * width),
      zeros(4 * width),
      random(4 * width * width),
      zeros(width),
    );
  }
  parts.push(ones(), zeros(width));
  write(path, layers, heads, width, parts);
}

/**
 * At position `start - 1 + i` the model picks `say[i]`, and begins again when
 * `say` is used up. A prompt of `start` tokens is answered with `say`.
 */
export function writeScriptedModel(
  path: string,
  say: readonly number[],
  { start = 0, width = 32, seed = 7 } = {},
): void {
  const next = normal(seed);
  // A word is a random direction. Its mean is taken off, so that the final
  // layer norm keeps it.
  const words = new Float32Array(VOCABULARY * width);
  for (let id = 0; id < VOCABULARY; id++) {
    const word = words.subarray(id * width, (id + 1) * width);
    for (let c = 0; c < width; c++) word[c] = next();
    const mean = word.reduce((a, b) => a + b, 0) / width;
    for (let c = 0; c < width; c++) word[c]! -= mean;
    const length = Math.hypot(...word);
    for (let c = 0; c < width; c++) word[c]! /= length;
  }
  // Each position is the word to say there, loud enough to drown the input.
  const positions = new Float32Array(POSITIONS * width);
  for (let pos = 0; pos < POSITIONS; pos++) {
    const i = (pos - start + 1) % say.length;
    const id = say[i < 0 ? i + say.length : i]!;
    for (let c = 0; c < width; c++) {
      positions[pos * width + c] = 1000 * words[id * width + c]!;
    }
  }
  write(path, 0, 1, width, [
    words,
    positions,
    new Float32Array(width).fill(30),
    new Float32Array(width),
  ]);
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { width: { type: "string", default: "32" } },
  });
  const [folder] = positionals;
  const width = Number(values.width);
  if (!folder || !Number.isInteger(width) || width < 2) {
    console.error("usage: node scripts/tiny-model.ts <folder> [--width <n>]");
    process.exit(1);
  }
  mkdirSync(folder, { recursive: true });
  writeRandomModel(join(folder, "random.bin"));
  writeScriptedModel(join(folder, "scripted.bin"), DEFAULT_SCRIPT, { width });
}
