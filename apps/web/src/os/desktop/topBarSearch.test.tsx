import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { staticContent } from "@/content/static";
import * as search from "@/lib/search";
import type { SearchResult } from "@/lib/search";
import { apps, getApp } from "../apps/registry";
import {
  createSearchEngine,
  createSearchLoader,
  EXAMPLE_QUERIES,
  iconFor,
  loadSearch,
  noMatchesText,
  rowDetail,
  SEARCH_LABEL,
  SEARCH_PLACEHOLDER,
  searchView,
  shortcutHint,
  splitTitle,
  TRY_LABEL,
  type SearchModules,
} from "./topBarSearch";

// The search model of the top bar (#174). The real index is built from the real
// content and the real registry, so a content or app change that breaks a
// row's text, icon or target shows up here. Nothing pins `index.size`, the list
// of app records or any row past [0]: #172 changes lib/search.

const index = search.buildSearchIndex(staticContent, apps);
const modules: SearchModules = { search, content: staticContent };
const engine = createSearchEngine(modules);
const publicDir = join(import.meta.dirname, "../../../public");

describe("the copy", () => {
  it("is the decided text, in the decided order", () => {
    expect(SEARCH_LABEL).toBe("Search");
    expect(SEARCH_PLACEHOLDER).toBe("Search projects, skills, experience");
    expect(TRY_LABEL).toBe("Try:");
    expect(EXAMPLE_QUERIES).toEqual(["Python", "React", "C", "PostgreSQL"]);
  });

  it("builds the no-match line with straight quotes and a trimmed query", () => {
    const expected =
      'No matches for "pyth0n". Try a project name or a language like Python.';
    expect(noMatchesText("pyth0n")).toBe(expected);
    expect(noMatchesText("  pyth0n  ")).toBe(expected);
    expect(noMatchesText("x")).not.toMatch(/[“”]/);
  });

  it("gives the Apple hint for Apple platforms and Ctrl K for the rest", () => {
    for (const p of ["MacIntel", "macOS", "iPhone", "iPad"]) {
      expect(shortcutHint(p), p).toBe("⌘K");
    }
    for (const p of ["Win32", "Linux x86_64", "Android", ""]) {
      expect(shortcutHint(p), p).toBe("Ctrl K");
    }
  });
});

describe("rowDetail", () => {
  const detailOf = (key: string): string => {
    const record = index.records.find((r) => r.key === key);
    if (!record) throw new Error(`no record ${key}`);
    return rowDetail({ source: record.source, detail: record.detail });
  };

  it("puts the kind before a skill's category", () => {
    expect(detailOf("skill:python")).toBe("Skill · Language");
    expect(detailOf("skill:react")).toBe("Skill · Framework");
  });

  it("leaves every other record's detail as it is", () => {
    const trivia = index.records.find(
      (r) => r.key === "entry:trivia-knockouts",
    );
    expect(trivia).toBeDefined();
    expect(detailOf("entry:trivia-knockouts")).toBe(trivia?.detail);
    expect(detailOf("entry:trivia-knockouts")).toMatch(/^Project · /);
    expect(detailOf("app:skills")).toBe("App");
    expect(detailOf("education:utm")).toMatch(/^Education/);
  });

  it("adds the prefix to skills only", () => {
    for (const record of index.records) {
      const detail = rowDetail({
        source: record.source,
        detail: record.detail,
      });
      if (record.source === "skill") {
        expect(detail, record.key).toBe(`Skill · ${record.detail}`);
      } else {
        expect(detail, record.key).toBe(record.detail);
      }
    }
  });
});

describe("splitTitle", () => {
  const TITLE = "Trivia Game (knockouts)";
  const joined = (parts: ReadonlyArray<{ text: string }>) =>
    parts.map((p) => p.text).join("");

  it("splits one range at the start", () => {
    expect(splitTitle(TITLE, [[0, 6]])).toEqual([
      { text: "Trivia", match: true },
      { text: " Game (knockouts)", match: false },
    ]);
  });

  it("alternates for two ranges in the middle", () => {
    const parts = splitTitle(TITLE, [
      [7, 11],
      [13, 22],
    ]);
    expect(parts).toEqual([
      { text: "Trivia ", match: false },
      { text: "Game", match: true },
      { text: " (", match: false },
      { text: "knockouts", match: true },
      { text: ")", match: false },
    ]);
    expect(joined(parts)).toBe(TITLE);
  });

  it("gives one unmatched part for no range", () => {
    expect(splitTitle(TITLE, [])).toEqual([{ text: TITLE, match: false }]);
  });

  it("leaves no empty part after a range that ends at the title's end", () => {
    const parts = splitTitle(TITLE, [[16, TITLE.length]]);
    expect(parts).toEqual([
      { text: "Trivia Game (kno", match: false },
      { text: "ckouts)", match: true },
    ]);
    expect(parts.every((p) => p.text !== "")).toBe(true);
  });

  it("leaves no empty part before a range that starts at 0, or for all of it", () => {
    expect(splitTitle("C", [[0, 1]])).toEqual([{ text: "C", match: true }]);
  });

  it("clamps ranges to the title and skips empty or backwards ones", () => {
    expect(splitTitle("Pong", [[2, 99]])).toEqual([
      { text: "Po", match: false },
      { text: "ng", match: true },
    ]);
    expect(
      splitTitle("Pong", [
        [3, 3],
        [3, 1],
        [40, 50],
      ]),
    ).toEqual([{ text: "Pong", match: false }]);
  });

  it("joins touching or overlapping ranges into one matched part", () => {
    expect(
      splitTitle("Pong", [
        [0, 2],
        [2, 3],
        [1, 4],
      ]),
    ).toEqual([{ text: "Pong", match: true }]);
  });

  it("always joins to the title", () => {
    const cases: Array<ReadonlyArray<readonly [number, number]>> = [
      [],
      [[0, 6]],
      [[0, 99]],
      [
        [2, 4],
        [8, 9],
        [9, 12],
      ],
      [[22, 23]],
    ];
    for (const ranges of cases) {
      const parts = splitTitle(TITLE, ranges);
      expect(joined(parts), JSON.stringify(ranges)).toBe(TITLE);
      expect(parts.every((p) => p.text !== "")).toBe(true);
    }
    expect(splitTitle("", [[0, 3]])).toEqual([]);
  });
});

describe("iconFor, for every record of the real index", () => {
  const MATCHED = new Map<string, SearchResult>();
  for (const record of index.records) {
    const hit = search
      .searchContent(index, record.title, { limit: Infinity })
      .find((r) => r.key === record.key);
    if (hit) MATCHED.set(record.key, hit);
  }

  it("finds every record by its own title", () => {
    expect(MATCHED.size).toBe(index.size);
  });

  it("gives every record an icon, and every image names a file that exists", () => {
    for (const [key, result] of MATCHED) {
      const icon = iconFor(result, staticContent);
      expect(icon, key).not.toBeNull();
      if (icon?.type === "image") {
        expect(icon.src.startsWith("/"), key).toBe(true);
        expect(
          existsSync(join(publicDir, icon.src)),
          `${key}: ${icon.src}`,
        ).toBe(true);
      }
    }
  });

  it("gives a featured entry its own icon and any other entry the Projects icon", () => {
    let featured = 0;
    let plain = 0;
    for (const [key, result] of MATCHED) {
      if (result.source !== "entry") continue;
      const entry = staticContent.entry(result.id);
      expect(entry, key).toBeDefined();
      const icon = iconFor(result, staticContent);
      if (entry?.featured) {
        featured++;
        expect(icon, key).toEqual({ type: "image", src: entry.icon });
      } else {
        plain++;
        expect(icon, key).toEqual({
          type: "image",
          src: "/icons/apps/projects.svg",
        });
      }
    }
    expect(featured).toBeGreaterThan(0);
    expect(plain).toBeGreaterThan(0);
  });

  it("gives a skill a ring in its own colour and never an image", () => {
    let count = 0;
    for (const [key, result] of MATCHED) {
      if (result.source !== "skill") continue;
      count++;
      const skill = staticContent.skill(result.id);
      expect(skill, key).toBeDefined();
      expect(iconFor(result, staticContent), key).toEqual({
        type: "ring",
        color: skill?.color,
      });
    }
    expect(count).toBeGreaterThan(0);
  });

  it("gives an app record its own registry icon", () => {
    let count = 0;
    for (const [key, result] of MATCHED) {
      if (result.source !== "app") continue;
      count++;
      expect(iconFor(result, staticContent), key).toEqual({
        type: "image",
        src: getApp(result.id)?.icon,
      });
    }
    expect(count).toBeGreaterThan(0);
  });

  it("gives education, certification and hobby records the About icon", () => {
    const seen = new Set<string>();
    for (const [key, result] of MATCHED) {
      if (
        result.source !== "education" &&
        result.source !== "certification" &&
        result.source !== "hobby"
      ) {
        continue;
      }
      seen.add(result.source);
      expect(iconFor(result, staticContent), key).toEqual({
        type: "image",
        src: "/icons/apps/about.svg",
      });
    }
    expect([...seen].sort()).toEqual(["certification", "education", "hobby"]);
  });

  it("falls through to the target app's icon for a source it does not know", () => {
    const later = {
      source: "contact",
      id: "x",
      target: { appId: "about" },
    } as unknown as Pick<SearchResult, "source" | "id" | "target">;
    expect(iconFor(later, staticContent)).toEqual({
      type: "image",
      src: "/icons/apps/about.svg",
    });
  });

  it("gives null for a target app that does not exist, and for a missing skill", () => {
    const orphan = {
      source: "contact",
      id: "x",
      target: { appId: "nope" },
    } as unknown as Pick<SearchResult, "source" | "id" | "target">;
    expect(iconFor(orphan, staticContent)).toBeNull();
    const ghostSkill: Pick<SearchResult, "source" | "id" | "target"> = {
      source: "skill",
      id: "no-such-skill",
      target: { appId: "skills" },
    };
    expect(iconFor(ghostSkill, staticContent)).toBeNull();
  });

  it("falls back to the Projects icon for an entry that is not found", () => {
    const ghostEntry: Pick<SearchResult, "source" | "id" | "target"> = {
      source: "entry",
      id: "no-such-entry",
      target: { appId: "projects" },
    };
    expect(iconFor(ghostEntry, staticContent)).toEqual({
      type: "image",
      src: "/icons/apps/projects.svg",
    });
  });
});

describe("the example chips (S2)", () => {
  it.each(EXAMPLE_QUERIES)(
    "%s finds the skill of that name first, and opens it",
    (q) => {
      const first = engine.rows(q)[0];
      const id = q.toLowerCase();
      expect(first.key).toBe(`skill:${id}`);
      expect(first.title).toBe(q);
      expect(first.result.target).toEqual({
        appId: "skills",
        args: { item: id },
      });
    },
  );
});

describe("the engine's order (S1)", () => {
  // A second index, so the engine is compared with the library and not with
  // itself.
  const other = search.buildSearchIndex(staticContent, apps);

  it.each(["python", "trivia", "utm", "c", "a"])(
    "gives %j in the order of searchContent, ungrouped and uncapped differently",
    (q) => {
      expect(engine.rows(q).map((r) => r.key)).toEqual(
        search.searchContent(other, q).map((r) => r.key),
      );
    },
  );

  it("gives at most 8 rows, and 8 for a broad query", () => {
    expect(engine.rows("a")).toHaveLength(8);
  });

  it("gives nothing for an empty query", () => {
    expect(engine.rows("")).toEqual([]);
    expect(engine.rows("   ")).toEqual([]);
  });

  it("puts the Python skill first and entries after it, not projects first", () => {
    const keys = engine.rows("python").map((r) => r.key);
    expect(keys[0]).toBe("skill:python");
    expect(keys.slice(1).some((k) => k.startsWith("entry:"))).toBe(true);
  });

  it("carries the key, title, result, detail and icon of each row", () => {
    const python = engine.rows("python")[0];
    expect(python.key).toBe(python.result.key);
    expect(python.title).toBe(python.result.title);
    expect(python.detail).toBe("Skill · Language");
    expect(python.icon?.type).toBe("ring");
    const trivia = engine.rows("trivia")[0];
    expect(trivia.detail).toBe(trivia.result.detail);
    expect(trivia.detail.startsWith("Project · ")).toBe(true);
  });

  it("splits each title by the match, through matchRanges", () => {
    expect(engine.rows("trivia")[0].parts).toEqual([
      { text: "Trivia", match: true },
      { text: " Game (knockouts)", match: false },
    ]);
    for (const row of engine.rows("a")) {
      expect(row.parts.map((p) => p.text).join(""), row.key).toBe(row.title);
    }
  });

  it("gives every call its own result, so one row's target is not shared", () => {
    const first = engine.rows("python")[0].result.target;
    const second = engine.rows("python")[0].result.target;
    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    expect(second.args).not.toBe(first.args);
  });
});

describe("searchView", () => {
  const EXAMPLES = {
    type: "examples",
    label: "Try:",
    queries: EXAMPLE_QUERIES,
  };

  it("shows the chips for an empty query, with or without the engine", () => {
    expect(searchView("", null)).toEqual(EXAMPLES);
    expect(searchView("   ", engine)).toEqual(EXAMPLES);
    expect(searchView("", engine)).toEqual(EXAMPLES);
  });

  it("shows nothing more while the engine is loading", () => {
    expect(searchView("python", null)).toEqual({ type: "pending" });
  });

  it("shows the rows once the engine is there", () => {
    const view = searchView("python", engine);
    expect(view.type).toBe("results");
    if (view.type !== "results") return;
    expect(view.rows[0].key).toBe("skill:python");
    expect(view.rows.map((r) => r.key)).toEqual(
      engine.rows("python").map((r) => r.key),
    );
  });

  it("says no match, with the query, instead of an empty list", () => {
    expect(searchView("zzzz", engine)).toEqual({
      type: "none",
      text: noMatchesText("zzzz"),
    });
  });
});

describe("the loader", () => {
  it("returns the same promise twice and loads the real engine", async () => {
    const first = loadSearch();
    expect(loadSearch()).toBe(first);
    const loaded = await first;
    expect(loaded.rows("python")[0].key).toBe("skill:python");
  });

  it("forgets a failed load, so the next call tries again", async () => {
    const importer = vi
      .fn<() => Promise<SearchModules>>()
      .mockRejectedValueOnce(new Error("chunk failed"))
      .mockResolvedValue(modules);
    const loader = createSearchLoader(importer);
    await expect(loader.load()).rejects.toThrow("chunk failed");
    const loaded = await loader.load();
    expect(loaded.rows("python")[0].key).toBe("skill:python");
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it("forgets a load whose importer throws at once", async () => {
    const importer = vi
      .fn<() => Promise<SearchModules>>()
      .mockImplementationOnce(() => {
        throw new Error("no chunk");
      })
      .mockResolvedValue(modules);
    const loader = createSearchLoader(importer);
    await expect(loader.load()).rejects.toThrow("no chunk");
    await expect(loader.load()).resolves.toBeDefined();
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it("runs the importer once for concurrent calls, and once after a success", async () => {
    const importer = vi
      .fn<() => Promise<SearchModules>>()
      .mockResolvedValue(modules);
    const loader = createSearchLoader(importer);
    const all = await Promise.all([
      loader.load(),
      loader.load(),
      loader.load(),
    ]);
    expect(importer).toHaveBeenCalledTimes(1);
    expect(all[1]).toBe(all[0]);
    expect(all[2]).toBe(all[0]);
    expect(await loader.load()).toBe(all[0]);
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it("lets a failed preload go quietly and loads on the next call", async () => {
    const importer = vi
      .fn<() => Promise<SearchModules>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(modules);
    const loader = createSearchLoader(importer);
    loader.preload();
    // Let the rejection and the reset run. A rejection that escaped preload
    // would fail the whole run as unhandled.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(importer).toHaveBeenCalledTimes(1);
    const loaded = await loader.load();
    expect(loaded.rows("python")[0].key).toBe("skill:python");
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it("starts the load on preload, and shares it with load", async () => {
    const importer = vi
      .fn<() => Promise<SearchModules>>()
      .mockResolvedValue(modules);
    const loader = createSearchLoader(importer);
    loader.preload();
    await loader.load();
    expect(importer).toHaveBeenCalledTimes(1);
  });
});

// D6, plan 8.3: the file reaches lib/search and the content only through
// import(), so neither sits in the first chunk. lib/search.test.ts guards
// lib/search for every file; this one covers the content too, for this file.
describe("the first chunk", () => {
  const FILE = join(import.meta.dirname, "topBarSearch.ts");

  /** Comments out: block comments anywhere, then whole-line `//` comments. */
  const strip = (text: string): string =>
    text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  /** The modules named by an import or re-export that is not type-only. */
  function valueImports(text: string): string[] {
    const code = strip(text);
    const from =
      /^\s*(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s*["']([^"']+)["']/gm;
    const bare = /^\s*import\s*["']([^"']+)["']/gm;
    return [from, bare].flatMap((re) =>
      [...code.matchAll(re)].map((m) => m[1]),
    );
  }

  const HEAVY = /(?:^|\/)(?:lib\/search|content\/static)$|^@beself\/content/;

  describe("the detector", () => {
    it.each([
      'import { staticContent } from "@/content/static";',
      'import {\n  searchContent,\n} from "@/lib/search";',
      'import * as s from "../../lib/search";',
      'export { content } from "@beself/content";',
      'import "@beself/content";',
    ])("flags %j", (text) => {
      expect(valueImports(text).some((m) => HEAVY.test(m))).toBe(true);
    });

    it.each([
      'import type { ContentProvider } from "@/content/provider";',
      'import type { SearchResult } from "@/lib/search";',
      'type L = typeof import("@/lib/search");',
      'const m = await import("@/content/static");',
      '// import { staticContent } from "@/content/static";',
      '/**\n * import { staticContent } from "@/content/static";\n */',
    ])("does not flag %j", (text) => {
      expect(valueImports(text).some((m) => HEAVY.test(m))).toBe(false);
    });
  });

  it("imports neither lib/search nor the content as a value", () => {
    const text = readFileSync(FILE, "utf8");
    expect(valueImports(text).filter((m) => HEAVY.test(m))).toEqual([]);
    // It still imports the registry, so the detector did see the imports.
    expect(valueImports(text)).toContain("../apps/registry");
  });

  it("loads both through import()", () => {
    const code = strip(readFileSync(FILE, "utf8"));
    expect(code).toContain('import("@/lib/search")');
    expect(code).toContain('import("@/content/static")');
  });
});
