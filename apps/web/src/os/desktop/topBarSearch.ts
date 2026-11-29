import type { ContentProvider } from "@/content/provider";
import type { SearchResult } from "@/lib/search";
import { getApp } from "../apps/registry";

// The model of the top-bar search (#171, child 1 of 3, #174). It holds
// everything the search needs except its markup: the copy, the rows, the icon
// of each row, the loader, and the call that opens a row. The field (#175) and
// the phone sheet (#177) render it. It is a plain module: no JSX and no React
// state, so a node test can read it.
//
// Rows keep `searchContent`'s order (S1): one flat list, no headings, and row 0
// is the best match, which the UI preselects, so Enter opens it. A row's detail
// line names its kind.
//
// Nothing here may import `lib/search`, `content/static` or the content package
// as a value (D6, plan 8.3). They load through a dynamic `import()` on first
// focus or hover, and this file takes `lib/search` as a type only. The registry
// is not a cost: it is already in the first chunk through the bar and the dock.
//
// Plan 3.4: nothing outside `apps/<id>/` uses an app's internals, so this file
// draws nothing from the Projects or Skills folders (EntryIcon, SkillIcon). A
// row has an image, from the registry or from public/icons/entries, or a ring.

// Copy (D1, D5, S2). The strings live here and the components render them as
// expressions: a quote typed into JSX text trips react/no-unescaped-entities.

/** The field's accessible name and, on a phone, the button's label. */
export const SEARCH_LABEL = "Search";

export const SEARCH_PLACEHOLDER = "Search projects, skills, experience";

/** The label before the example chips, shown while the field is empty. */
export const TRY_LABEL = "Try:";

/**
 * The example chips. A chip fills the field with its text, and each one is the
 * name of a skill, so it finds that skill first. They teach that the search
 * works by technology.
 */
export const EXAMPLE_QUERIES = ["Python", "React", "C", "PostgreSQL"] as const;

/**
 * The shortcut hint for a platform string, such as `navigator.platform`: `⌘K`
 * on Apple platforms and `Ctrl K` elsewhere. It reads no global, so the caller
 * picks it after mount and the server render never differs from the client's.
 * The match is case-insensitive and by prefix, so `macOS` from
 * `navigator.userAgentData` counts too.
 */
export function shortcutHint(platform: string): "⌘K" | "Ctrl K" {
  return /^(mac|iphone|ipad|ipod)/i.test(platform) ? "⌘K" : "Ctrl K";
}

/** What the dropdown says when nothing matched. The query is trimmed. */
export function noMatchesText(query: string): string {
  return `No matches for "${query.trim()}". Try a project name or a language like Python.`;
}

// Rows

/** A row's icon. Both kinds are decorative: the title says what the row is. */
export type SearchIcon =
  { type: "image"; src: string } | { type: "ring"; color: string };

/** A piece of a title. `match` is true for the part the query matched. */
export interface TitlePart {
  text: string;
  match: boolean;
}

/** One line of the dropdown or the sheet. */
export interface SearchRow {
  /** `result.key`, unique in a list. */
  key: string;
  title: string;
  /** The title split by the matched ranges. The texts join to `title`. */
  parts: readonly TitlePart[];
  /** The line under the title. It names the kind, such as `Project · 2026`. */
  detail: string;
  /** Decorative: the caller gives it an empty alt text. */
  icon: SearchIcon | null;
  /** What `openResult` takes. */
  result: SearchResult;
}

// lib/search's separator: U+00B7 with a space on each side.
const SEPARATOR = " · ";

/**
 * The detail line of a result. A skill's own detail is only its category
 * (`Language`), so it gets the kind in front: `Skill · Language`. Every other
 * record's detail already names its kind (`Project · 2026–present`, `App`,
 * `Education`) and is shown as it is.
 */
export function rowDetail(
  result: Pick<SearchResult, "source" | "detail">,
): string {
  return result.source === "skill"
    ? `Skill${SEPARATOR}${result.detail}`
    : result.detail;
}

/**
 * Splits a title at the ranges `matchRanges` gives (sorted, merged `[start,
 * end)` pairs). The parts alternate, never come out empty and always join to
 * `title`. A range is clamped to the title, and one that is empty or lies
 * inside the part before it is skipped.
 */
export function splitTitle(
  title: string,
  ranges: ReadonlyArray<readonly [number, number]>,
): TitlePart[] {
  const parts: TitlePart[] = [];
  let pos = 0;
  for (const [from, to] of ranges) {
    const start = Math.max(pos, Math.min(from, title.length));
    const end = Math.min(to, title.length);
    if (!(end > start)) continue;
    if (start > pos) {
      parts.push({ text: title.slice(pos, start), match: false });
    }
    const last = parts[parts.length - 1];
    if (last?.match && start === pos) {
      last.text += title.slice(start, end);
    } else {
      parts.push({ text: title.slice(start, end), match: true });
    }
    pos = end;
  }
  if (pos < title.length) parts.push({ text: title.slice(pos), match: false });
  return parts;
}

/** The registry icon of an app as an image, or null for an unknown app. */
function appIcon(appId: string): SearchIcon | null {
  const src = getApp(appId)?.icon;
  return src ? { type: "image", src } : null;
}

/**
 * The icon of a result. The module draws nothing from the app folders (plan
 * 3.4), so it has three kinds only:
 *  - A featured entry: its own `entry.icon`, because only featured entries
 *    have a drawn file under public/icons/entries (apps/projects
 *    entryIcon.ts `hasDrawnIcon`). Any other entry gets the Projects icon,
 *    since asking for its own path would 404.
 *  - A skill: a ring, a disc in the panel colour ringed in `skill.color`.
 *    Skills have no image file.
 *  - Anything else, which covers an app, education, a certification, a hobby
 *    (whose icon paths have no file) and any source added later: the icon of
 *    the result's target app. So an app shows its own, and the About records
 *    show About's.
 * It is a `switch` with a `default` on purpose: a new source must fall through
 * to its app's icon and not to null.
 */
export function iconFor(
  result: Pick<SearchResult, "source" | "id" | "target">,
  content: Pick<ContentProvider, "entry" | "skill">,
): SearchIcon | null {
  switch (result.source) {
    case "entry": {
      const entry = content.entry(result.id);
      if (entry?.featured) return { type: "image", src: entry.icon };
      return appIcon("projects");
    }
    case "skill": {
      const skill = content.skill(result.id);
      return skill ? { type: "ring", color: skill.color } : null;
    }
    default:
      return appIcon(result.target.appId);
  }
}
