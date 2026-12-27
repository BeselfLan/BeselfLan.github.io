import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { firstExchange } from "./gpt2";

describe("firstExchange", () => {
  it("grows the list from 3 to 5 exchanges, then drops 3 at once", () => {
    const firsts = Array.from({ length: 10 }, (_, count) =>
      firstExchange(count),
    );
    expect(firsts).toEqual([0, 0, 0, 0, 0, 0, 3, 3, 3, 6]);
  });
});

describe("the contract file", () => {
  // Both the window and the service import it, and apps may import its values
  // (apps/web/eslint.config.mjs). So it must never bring anything with it.
  it("has no import", () => {
    const code = readFileSync(
      new URL("./gpt2.ts", import.meta.url),
      "utf8",
    ).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
    expect(code).toContain("firstExchange");
    expect(code).not.toMatch(/\bimport\b|\brequire\b|\bfrom\s*["']/);
  });
});
