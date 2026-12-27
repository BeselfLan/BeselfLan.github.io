// The words the panels, the search and the Terminal share for content: kinds,
// categories and years (ADR-0035). Only type imports. It never enters the
// page's first chunk, so nothing under os/ or app/ and no app's index.ts may
// import a value from here.

import type { EntryKind, EntryPeriod, SkillCategory } from "@beself/content";

export const KIND_LABEL: Readonly<Record<EntryKind, string>> = {
  project: "Project",
  competition: "Competition",
  hackathon: "Hackathon",
  experience: "Experience",
  volunteer: "Volunteer",
};

/** The singular name of a category. */
export const CATEGORY_LABEL: Readonly<Record<SkillCategory, string>> = {
  language: "Language",
  framework: "Framework",
  library: "Library",
  tool: "Tool",
  practice: "Practice",
};

/** U+00B7 with a space on each side. */
export const SEPARATOR = " · ";

/**
 * The years of a period: only years, never months. One year (or the same year
 * twice) is "2024", a range is "2023–2024" (an en dash, U+2013), an open end is
 * "2026–present". Null for an unknown start.
 */
export function years(period: EntryPeriod): string | null {
  if (period.start === "unknown") return null;
  const from = period.start.slice(0, 4);
  if (period.end === undefined) return from;
  if (period.end === "present") return `${from}–present`;
  const to = period.end.slice(0, 4);
  return to === from ? from : `${from}–${to}`;
}

/** "Project · 2026–present", or the label alone when there are no years. */
export function withYears(label: string, period?: EntryPeriod): string {
  const range = period ? years(period) : null;
  return range === null ? label : `${label}${SEPARATOR}${range}`;
}
