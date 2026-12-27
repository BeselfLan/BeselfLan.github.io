import { describe, expect, it } from "vitest";
import { DEFAULT_SCRIPT } from "../scripts/tiny-model.ts";
import { tokenizer } from "./support.ts";

describe("the tokenizer", () => {
  it.each([
    [
      "Hello, I'm a language model,",
      [15496, 11, 314, 1101, 257, 3303, 2746, 11],
    ],
    [
      "I can't believe it's 2026!",
      [40, 460, 470, 1975, 340, 338, 1160, 2075, 0],
    ],
    [" naïve café 日本", [41492, 40304, 10545, 245, 98, 17312, 105]],
  ])("gives tiktoken's ids for %j, and the text back", (text, ids) => {
    expect(tokenizer.encode(text)).toEqual(ids);
    expect(tokenizer.decode(ids)).toBe(text);
  });

  it("keeps every space and line break", () => {
    const text = "a  b\n\nc \n d\t\u00a0e   ";
    expect(tokenizer.decode(tokenizer.encode(text))).toBe(text);
  });

  it("knows the id that ends a text", () => {
    expect(tokenizer.end).toBe(50256);
  });

  it("decodes the tiny model's own sentence", () => {
    expect(tokenizer.decode(DEFAULT_SCRIPT)).toBe(" I am a tiny model.\n");
  });
});
