import { describe, expect, it } from "vitest";
import { check, type Budgets } from "../src/budgets.ts";

const budgets: Budgets = {
  processor: "this one",
  limits: {
    desktop: {
      "load.readyMs": 1000,
      "open.first.seenMs": 200,
      "link.ms": 900,
      "load.bytes.scripts": 2048,
    },
  },
};
const run = (sample: Record<string, number>, processor = "this one") =>
  check({ desktop: [[sample]] }, ["abc"], processor, budgets);

describe("--check", () => {
  it("passes what is within its budgets", () => {
    const result = run({
      "load.readyMs": 1000,
      "open.a.first.seenMs": 200,
      "load.bytes.scripts": 2048,
    });
    expect(result).toEqual({
      text: "All 3 figures compared are within their budgets.",
      over: false,
    });
  });

  it("names the figure, the value and the budget of one over it", () => {
    const result = run({ "load.readyMs": 1001 });
    expect(result.over).toBe(true);
    expect(result.text).toContain(
      "Over budget: desktop, load.readyMs, abc: 1,001 ms against 1,000 ms",
    );
  });

  it("holds the budget of an open for every app", () => {
    const result = run({
      "open.a.first.seenMs": 100,
      "open.new-app.first.seenMs": 201,
    });
    expect(result.over).toBe(true);
    expect(result.text).toContain("open.new-app.first.seenMs");
  });

  it("holds one budget for every link", () => {
    const result = run({ "link.projects.ms": 900, "link.new.ms": 901 });
    expect(result.text).toBe(
      "Over budget: desktop, link.new.ms, abc: 901 ms against 900 ms",
    );
  });

  it("checks every target", () => {
    const two = {
      desktop: [[{ "load.readyMs": 900 }], [{ "load.readyMs": 1100 }]],
    };
    const result = check(two, ["new", "old"], "this one", budgets);
    expect(result.text).toContain("load.readyMs, old: 1,100 ms");
  });

  it("checks bytes on any processor, and times only on its own", () => {
    const sample = { "load.readyMs": 5000, "load.bytes.scripts": 1000 };
    const other = run(sample, "another");
    expect(other.over).toBe(false);
    expect(other.text).toContain("Times were left out");
    expect(run({ "load.bytes.scripts": 3072 }, "another").over).toBe(true);
  });
});
