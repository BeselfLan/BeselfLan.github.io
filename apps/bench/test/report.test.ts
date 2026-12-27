import { describe, expect, it } from "vitest";
import { flatten, median, noisy, table, type Samples } from "../src/report.ts";
import type { AppInfo } from "../src/registry.ts";
import type { Load } from "../src/site.ts";

const load: Load = {
  firstPaintMs: 100,
  readyMs: 700,
  blockedMs: 0,
  minimumMs: 280,
  bytes: { html: 1, scripts: 2048, beforeReady: 3072, total: 4096 },
};
const app = (id: string, name: string): AppInfo => ({
  id,
  name,
  control: "dock",
  hasLink: true,
});
const times = (ms: number) => ({ drawnMs: ms, seenMs: ms + 40 });

describe("a figure", () => {
  it("is the median of its samples", () => {
    expect(median([9, 1, 100])).toBe(9);
    expect(median([30, 1000, 10, 20])).toBe(25);
  });

  it("is noisy when lowest to highest is over 25% of the median", () => {
    expect(noisy([100, 100, 125])).toBe(false);
    expect(noisy([100, 100, 126])).toBe(true);
    expect(noisy([0, 0, 0])).toBe(false);
  });
});

describe("a table", () => {
  const visit = (ready: number) =>
    flatten({
      load: { ...load, readyMs: ready, minimumMs: ready - 400 },
      link: { projects: { ms: 900, minimumMs: 300 }, about: null },
      open: { a: { first: times(100), again: times(80) } },
    });
  const old: Samples = [
    flatten({ load, link: { projects: null, about: null }, open: {} }),
  ];
  const text = table(
    "desktop",
    [app("a", "Alpha"), app("projects", "Projects"), app("about", "About")],
    ["new", "old"],
    [[visit(700), visit(720), visit(1000)], old],
  );
  const row = (label: string) =>
    text.split("\n").find((line) => line.startsWith(`| ${label} |`));

  it("gives median, spread, the noisy mark and the lowest minimum", () => {
    expect(row("First load, ready")).toBe(
      "| First load, ready | 720 (700–1,000, noisy), min 300 | 700 (700–700), min 280 |",
    );
    expect(row("Alpha, first open")).toBe(
      "| Alpha, first open | 100 (100–100) / 140 (140–140) |  |",
    );
    expect(row("KB: scripts of the first load")).toBe(
      "| KB: scripts of the first load | 2.0 (2.0–2.0) | 2.0 (2.0–2.0) |",
    );
  });

  it("leaves what a target does not have empty, never 0", () => {
    expect(row("Link to Projects")).toBe(
      "| Link to Projects | 900 (900–900), min 300 |  |",
    );
    expect(row("Link to About")).toBe("| Link to About |  |  |");
  });
});
