import { describe, expect, it } from "vitest";
import type { LOOPS } from "./loops";
import { OUTPUTS, runRace, RUN_MS, type RaceReport } from "./race";
import { speedRatio } from "./result";

// Fake loops add their cost to a fake time, so a race runs without computing.

interface Options {
  original: number;
  swapped: number;
  /** The clock's step in ms. 0 is exact. */
  step?: number;
  /** What the swapped loop writes, to make the outputs differ. */
  off?: number;
}

async function race({ original, swapped, step = 0, off = 0 }: Options) {
  let time = 3;
  const events: string[] = [];
  const reports: RaceReport[] = [];
  const loop =
    (name: "original" | "swapped", cost: number) => (out: Float32Array) => {
      time += cost;
      if (events.at(-1) !== name) events.push(name);
      if (name === "swapped") out[OUTPUTS - 1] = off;
    };
  const loops = {
    original: loop("original", original),
    swapped: loop("swapped", swapped),
  } as unknown as typeof LOOPS;
  await runRace({
    now: () => (step ? Math.floor(time / step) * step : time),
    pause: () => {
      events.push("pause");
      time += 1;
      return Promise.resolve();
    },
    report: (r) => {
      events.push("report");
      reports.push(r);
    },
    loops,
  });
  const done = reports.at(-1)!;
  if (done.kind !== "done") throw new Error("the race did not end");
  return { done, reports, events };
}

describe("the measuring", () => {
  it("holds with a clock that steps by 16 ms", async () => {
    const { done } = await race({ original: 4, swapped: 2, step: 16 });
    const ratio = speedRatio(done.original, done.swapped);
    expect(ratio).toBeGreaterThan(1.9);
    expect(ratio).toBeLessThan(2.1);
  });

  it("divides by the time that passed, not by the planned turn", async () => {
    // Two rows of 40 make a turn of 80 ms, not 50.
    const { done } = await race({ original: 40, swapped: 20 });
    const ratio = speedRatio(done.original, done.swapped);
    expect(Math.abs(ratio - 2)).toBeLessThan(0.02);
    expect(done.original.ms).toBe(done.original.rows * 40);
    expect(done.swapped.ms).toBe(done.swapped.rows * 20);
  });
});

describe("the turns", () => {
  it("alternate, original first, with a report and a pause after each", async () => {
    const { events, reports, done } = await race({ original: 4, swapped: 2 });
    // The two warm-ups, each with its pause, then turn after turn.
    const warmUp = ["original", "pause", "swapped", "pause"];
    expect(events.slice(0, 4)).toEqual(warmUp);
    const turns = events.slice(4, -1);
    const pair = [
      ...["original", "report", "pause"],
      ...["swapped", "report", "pause"],
    ];
    const pairs = turns.length / pair.length;
    expect(Number.isInteger(pairs)).toBe(true);
    expect(turns).toEqual(Array.from({ length: pairs }, () => pair).flat());
    // Only the last report says done.
    expect(events.at(-1)).toBe("report");
    expect(reports.filter((r) => r.kind === "done")).toHaveLength(1);
    expect(done.original.ms).toBeGreaterThanOrEqual(RUN_MS);
    expect(done.swapped.ms).toBeGreaterThanOrEqual(RUN_MS);
  });

  it("report a growing count of rows, with the warm-up left out", async () => {
    const { reports } = await race({ original: 4, swapped: 2 });
    const [first, second] = reports;
    // 13 rows of 4 ms are the first to pass 50 ms, 25 of 2 ms reach it.
    expect(first.original).toEqual({ rows: 13, ms: 52 });
    expect(first.swapped).toEqual({ rows: 0, ms: 0 });
    expect(second.swapped).toEqual({ rows: 25, ms: 50 });
  });
});

describe("the bars' scale", () => {
  it("is the rows the faster loop should finish", async () => {
    const { done } = await race({ original: 4, swapped: 2 });
    expect(Math.abs(done.target - 1000)).toBeLessThan(50);
  });
});

describe("the difference", () => {
  it("is the largest one between the two outputs", async () => {
    const { done } = await race({ original: 4, swapped: 2, off: 0.5 });
    expect(done.difference).toBe(0.5);
  });

  it("is 0 for equal outputs", async () => {
    const { done } = await race({ original: 4, swapped: 2 });
    expect(done.difference).toBe(0);
  });

  it("keeps a NaN", async () => {
    const { done } = await race({ original: 4, swapped: 2, off: NaN });
    expect(done.difference).toBeNaN();
  });
});
