import { describe, expect, it } from "vitest";
import { answerSentence, barShares, raceSentence, speedRatio } from "./result";

describe("speedRatio", () => {
  it("compares rows per measured ms, not rows", () => {
    expect(speedRatio({ rows: 100, ms: 2000 }, { rows: 300, ms: 3000 })).toBe(
      2,
    );
  });
});

describe("the result sentence", () => {
  const faster = (x: string) =>
    `Swapped loops: ${x}x the work in the same time, on this device.`;
  const slower = (x: string) => `Swapped loops: ${x}x slower on this device.`;
  const same = "About the same on this device.";

  it.each([
    [1.94, faster("1.9")],
    [1.151, faster("1.2")],
    [1.15, same],
    [1, same],
    [1 / 1.15, same],
    [0.86, slower("1.2")],
    [0.5, slower("2.0")],
  ])("%s", (ratio, sentence) => {
    expect(raceSentence(ratio)).toBe(sentence);
  });
});

describe("the answer sentence", () => {
  it.each([
    [0, "0.00001"],
    [0.000004, "0.00001"],
    [0.00001, "0.00001"],
    [0.000012, "0.00002"],
  ])("rounds %s up", (difference, shown) => {
    expect(answerSentence(difference)).toBe(`Same answer, to within ${shown}`);
  });

  it.each([0.0011, NaN, Infinity])("says when %s is too far", (difference) => {
    expect(answerSentence(difference)).toBe(
      "The two answers differ by more than 0.001.",
    );
  });
});

describe("the bars", () => {
  it("share one scale", () => {
    expect(barShares(100, 200, 400)).toEqual({ original: 0.25, swapped: 0.5 });
  });

  it("grow the scale instead of overflowing", () => {
    expect(barShares(100, 500, 400)).toEqual({ original: 0.2, swapped: 1 });
  });
});
