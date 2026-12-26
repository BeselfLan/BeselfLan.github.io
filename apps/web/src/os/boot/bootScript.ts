// The boot log as data (plan 3.3, Appendix B).
//
// `buildBootScript` turns the content provider into one `BootLine` per log
// line: the flavour lines, then one group per kind of record, each with a
// header, then the summary. The projects group lists the featured entries and
// then one line for the rest (ADR-0028). It is pure: no React, no DOM, no
// store. Every string comes from the content package, so a phone number can
// never get in (D18); nothing here reads `info.txt`.
//
// Call it from a client effect, never at module scope and never during render
// (plan 9). The year and the jitter come from the clock and `Math.random`, and
// the server render and the first client render would disagree. Both are read
// only inside the call.

import type { Skill, SkillCategory } from "@beself/content";
import type { ContentProvider } from "@/content/provider";

// Timing (ADR-0027, which amends plan 3.3 and #73). A line's time grows with
// its words, so a long line stays on screen long enough to read. The header
// pauses count inside the total. Today's 56 lines take 12,054 ms;
// the band for today's content is 11-14 s, and bootScript.test.ts fails outside
// it, which is the cue to retune. Override: change the constants here, the one
// place they live, and update the ADR.

/** Time every line takes before its words are counted. */
export const LINE_BASE_MS = 60;
/** Time added per word of the printed text, without the status column. */
export const MS_PER_WORD = 22;
/** Least base time of a line: the log never flickers past a short line. */
export const LINE_MIN_MS = 120;
/** Most base time of a line: the longest line is not a stall. */
export const LINE_MAX_MS = 400;
/** Extra wait on a group header line, after the clamp. */
export const HEADER_PAUSE_MS = 200;
/** How far one line may stray from its base time: +/- 15 percent. */
export const JITTER = 0.15;
/** The lines never last longer than this, whatever the amount of content. */
export const LOG_MAX_MS = 15000;
/** How long the finished log stays on screen before the desktop fades in. */
export const END_HOLD_MS = 1500;

// A press during the boot makes the rest of it race past (ADR-0029). Override:
// change the constants here and update the ADR.

/** The remaining lines take this long together, at most. */
export const HURRY_MAX_MS = 1200;
/** Time per line when so few are left that the total above is no speed-up. */
export const HURRY_LINE_MS = 40;
/** The first fast line takes this many times as long as the last. */
export const HURRY_RAMP = 4;
/** How long a hurried log holds once it is finished. */
export const HURRY_HOLD_MS = 250;

export type BootStatus = "ok" | "info" | "warn" | "header" | "text";

export type BootGroup =
  | "flavour"
  | "projects"
  | "hackathons"
  | "experience"
  | "education"
  | "languages"
  | "skills"
  | "hobbies"
  | "summary";

export interface BootLine {
  /** Without the status column. */
  text: string;
  status: BootStatus;
  group: BootGroup;
  /** Whole milliseconds to wait before this line prints. */
  delayMs: number;
  /** Content ids this line reports. */
  ids: readonly string[];
}

export type BootSource = Pick<
  ContentProvider,
  "bootGroups" | "bootFlavour" | "profile" | "certifications"
>;

/**
 * What goes between the brackets of the status column. The flavour parser
 * matches `[${label}] ` and the boot screen renders `[${label}]`, so both
 * read this one table.
 */
export const STATUS_LABEL = {
  ok: "  OK  ",
  info: " INFO ",
  warn: " WARN ",
} as const;

/** One header per group that has records. Flavour and summary have none. */
const HEADERS: Readonly<Partial<Record<BootGroup, string>>> = {
  projects: "Loading my projects...",
  hackathons: "Loading hackathons...",
  experience: "Loading experience...",
  education: "Loading education...",
  languages: "Loading languages...",
  skills: "Loading skills...",
  hobbies: "Loading hobbies...",
};

/**
 * The hints that end the log, in order (ADR-0027). Fixed UI text with no
 * personal data, like HEADERS. "Skills", "Projects" and "About" are the names
 * of dock apps, and "Experience" is a filter in Projects; a unit test ties the
 * three app names to the registry.
 */
const HINTS: readonly string[] = [
  "Hint: open Skills for the languages and tools I use",
  "Hint: open Projects > Experience for the roles I've held",
  "Hint: open About for my education and how to reach me",
];

/**
 * The line that stands for the projects the log does not list (ADR-0028). Fixed
 * UI text with no personal data, like HINTS. "Projects" is the name of a dock
 * app, and a unit test ties it to the registry.
 */
function moreProjects(count: number): string {
  const noun = count === 1 ? "project" : "projects";
  return `...and ${count} more ${noun} (open Projects to see them all)`;
}

/** How a skill category reads in "Loaded <category>: ...". */
const CATEGORY_PLURAL: Readonly<Record<SkillCategory, string>> = {
  language: "languages",
  framework: "frameworks",
  library: "libraries",
  tool: "tools",
  practice: "practices",
};

/**
 * A line before layout. A `left` and `right` pair is padded so the right
 * parts start in one column; a line with plain `text` is printed as it is.
 */
type Draft = Omit<BootLine, "text" | "delayMs"> &
  ({ text: string } | { left: string; right: string });

interface Dated {
  start: string;
  end?: string;
}

const yearOf = (date: string): string => date.slice(0, 4);

/**
 * "2024-2029", or just "2026" when there is no end, the end is "present" or
 * the end is in the start year. Null when the start is "unknown".
 */
function years(period: Dated): string | null {
  if (period.start === "unknown") return null;
  const start = yearOf(period.start);
  if (period.end === undefined || period.end === "present") return start;
  const end = yearOf(period.end);
  return end === start ? start : `${start}-${end}`;
}

function withYears(label: string, period: Dated): string {
  const y = years(period);
  return y === null ? label : `${label} (${y})`;
}

function educationVerb(end: string | undefined, year: number): string {
  if (end === undefined || end === "present") return "Enrolled";
  return Number(yearOf(end)) > year ? "Enrolled" : "Graduated";
}

const FLAVOUR_PREFIXES = (
  Object.keys(STATUS_LABEL) as (keyof typeof STATUS_LABEL)[]
).map((status) => ({ status, prefix: `[${STATUS_LABEL[status]}] ` }));

/** "[  OK  ] Mounted ..." gets status ok. Anything else prints as it is. */
function flavourDraft(raw: string): Draft {
  for (const { status, prefix } of FLAVOUR_PREFIXES) {
    if (raw.startsWith(prefix)) {
      return {
        status,
        group: "flavour",
        ids: [],
        text: raw.slice(prefix.length),
      };
    }
  }
  return { status: "text", group: "flavour", ids: [], text: raw };
}

/** Puts the group's header in front of its lines, unless it has none. */
function section(group: BootGroup, lines: readonly Draft[]): Draft[] {
  const title = HEADERS[group];
  if (lines.length === 0 || title === undefined) return [...lines];
  return [{ status: "header", group, ids: [], text: title }, ...lines];
}

const service = (id: string): string => `Started ${id}.service`;

/** Whitespace-separated tokens: the label padding counts as nothing. */
const words = (text: string): number =>
  text.split(/\s+/).filter(Boolean).length;

const clamp = (value: number, least: number, most: number): number =>
  Math.min(most, Math.max(least, value));

/** A line as timing sees it: the printed text, without the status column. */
interface Timed {
  status: BootStatus;
  text: string;
}

/**
 * Whole-millisecond delays for the lines, in order (ADR-0027).
 *
 * 1. The base time of a line is LINE_BASE_MS + MS_PER_WORD times its words,
 *    held between LINE_MIN_MS and LINE_MAX_MS.
 * 2. Each base is multiplied by a jitter. The jittered values are rescaled so
 *    they sum to the sum of the bases: jitter moves time between lines but
 *    never changes the total. The clamp of step 1 comes before the jitter, so
 *    the random draws cannot change the total either.
 * 3. A header line adds HEADER_PAUSE_MS, after the clamp and with no jitter.
 * 4. If the sum is over LOG_MAX_MS, every value is scaled down to fit.
 * 5. Delays are differences of rounded running totals. Rounding each delay on
 *    its own would drift by tens of milliseconds over a long log.
 *
 * `random` is called once per line, in order, headers included. It is used
 * only in the formula, so a value of 1 is fine.
 */
function timeLines(lines: readonly Timed[], random: () => number): number[] {
  if (lines.length === 0) return [];

  const bases = lines.map((l) =>
    clamp(LINE_BASE_MS + MS_PER_WORD * words(l.text), LINE_MIN_MS, LINE_MAX_MS),
  );
  const jittered = bases.map((b) => b * (1 + JITTER * (2 * random() - 1)));
  const baseTotal = bases.reduce((sum, b) => sum + b, 0);
  const jitteredTotal = jittered.reduce((sum, j) => sum + j, 0);
  const weights = jittered.map(
    (j, i) =>
      (j * baseTotal) / jitteredTotal +
      (lines[i].status === "header" ? HEADER_PAUSE_MS : 0),
  );

  const total = weights.reduce((sum, w) => sum + w, 0);
  const fit = total > LOG_MAX_MS ? LOG_MAX_MS / total : 1;

  let elapsed = 0;
  let printed = 0;
  return weights.map((w) => {
    elapsed += w * fit;
    const at = Math.round(elapsed);
    const delay = at - printed;
    printed = at;
    return delay;
  });
}

/**
 * When each of the `count` lines left prints, in ms from the press (ADR-0029).
 * The time a line takes falls in a straight line, from HURRY_RAMP parts for the
 * first to one part for the last, so the log speeds up. The times are not
 * rounded: rounding would make some gaps grow by a millisecond.
 */
export function hurryTimes(count: number): number[] {
  const total = Math.min(HURRY_MAX_MS, count * HURRY_LINE_MS);
  const weights = Array.from(
    { length: count },
    (_, i) => HURRY_RAMP - ((HURRY_RAMP - 1) * i) / Math.max(1, count - 1),
  );
  const sum = weights.reduce((a, w) => a + w, 0);
  let elapsed = 0;
  return weights.map((w) => {
    elapsed += w;
    return (total * elapsed) / sum;
  });
}

/** An address as the log prints it: no protocol, "www." or trailing slash. */
function shortUrl(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
}

/**
 * Builds the boot log. `options.random` and `options.year` exist for tests;
 * the defaults are `Math.random` and the current year, read inside the call.
 * It never changes what the provider returns: `bootGroups()` is one shared
 * object, so every list here is a new array.
 */
export function buildBootScript(
  source: BootSource,
  options: { random?: () => number; year?: number } = {},
): BootLine[] {
  const year = options.year ?? new Date().getFullYear();
  const groups = source.bootGroups();
  const profile = source.profile();
  const certifications = source.certifications();

  const flavour = source.bootFlavour().map(flavourDraft);

  // The featured projects get a line each; the rest share one (ADR-0028).
  // filter copies, so the shared lists are never changed.
  const projects = groups.projects
    .filter((e) => e.featured)
    .map((e): Draft => ({
      status: "ok",
      group: "projects",
      ids: [e.id],
      left: `Mounted /projects/${e.id}`,
      right: withYears(e.bootLabel ?? e.title, e.period),
    }));
  const hidden = groups.projects.filter((e) => !e.featured);
  if (hidden.length > 0) {
    projects.push({
      status: "ok",
      group: "projects",
      ids: hidden.map((e) => e.id),
      text: moreProjects(hidden.length),
    });
  }

  const hackathons = groups.hackathons.map((e): Draft => ({
    status: "ok",
    group: "hackathons",
    ids: [e.id],
    left: service(e.id),
    right: withYears(e.bootLabel ?? e.title, e.period),
  }));

  const volunteers = groups.experience.filter((e) => e.kind === "volunteer");
  const experience: Draft[] = groups.experience
    .filter((e) => e.kind !== "volunteer")
    .map((e): Draft => ({
      status: "ok",
      group: "experience",
      ids: [e.id],
      left: service(e.id),
      right: withYears(e.bootLabel ?? e.title, e.period),
    }));
  if (volunteers.length > 0) {
    const labels = volunteers.map((e) => e.bootLabel ?? e.title);
    experience.push({
      status: "ok",
      group: "experience",
      ids: volunteers.map((e) => e.id),
      text: `Started volunteer: ${labels.join(", ")}`,
    });
  }

  const education = groups.education.map((e): Draft => ({
    status: "ok",
    group: "education",
    ids: [e.id],
    text: `${educationVerb(e.period.end, year)} ${e.school} -- ${withYears(e.program, e.period)}`,
  }));

  const languages = groups.languages.map((s): Draft => ({
    status: "ok",
    group: "languages",
    ids: [s.id],
    text: `Loaded ${s.name}`,
  }));

  // One line per category, in the order bootGroups() lists them.
  const byCategory = new Map<SkillCategory, Skill[]>();
  for (const s of groups.skills) {
    byCategory.set(s.category, [...(byCategory.get(s.category) ?? []), s]);
  }
  const skills = [...byCategory].map(([category, list]): Draft => ({
    status: "ok",
    group: "skills",
    ids: list.map((s) => s.id),
    text: `Loaded ${CATEGORY_PLURAL[category]}: ${list.map((s) => s.name).join(", ")}`,
  }));

  const hobbies = groups.hobbies.map((h): Draft => ({
    status: "ok",
    group: "hobbies",
    ids: [h.id],
    text: `${service(h.id)} (since ${yearOf(h.period.start)})`,
  }));

  const summary: Draft[] = [];
  if (certifications.length > 0) {
    summary.push({
      status: "info",
      group: "summary",
      ids: [],
      text: `Certifications: ${certifications.map((c) => c.name).join(", ")}`,
    });
  }
  summary.push(
    {
      status: "info",
      group: "summary",
      ids: [],
      // Two spaces between. No LinkedIn part when the profile has none.
      text: `Contact: ${[profile.email, profile.github, profile.linkedin]
        .flatMap((part) => (part === undefined ? [] : [shortUrl(part)]))
        .join("  ")}`,
    },
    ...HINTS.map((text): Draft => ({
      status: "info",
      group: "summary",
      ids: [],
      text,
    })),
    {
      status: "ok",
      group: "summary",
      ids: [],
      text: "Reached target BeselfOS Desktop",
    },
  );

  const drafts: Draft[] = [
    ...flavour,
    ...section("projects", projects),
    ...section("hackathons", hackathons),
    ...section("experience", experience),
    ...section("education", education),
    ...section("languages", languages),
    ...section("skills", skills),
    ...section("hobbies", hobbies),
    ...summary,
  ];

  // Right parts start in one column: the longest left part plus 2 spaces.
  const width =
    drafts.reduce((w, d) => ("left" in d ? Math.max(w, d.left.length) : w), 0) +
    2;

  const texts = drafts.map((d) =>
    "left" in d ? d.left.padEnd(width) + d.right : d.text,
  );
  const delays = timeLines(
    drafts.map((d, i) => ({ status: d.status, text: texts[i] })),
    options.random ?? Math.random,
  );

  return drafts.map((d, i): BootLine => ({
    text: texts[i],
    status: d.status,
    group: d.group,
    delayMs: delays[i],
    ids: d.ids,
  }));
}

/**
 * How long the boot-log stage lasts: the sum of the lines' delays, then the
 * hold on the finished log (ADR-0027), in ms. A log with no lines has no
 * stage. The hold is not part of the cap: LOG_MAX_MS limits the lines only.
 */
export function bootLogDuration(script: readonly BootLine[]): number {
  if (script.length === 0) return 0;
  return script.reduce((total, line) => total + line.delayMs, 0) + END_HOLD_MS;
}
