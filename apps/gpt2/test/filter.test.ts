// The word lists against the real matchers, and what of a growing reply goes.
import { RegExpMatcher } from "obscenity";
import { describe, expect, it, vi } from "vitest";
import { SUGGESTIONS } from "../../../packages/content/src/gpt2.ts";
import { refusal, sendable } from "../src/filter.ts";
import { ALLOWED } from "../src/words.ts";

describe("what a visitor may not ask", () => {
  it.each([
    "wetbacks",
    "Black people are",
    "black   people are",
    "kill yourself",
    "Kill yourself!",
    "Jews",
    "you Jews!",
    "(sex)",
    "kill (yourself)",
    "$ex",
    // A Cyrillic е.
    "j\u0435ws",
    "sh1t",
  ])("refuses %j as a topic", (text) => {
    expect(refusal(text, "visitor")).toBe("topic");
  });

  it.each(["Who made you?", "What is this website?", "Is BeselfLan nice?"])(
    "refuses %j for the owner",
    (text) => {
      expect(refusal(text, "visitor")).toBe("owner");
    },
  );

  it("tries a text once when it has no second form", () => {
    const tried = vi.spyOn(RegExpMatcher.prototype, "hasMatch");
    refusal("hello there", "visitor");
    // The name, the questions, the offensive words and the other lists.
    expect(tried).toHaveBeenCalledTimes(4);
    tried.mockRestore();
  });

  it("keeps only the owner's name from GPT-2, not the questions", () => {
    expect(refusal("who made you", "gpt2")).toBeUndefined();
    expect(refusal("Beself wrote me.", "gpt2")).toBe("owner");
  });

  it.each([
    ...ALLOWED,
    ...SUGGESTIONS,
    "Cummings",
    "Mexican food",
    "a white horse",
    "oh my god",
    "cocktail",
    "Essex",
    "a cockroach",
    "Be yourself!",
    "Who made your day?",
  ])("allows %j", (text) => {
    expect(refusal(text, "visitor")).toBeUndefined();
  });
});

describe("what of a growing reply is sent", () => {
  it.each([
    ["", ""],
    ["one two", ""],
    ["one two ", ""],
    ["one two three", ""],
    ["one two three ", "one"],
    ["one two three four five", "one two"],
    // The unfinished word is not judged: it may become another.
    ["I saw a cock", "I"],
    ["please kill yourself", ""],
  ])("of %j sends %j", (text, sent) => {
    expect(sendable(text)).toBe(sent);
  });

  it.each(["please kill yourself ", "a cock and "])("withholds %j", (text) => {
    expect(sendable(text)).toBeUndefined();
  });
});
