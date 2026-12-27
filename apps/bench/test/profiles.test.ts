import { describe, expect, it } from "vitest";
import { minimumMs, type Crossing } from "../src/profiles.ts";

// The phone: 150 ms a round trip, 209,664 bytes a second.
const SECOND = 1638 * 128;
/** A file of `tenths` of a second of the line. */
const file = (
  askedMs: number,
  arrivedMs: number,
  tenths: number,
): Crossing => ({
  askedMs,
  arrivedMs,
  bytes: (tenths * SECOND) / 10,
});

describe("the soonest these files could have come, in their order", () => {
  it.each<[string, Crossing[], number, number]>([
    ["nothing before the start", [], 0, 0],
    ["a round trip before anything else", [], 100, 150],
    ["one file", [file(0, 1500, 10)], 1500, 1150],
    [
      "a script asked for while the HTML still arrives: not added up",
      [file(0, 1500, 10), file(200, 1600, 1)],
      1600,
      1250,
    ],
    [
      "or the script alone, after the round trip it waited for",
      [file(0, 500, 1), file(200, 1800, 10)],
      1800,
      1300,
    ],
    [
      "one file after another: a round trip each",
      [file(0, 300, 1), file(200, 500, 1), file(600, 1000, 1)],
      1000,
      650,
    ],
    [
      "not a file that had not arrived",
      [file(0, 300, 1), file(200, 9000, 100)],
      1000,
      250,
    ],
  ])("%s", (_name, files, end, ms) => {
    expect(minimumMs("phone", files, end)).toBeCloseTo(ms, 1);
  });
});
