// Content search, shared by the top-bar search (#171) and the Terminal (#172).
//
// It is a pure module (#169, D1): no React, no DOM, no store and no registry
// import. Every import below is `import type`, so loading it pulls in only the
// code in this file. Callers load it with a dynamic `import()`, so neither this
// file nor the content package it is given sits in the page's first chunk
// (plan 8.3). The app list comes in as an argument for the same reason: the
// registry imports React.
//
// `buildSearchIndex` turns the content provider and the app list into records.
// `searchContent` ranks them for a query, and `matchRanges` finds the parts of
// a text that matched, with the same folding, so a caller's bold text can never
// disagree with the match.
//
// Three rules shape the records (#178). One Contact record opens About. The
// words "contact", "email" and "github", "linkedin" when the profile has that
// address, the profile's email and its GitHub handle all find it, but it never
// shows the email. An entry's bullets match at
// the lowest rank. The Hello template app is left out.

import type {
  Entry,
  EntryKind,
  EntryPeriod,
  SkillCategory,
} from "@beself/content";
import type { ProjectsArgs } from "@/apps/projects";
import type { SkillsArgs } from "@/apps/skills";
import type { ContentProvider } from "@/content/provider";
import type { AnyAppDefinition } from "@/os/apps/types";

/** The group a result belongs to. A competition counts as a project. */
export type SearchKind =
  | "project"
  | "hackathon"
  | "experience"
  | "volunteer"
  | "skill"
  | "app"
  | "about";

/** The collection a record came from. */
export type SearchSource =
  | "entry"
  | "skill"
  | "app"
  | "education"
  | "certification"
  | "hobby"
  | "contact";

/** What to pass to `openApp`. `args` is left out when the app takes none. */
export interface SearchTarget {
  appId: string;
  args?: ProjectsArgs | SkillsArgs;
}

export interface SearchResult {
  /** `${source}:${id}`. Unique in an index. */
  key: string;
  kind: SearchKind;
  source: SearchSource;
  /**
   * The entry, skill, app, education or hobby id, or `contact` for the Contact
   * record. A certification has none, so it carries its 0-based index in the
   * content list, as a string.
   */
  id: string;
  title: string;
  /** One short line, such as `Project · 2026–present`, `Language` or `App`. */
  detail: string;
  /** A new object, with a new `args` object, on every `searchContent` call. */
  target: SearchTarget;
}

/** The parts of the provider the index reads. */
export type SearchContent = Pick<
  ContentProvider,
  "profile" | "entries" | "skills" | "education" | "certifications" | "hobbies"
>;

/** The parts of an app definition the index reads. */
export type SearchApp = Pick<
  AnyAppDefinition,
  "id" | "name" | "dock" | "showInAppGrid"
>;

export interface SearchOptions {
  /** How many results to return at most. Defaults to `DEFAULT_LIMIT`. */
  limit?: number;
}

/** One searchable record. Callers read `SearchIndex.size` only. */
export interface IndexedRecord {
  key: string;
  kind: SearchKind;
  source: SearchSource;
  id: string;
  title: string;
  detail: string;
  appId: string;
  args?: ProjectsArgs | SkillsArgs;
  /** Title-like fields, folded: the title or name, the boot label, ids. */
  names: readonly string[];
  /** The names, ids and aliases of the entry's tech skills, folded. */
  tech: readonly string[];
  /** Folded. Empty for records without a summary. */
  summary: string;
  /** The entry's bullets, folded. Empty for every other record. */
  bullets: readonly string[];
  /** Tie order across kinds: skill 0, entry 1, app 2, about 3. */
  group: number;
  featured: boolean;
  /** The position inside its group, which is the content order. */
  order: number;
}

export interface SearchIndex {
  readonly size: number;
  readonly records: readonly IndexedRecord[];
}

/** How many results `searchContent` returns when no `limit` is given. */
export const DEFAULT_LIMIT = 8;

/**
 * Short names to skill ids. Each skill that exists takes its aliases as extra
 * names, and so does every entry that uses it. An alias whose skill does not
 * exist attaches to nothing. `ml` is left out: no skill is called machine
 * learning (#169).
 */
export const ALIASES: Readonly<Record<string, string>> = Object.freeze({
  js: "javascript",
  ts: "typescript",
  py: "python",
  "c++": "cpp",
  "c#": "csharp",
  asm: "mips-asm",
});

const GROUP = { skill: 0, entry: 1, app: 2, about: 3 } as const;

const KIND: Readonly<Record<EntryKind, SearchKind>> = {
  project: "project",
  competition: "project",
  hackathon: "hackathon",
  experience: "experience",
  volunteer: "volunteer",
};

const KIND_LABEL: Readonly<Record<EntryKind, string>> = {
  project: "Project",
  competition: "Competition",
  hackathon: "Hackathon",
  experience: "Experience",
  volunteer: "Volunteer",
};

// The Projects chip that lists each kind (filters.ts). A competition has no
// chip of its own, so it sits under Projects. The type fails the build if a
// chip is not one of the app's filters.
const CHIP: Readonly<Record<EntryKind, NonNullable<ProjectsArgs["filter"]>>> = {
  project: "project",
  competition: "project",
  hackathon: "hackathon",
  experience: "experience",
  volunteer: "volunteer",
};

// The singular category names of the Skills panel (skills/tabs.ts), repeated
// because lib imports only types from app folders.
const CATEGORY_LABEL: Readonly<Record<SkillCategory, string>> = {
  language: "Language",
  framework: "Framework",
  library: "Library",
  tool: "Tool",
  practice: "Practice",
};

const SEPARATOR = " · ";

/**
 * Lower case, no accents, one space between words, no space at the ends. The
 * query and every field go through it before they are compared.
 */
function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * "2026", "2021–2024" or "2026–present", as in projects/detail.ts
 * `periodLabel` (copied, because lib imports no app code at runtime). Null for
 * an unknown start.
 */
function years(period: EntryPeriod): string | null {
  if (period.start === "unknown") return null;
  const from = period.start.slice(0, 4);
  if (period.end === undefined) return from;
  if (period.end === "present") return `${from}–present`;
  const to = period.end.slice(0, 4);
  return to === from ? from : `${from}–${to}`;
}

/**
 * The last non-empty path segment of a profile URL: `BeselfLan` for
 * `https://github.com/BeselfLan`. Copied from about/format.ts `handleOf`,
 * because lib imports no app code at runtime, as `years` is.
 */
function handleOf(url: string): string {
  try {
    const { pathname, hostname } = new URL(url);
    return pathname.split("/").filter(Boolean).at(-1) ?? hostname;
  } catch {
    return url.split("/").filter(Boolean).at(-1) ?? url;
  }
}

// The Contact record. Its title and detail never hold the email: a result row
// shows them, and the email is found by typing it.
const CONTACT_ID = "contact";
const CONTACT_TITLE = "Contact";
const CONTACT_WORDS: readonly string[] = ["contact", "email", "github"];

function detailOf(label: string, period?: EntryPeriod): string {
  const range = period ? years(period) : null;
  return range === null ? label : `${label}${SEPARATOR}${range}`;
}

/** The skill id to its folded aliases. Skills with none are absent. */
function aliasesBySkill(): Map<string, string[]> {
  const bySkill = new Map<string, string[]>();
  for (const [alias, skillId] of Object.entries(ALIASES)) {
    const list = bySkill.get(skillId) ?? [];
    list.push(fold(alias));
    bySkill.set(skillId, list);
  }
  return bySkill;
}

/** Entries by `order`; entries with the same `order` keep their array order. */
function byOrder(entries: readonly Entry[]): Entry[] {
  return entries
    .map((entry, position) => ({ entry, position }))
    .sort((a, b) => a.entry.order - b.entry.order || a.position - b.position)
    .map(({ entry }) => entry);
}

// Apps the index leaves out, by id. Hello is the developer template (plan 2.4),
// not portfolio content, so a visitor never needs to find it by search. It stays
// registered and in the App Grid.
const NOT_INDEXED: ReadonlySet<string> = new Set(["hello"]);

/**
 * Dock apps by `dock.order`, then the App Grid only apps in list order. The
 * template app is left out.
 */
function indexedApps(apps: readonly SearchApp[]): SearchApp[] {
  const listed = apps.filter((app) => !NOT_INDEXED.has(app.id));
  const docked = listed
    .map((app, position) => ({ app, position }))
    .filter(({ app }) => app.dock !== null)
    .sort(
      (a, b) =>
        (a.app.dock?.order ?? 0) - (b.app.dock?.order ?? 0) ||
        a.position - b.position,
    )
    .map(({ app }) => app);
  const gridOnly = listed.filter(
    (app) => app.dock === null && app.showInAppGrid,
  );
  return [...docked, ...gridOnly];
}

/**
 * Builds the records: every entry, skill, app with a dock or App Grid entry
 * (except the Hello template), education, certification and hobby, and one
 * Contact record. Build it once and keep it. The result is read-only.
 */
export function buildSearchIndex(
  content: SearchContent,
  apps: readonly SearchApp[],
): SearchIndex {
  const records: IndexedRecord[] = [];
  const aliases = aliasesBySkill();
  const skills = content.skills();
  const skillById = new Map(skills.map((s) => [s.id, s] as const));

  // Skills.
  skills.forEach((skill, order) => {
    records.push({
      key: `skill:${skill.id}`,
      kind: "skill",
      source: "skill",
      id: skill.id,
      title: skill.name,
      detail: CATEGORY_LABEL[skill.category],
      appId: "skills",
      args: { item: skill.id },
      names: [
        fold(skill.name),
        fold(skill.id),
        ...(aliases.get(skill.id) ?? []),
      ],
      tech: [],
      summary: "",
      bullets: [],
      group: GROUP.skill,
      featured: false,
      order,
    });
  });

  // Entries.
  byOrder(content.entries()).forEach((entry, order) => {
    const tech: string[] = [];
    for (const techId of entry.tech) {
      const skill = skillById.get(techId);
      if (!skill) continue;
      tech.push(
        fold(skill.name),
        fold(skill.id),
        ...(aliases.get(skill.id) ?? []),
      );
    }
    records.push({
      key: `entry:${entry.id}`,
      kind: KIND[entry.kind],
      source: "entry",
      id: entry.id,
      title: entry.title,
      detail: detailOf(KIND_LABEL[entry.kind], entry.period),
      appId: "projects",
      args: { item: entry.id, filter: CHIP[entry.kind] },
      names: [
        fold(entry.title),
        ...(entry.bootLabel ? [fold(entry.bootLabel)] : []),
        fold(entry.id),
      ],
      tech,
      summary: fold(entry.summary),
      bullets: entry.bullets.map(fold),
      group: GROUP.entry,
      featured: entry.featured,
      order,
    });
  });

  // Apps.
  indexedApps(apps).forEach((app, order) => {
    records.push({
      key: `app:${app.id}`,
      kind: "app",
      source: "app",
      id: app.id,
      title: app.name,
      detail: "App",
      appId: app.id,
      names: [fold(app.name), fold(app.id)],
      tech: [],
      summary: "",
      bullets: [],
      group: GROUP.app,
      featured: false,
      order,
    });
  });

  // Education, certifications, hobbies and the Contact record all open About.
  // `order` runs on across the four.
  let aboutOrder = 0;
  for (const school of content.education()) {
    records.push({
      key: `education:${school.id}`,
      kind: "about",
      source: "education",
      id: school.id,
      title: school.school,
      detail: detailOf("Education", school.period),
      appId: "about",
      names: [fold(school.school), fold(school.program), fold(school.id)],
      tech: [],
      summary: "",
      bullets: [],
      group: GROUP.about,
      featured: false,
      order: aboutOrder++,
    });
  }
  content.certifications().forEach((cert, index) => {
    records.push({
      key: `certification:${index}`,
      kind: "about",
      source: "certification",
      id: String(index),
      title: cert.name,
      detail: `Certification${SEPARATOR}${cert.issuer}`,
      appId: "about",
      names: [fold(cert.name)],
      tech: [],
      summary: "",
      bullets: [],
      group: GROUP.about,
      featured: false,
      order: aboutOrder++,
    });
  });
  for (const hobby of content.hobbies()) {
    records.push({
      key: `hobby:${hobby.id}`,
      kind: "about",
      source: "hobby",
      id: hobby.id,
      title: hobby.name,
      detail: detailOf("Hobby", hobby.period),
      appId: "about",
      names: [fold(hobby.name), fold(hobby.id)],
      tech: [],
      summary: "",
      bullets: [],
      group: GROUP.about,
      featured: false,
      order: aboutOrder++,
    });
  }

  // Contact, after the hobbies. It has no `args` key: About takes none.
  const profile = content.profile();
  records.push({
    key: `contact:${CONTACT_ID}`,
    kind: "about",
    source: "contact",
    id: CONTACT_ID,
    title: CONTACT_TITLE,
    detail: profile.linkedin
      ? "Email, GitHub and LinkedIn"
      : "Email and GitHub",
    appId: "about",
    names: [
      ...CONTACT_WORDS,
      ...(profile.linkedin ? ["linkedin"] : []),
      fold(profile.email),
      fold(handleOf(profile.github)),
    ],
    tech: [],
    summary: "",
    bullets: [],
    group: GROUP.about,
    featured: false,
    order: aboutOrder++,
  });

  return { size: records.length, records };
}

/** True when `q` starts a word of `field`: at the start or after a non-letter. */
function atWordStart(field: string, q: string): boolean {
  for (let i = field.indexOf(q); i !== -1; i = field.indexOf(q, i + 1)) {
    if (i === 0 || !/[\p{L}\p{N}]/u.test(field[i - 1])) return true;
  }
  return false;
}

/**
 * How well a folded string `q` matches a record, 1 (best) to 7, or Infinity for
 * no match. The first rule that fits decides:
 *   1. a title-like field equals it;
 *   2. a title-like field starts with it;
 *   3. a word of a title-like field starts with it;
 *   4. a word of one of the record's tech skills starts with it;
 *   5. a title-like field contains it;
 *   6. the summary contains it;
 *   7. a bullet of the entry contains it.
 */
function rankOf(record: IndexedRecord, q: string): number {
  const { names } = record;
  if (names.some((n) => n === q)) return 1;
  if (names.some((n) => n.startsWith(q))) return 2;
  if (names.some((n) => atWordStart(n, q))) return 3;
  if (record.tech.some((t) => atWordStart(t, q))) return 4;
  if (names.some((n) => n.includes(q))) return 5;
  if (record.summary.includes(q)) return 6;
  if (record.bullets.some((b) => b.includes(q))) return 7;
  return Infinity;
}

/**
 * The record's rank for the whole query, or Infinity when a word of the query
 * matches nowhere in it (every word must match, in any field). The rank is the
 * worst word's rank. With two or more words, a hit of the whole phrase, such as
 * a title that equals "flappy bird", can lift it.
 */
function rankFor(record: IndexedRecord, tokens: readonly string[]): number {
  let rank = 0;
  for (const token of tokens) {
    rank = Math.max(rank, rankOf(record, token));
    if (rank === Infinity) return Infinity;
  }
  if (tokens.length > 1)
    rank = Math.min(rank, rankOf(record, tokens.join(" ")));
  return rank;
}

function toResult(record: IndexedRecord): SearchResult {
  const target: SearchTarget = { appId: record.appId };
  if (record.args) target.args = { ...record.args };
  return {
    key: record.key,
    kind: record.kind,
    source: record.source,
    id: record.id,
    title: record.title,
    detail: record.detail,
    target,
  };
}

/**
 * The records that match `query`, best first, at most `limit` of them. The best
 * rank comes first (see `rankOf`). Equal ranks go to the skill before the
 * entries that use it (skill, entry, app, about; the Contact record counts as
 * about), then featured entries, then the content order. An empty or all-space
 * query returns nothing: the caller shows its own suggestions. A `limit` of 0,
 * below 0 or NaN returns nothing, a fraction rounds down and `Infinity`
 * returns every match.
 */
export function searchContent(
  index: SearchIndex,
  query: string,
  options: SearchOptions = {},
): SearchResult[] {
  const limit = options.limit ?? DEFAULT_LIMIT;
  if (!(limit > 0)) return [];
  const tokens = fold(query).split(" ").filter(Boolean);
  if (tokens.length === 0) return [];

  const hits: Array<{ record: IndexedRecord; rank: number }> = [];
  for (const record of index.records) {
    const rank = rankFor(record, tokens);
    if (rank !== Infinity) hits.push({ record, rank });
  }
  hits.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.record.group - b.record.group ||
      Number(b.record.featured) - Number(a.record.featured) ||
      a.record.order - b.record.order,
  );
  return hits.slice(0, Math.floor(limit)).map(({ record }) => toResult(record));
}

/**
 * Where the words of `query` occur in `text`, as `[start, end)` pairs of
 * indexes into `text`, sorted, with overlapping and touching ranges merged. It
 * folds the same way as the search, so the bold part of a result is the part
 * that matched. A mark that follows a matched letter counts as part of it.
 */
export function matchRanges(
  text: string,
  query: string,
): Array<[start: number, end: number]> {
  const tokens = fold(query).split(" ").filter(Boolean);
  if (tokens.length === 0) return [];

  // Fold one code point at a time, so every folded index maps back to the code
  // point it came from.
  let folded = "";
  const origin: number[] = [];
  let at = 0;
  for (const char of text) {
    const part = char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    for (let i = 0; i < part.length; i++) origin.push(at);
    folded += part;
    at += char.length;
  }

  const found: Array<[number, number]> = [];
  for (const token of tokens) {
    for (
      let i = folded.indexOf(token);
      i !== -1;
      i = folded.indexOf(token, i + 1)
    ) {
      const end = i + token.length;
      found.push([origin[i], end < origin.length ? origin[end] : text.length]);
    }
  }

  found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of found) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}
