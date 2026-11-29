import { flushSync } from "react-dom";
import type { ContentProvider } from "@/content/provider";
import type { SearchResult } from "@/lib/search";
import { apps, getApp } from "../apps/registry";
import { os } from "../store";
import { focusInto } from "./focusOrder";

type SearchLib = typeof import("@/lib/search");

// The model of the top-bar search (#171, child 1 of 3, #174). It holds
// everything the search needs except its markup: the copy, the rows, the icon
// of each row, the loader, and the call that opens a row. The field (#175) and
// the phone sheet (#177) render it. It is a plain module: no JSX and no React
// state.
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

/** The field's placeholder (D1). */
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

// The engine

/** What the engine is built from: the loaded `lib/search` and the content. */
export interface SearchModules {
  search: SearchLib;
  content: ContentProvider;
}

/** Turns a query into rows. It holds the index, so no UI ever sees it. */
export interface SearchEngine {
  /**
   * At most 8 rows, in `searchContent`'s rank order: never re-sorted or
   * grouped, so row 0 is the best match. Empty for an empty query.
   */
  rows(query: string): SearchRow[];
}

/**
 * Builds the index once, from the content and the registry's apps, and returns
 * the engine over it. The modules are arguments, so a test can pass the real
 * ones and the loader can pass what `import()` gave it.
 */
export function createSearchEngine({
  search,
  content,
}: SearchModules): SearchEngine {
  const index = search.buildSearchIndex(content, apps);
  return {
    rows(query) {
      return search.searchContent(index, query).map((result) => ({
        key: result.key,
        title: result.title,
        parts: splitTitle(
          result.title,
          search.matchRanges(result.title, query),
        ),
        detail: rowDetail(result),
        icon: iconFor(result, content),
        result,
      }));
    },
  };
}

/** What the dropdown or the sheet shows for a query. */
export type SearchView =
  /** An empty query: the `Try:` label and its chips. */
  | {
      type: "examples";
      label: typeof TRY_LABEL;
      queries: typeof EXAMPLE_QUERIES;
    }
  /** The engine is still loading: show nothing more (D6). */
  | { type: "pending" }
  | { type: "results"; rows: readonly SearchRow[] }
  | { type: "none"; text: string };

/**
 * Which of the four states a query is in. An empty or all-space query gives
 * the examples and needs no engine, so they show before the load lands. With a
 * query and no engine yet, it is `pending`.
 */
export function searchView(
  query: string,
  engine: SearchEngine | null,
): SearchView {
  if (query.trim() === "") {
    return { type: "examples", label: TRY_LABEL, queries: EXAMPLE_QUERIES };
  }
  if (engine === null) return { type: "pending" };
  const rows = engine.rows(query);
  if (rows.length === 0) return { type: "none", text: noMatchesText(query) };
  return { type: "results", rows };
}

// Loading (D6)

/** Loads the engine on first use, once. */
export interface SearchLoader {
  /**
   * The engine. Calls share one promise, so concurrent calls run the importer
   * once. A rejected load is forgotten, so the next call tries again.
   */
  load(): Promise<SearchEngine>;
  /** Starts the load and swallows a failure, for a hover or a focus. */
  preload(): void;
}

/**
 * A loader over `importer`. The default one is `searchLoader`; tests make their
 * own, because its promise is module state.
 */
export function createSearchLoader(
  importer: () => Promise<SearchModules>,
): SearchLoader {
  let pending: Promise<SearchEngine> | null = null;

  const load = (): Promise<SearchEngine> => {
    if (pending === null) {
      // The wrapper turns a synchronous throw of the importer into a rejection.
      const attempt = new Promise<SearchModules>((resolve) =>
        resolve(importer()),
      ).then(createSearchEngine);
      pending = attempt;
      // Registered before the caller's own handlers, so a caller that retries
      // from its catch finds the slot empty.
      attempt.catch(() => {
        if (pending === attempt) pending = null;
      });
    }
    return pending;
  };

  return {
    load,
    preload() {
      // The reset handler above already counts a rejection as handled. This
      // catch keeps preload quiet on its own if that ever changes.
      load().catch(() => {});
    },
  };
}

/**
 * The loader the field uses. The two `import()` calls are the only way this
 * file reaches `lib/search` and the content: see the top of the file.
 */
export const searchLoader: SearchLoader = createSearchLoader(() =>
  Promise.all([import("@/lib/search"), import("@/content/static")]).then(
    ([search, { staticContent }]) => ({ search, content: staticContent }),
  ),
);

/** `searchLoader.load`: the engine, loaded once. */
export const loadSearch: () => Promise<SearchEngine> = searchLoader.load;

/** `searchLoader.preload`: for the first focus or hover. */
export const preloadSearch: () => void = searchLoader.preload;

// Opening (S3)

/**
 * Opens a result's window, closes the App Grid, runs `close`, and moves
 * keyboard focus into the window (S3). It returns the window's id.
 *
 * The three store and React changes run inside one `flushSync`, as `commit` in
 * AltTab.tsx does, so the frame is drawn (a minimised one stays hidden until
 * React renders it, and a browser will not focus inside a hidden box) before
 * `focusInto` runs. The call is explicit because `useFocusFollowsWindow` moves
 * focus only when the focused window changes: with Skills already focused, a
 * search for "react" would leave focus on the emptied field. `close` is the
 * caller's own "clear the field and shut the dropdown", and it runs before the
 * focus move so a popover that gives focus back cannot take it from the window.
 *
 * `args` is copied on every call, never shared. The store freezes what it
 * keeps, and Projects resets its view only when its args are not `===` the old
 * ones, so a second open with the same object would do nothing (#165). A
 * target with no args is opened with one argument, not `{}` or `undefined`
 * (About takes none).
 *
 * For event handlers and promise callbacks: `flushSync` warns during a render
 * or an effect.
 */
export function openResult(
  result: Pick<SearchResult, "target">,
  close?: () => void,
): string {
  const { appId, args } = result.target;
  let id = "";
  flushSync(() => {
    id =
      args === undefined
        ? os.windows.openApp(appId)
        : os.windows.openApp(appId, { ...args });
    os.shell.setActivitiesOpen(false);
    close?.();
  });
  focusInto(id);
  return id;
}
