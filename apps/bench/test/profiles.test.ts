import { describe, expect, it } from "vitest";
import { minimumMs } from "../src/profiles.ts";

// The phone: 150 ms a round trip, 209,664 bytes a second.
const SECOND = 1638 * 128;

describe("the proven minimum", () => {
  it.each([
    ["all the bytes after one round trip", [SECOND, SECOND / 10], 1150],
    ["the scripts after two", [SECOND, SECOND - 1000], 300 + 1000 - 4.77],
    ["the late scripts after three", [SECOND, SECOND, SECOND], 1450],
    ["no bound from nothing", [SECOND, 0, 0], 1150],
  ])("is the largest bound: %s", (_name, bytes, ms) => {
    expect(minimumMs("phone", bytes)).toBeCloseTo(ms, 1);
  });
});
