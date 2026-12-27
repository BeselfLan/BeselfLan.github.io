// @vitest-environment node
import type { EntryPeriod } from "@beself/content";
import { EntryKindSchema } from "@beself/content/schema";
import { describe, expect, it } from "vitest";
import {
  CATEGORY_LABEL,
  KIND_LABEL,
  SEPARATOR,
  withYears,
  years,
} from "./labels";

describe("years", () => {
  // The dash is U+2013, written out so the character is unambiguous.
  it.each<[string, EntryPeriod, string | null]>([
    ["one year", { start: "2024" }, "2024"],
    ["a range", { start: "2023", end: "2024" }, "2023–2024"],
    ["the same year twice", { start: "2022", end: "2022" }, "2022"],
    ["months in the same year", { start: "2024-01", end: "2024-06" }, "2024"],
    ["months in a range", { start: "2023-09", end: "2025-04" }, "2023–2025"],
    ["an open end", { start: "2026", end: "present" }, "2026–present"],
    [
      "an open end from a month",
      { start: "2021-09", end: "present" },
      "2021–present",
    ],
    ["an unknown start", { start: "unknown" }, null],
    ["an unknown start with an end", { start: "unknown", end: "2024" }, null],
  ])("%s", (_name, period, expected) => {
    expect(years(period)).toBe(expected);
  });
});

describe("KIND_LABEL", () => {
  it("has a label for every kind", () => {
    expect(Object.keys(KIND_LABEL).sort()).toEqual(
      [...EntryKindSchema.options].sort(),
    );
    expect(KIND_LABEL).toEqual({
      project: "Project",
      hackathon: "Hackathon",
      experience: "Experience",
      volunteer: "Volunteer",
      competition: "Competition",
    });
  });
});

describe("CATEGORY_LABEL", () => {
  it("names each category in the singular", () => {
    expect(CATEGORY_LABEL).toEqual({
      language: "Language",
      framework: "Framework",
      library: "Library",
      tool: "Tool",
      practice: "Practice",
    });
  });
});

describe("withYears", () => {
  it("puts the years after the label", () => {
    expect(SEPARATOR).toBe(" \u00b7 ");
    expect(withYears("Project", { start: "2026", end: "present" })).toBe(
      "Project \u00b7 2026\u2013present",
    );
  });

  it("gives the label alone without a period or a known start", () => {
    expect(withYears("Hobby")).toBe("Hobby");
    expect(withYears("Hobby", undefined)).toBe("Hobby");
    expect(withYears("Hobby", { start: "unknown", end: "2024" })).toBe("Hobby");
  });
});
