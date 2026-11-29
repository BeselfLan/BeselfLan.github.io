import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { staticContent } from "@/content/static";
import * as search from "@/lib/search";
import type { SearchResult } from "@/lib/search";
import { apps, getApp } from "../apps/registry";
import {
  EXAMPLE_QUERIES,
  iconFor,
  noMatchesText,
  rowDetail,
  SEARCH_LABEL,
  SEARCH_PLACEHOLDER,
  shortcutHint,
  splitTitle,
  TRY_LABEL,
} from "./topBarSearch";

// The search model of the top bar (#174). The real index is built from the real
// content and the real registry, so a content or app change that breaks a
// row's text, icon or target shows up here. Nothing pins `index.size`, the list
// of app records or any row past [0]: #172 changes lib/search.

const index = search.buildSearchIndex(staticContent, apps);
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
