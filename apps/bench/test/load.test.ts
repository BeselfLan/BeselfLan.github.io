import { describe, expect, it } from "vitest";
import { options, rounds } from "../src/load.ts";

describe("load", () => {
  it("takes five rounds of both profiles unless told otherwise", () => {
    expect(options([])).toEqual({
      targets: [],
      rounds: 5,
      profiles: ["desktop", "phone"],
      check: false,
    });
    expect(options(["a", "b", "--rounds", "2", "--profile", "phone"])).toEqual({
      targets: ["a", "b"],
      rounds: 2,
      profiles: ["phone"],
      check: false,
    });
    for (const wrong of [
      ["--rounds", "0"],
      ["--profile", "tablet"],
    ]) {
      expect(() => options(wrong)).toThrow("usage");
    }
  });

  it("takes each target in turn in every round", async () => {
    const visits: string[] = [];
    const found = await rounds(
      2,
      ["desktop", "phone"],
      ["new", "old"],
      async (target, profile) => {
        visits.push(`${target} ${profile}`);
        return { visit: visits.length };
      },
    );
    const round = ["new desktop", "old desktop", "new phone", "old phone"];
    expect(visits).toEqual([...round, ...round]);
    expect(found.phone[1]).toEqual([{ visit: 4 }, { visit: 8 }]);
  });
});
