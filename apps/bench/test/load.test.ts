import { describe, expect, it } from "vitest";
import { options, rounds } from "../src/load.ts";
import { onceMore, NETWORK_CHANGED } from "../src/retry.ts";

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

describe("a visit while the network changes", () => {
  it("is made once more", async () => {
    let visits = 0;
    const result = await onceMore(async () => {
      if (++visits === 1) throw new Error(`page.goto: ${NETWORK_CHANGED}`);
      return visits;
    });
    expect(result).toBe(2);
  });

  it("is made once more when only a file was lost", async () => {
    let visits = 0;
    const result = await onceMore(async (changed) => {
      if (++visits === 1) changed();
      return visits;
    });
    expect(result).toBe(2);
  });

  it("is an error the second time, and any other error at once", async () => {
    let visits = 0;
    const lost = onceMore(async (changed) => {
      visits++;
      changed();
    });
    await expect(lost).rejects.toThrow("two visits in a row");
    expect(visits).toBe(2);
    const other = onceMore(async () => {
      visits++;
      throw new Error("broken");
    });
    await expect(other).rejects.toThrow("broken");
    expect(visits).toBe(3);
  });
});
