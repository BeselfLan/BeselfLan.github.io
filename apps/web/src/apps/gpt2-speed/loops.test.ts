import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CODE } from "./code";
import { LOOPS, originalRow, swappedRow } from "./loops";
import { INPUTS, OUTPUTS } from "./race";

const BOTH = [
  ["original", originalRow],
  ["swapped", swappedRow],
] as const;

describe.each(BOTH)("the %s loops", (_name, row) => {
  // Two tokens of 2 inputs into 3 outputs, checked by hand. Token 0 of the
  // first output is 1*1 + 2*4 + 10 = 19.
  const x = new Float32Array([1, 2, 3, 4]);
  const W = new Float32Array([1, 2, 3, 4, 5, 6]);
  const b = new Float32Array([10, 20, 30]);

  it("give the hand-checked outputs, bias included", () => {
    // Not zero to begin with: an output must not add to what was there.
    const out = new Float32Array(6).fill(99);
    row(out, x, W, b, 0, 2, 3);
    expect([...out]).toEqual([19, 32, 45, 99, 99, 99]);
    row(out, x, W, b, 1, 2, 3);
    expect([...out]).toEqual([19, 32, 45, 29, 46, 63]);
  });
});

describe("the two orders", () => {
  /** The indexes of W a loop reads for token 0, in order. */
  function reads(row: typeof originalRow): number[] {
    const seen: number[] = [];
    const W = new Proxy([1, 2, 3, 4, 5, 6], {
      get(target, key) {
        if (typeof key === "string") seen.push(Number(key));
        return Reflect.get(target, key) as number;
      },
    }) as unknown as Float32Array;
    row(
      new Float32Array(3),
      new Float32Array(2),
      W,
      new Float32Array(3),
      0,
      2,
      3,
    );
    return seen;
  }

  it("differ: down the columns, then along the rows", () => {
    expect(reads(LOOPS.original)).toEqual([0, 3, 1, 4, 2, 5]);
    expect(reads(LOOPS.swapped)).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe("at the real size", () => {
  const random = (n: number) =>
    Float32Array.from({ length: n }, () => Math.random() - 0.5);

  it("agree within 0.001 on every output", () => {
    const x = random(2 * INPUTS);
    const W = random(INPUTS * OUTPUTS);
    const b = random(OUTPUTS);
    const outputs = BOTH.map(([, row]) => {
      const out = new Float32Array(2 * OUTPUTS);
      row(out, x, W, b, 0, INPUTS, OUTPUTS);
      row(out, x, W, b, 1, INPUTS, OUTPUTS);
      return out;
    });
    let largest = 0;
    let moved = 0;
    for (let i = 0; i < 2 * OUTPUTS; i++) {
      largest = Math.max(largest, Math.abs(outputs[0][i] - outputs[1][i]));
      if (outputs[0][i] !== b[i % OUTPUTS]) moved++;
    }
    expect(largest).toBeLessThan(0.001);
    expect(moved).toBeGreaterThan(OUTPUTS);
  });
});

describe("what the window shows", () => {
  // jsdom gives import.meta a URL that is not a file URL, so use its dirname.
  const source = readFileSync(join(import.meta.dirname, "loops.ts"), "utf8");

  /** The lines between a function's `): void {` and its closing brace. */
  function body(name: string): string[] {
    const from = source.indexOf(`function ${name}(`);
    const start = source.indexOf("): void {\n", from) + "): void {\n".length;
    const end = source.indexOf("\n}\n", start);
    return source
      .slice(start, end)
      .split("\n")
      .map((line) => line.replace(/^ {2}/, ""));
  }

  it("is what runs", () => {
    expect(CODE.original.map((l) => l.text)).toEqual(body("originalRow"));
    expect(CODE.swapped.map((l) => l.text)).toEqual(body("swappedRow"));
  });

  it("marks the same two lines in both panels", () => {
    const marked = (side: "original" | "swapped") =>
      CODE[side]
        .filter((l) => l.swapped)
        .map((l) => l.text.trim())
        .sort();
    expect(marked("original")).toEqual([
      "for (let c = 0; c < C; c++) {",
      "for (let o = 0; o < OC; o++) {",
    ]);
    expect(marked("swapped")).toEqual(marked("original"));
    // Not the bias loop's `for`: the one inside the loop over `c`.
    expect(CODE.swapped[0].swapped).toBeUndefined();
  });
});
