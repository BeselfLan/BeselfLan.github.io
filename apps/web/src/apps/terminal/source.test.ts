// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Every fact in the Terminal comes from the content package through
// `env.content`. The folder reads no private file, imports no content module
// for a value, and has no phone link (D6). The command engine is also pure: its
// only value imports are lib/labels and lib/url, which are pure too, and it
// reaches for no browser or process state.
// `searchLoader.ts` is the one file that loads code, and it loads only
// `lib/search` and the app registry, through `import()`. The one other
// `import()` is the definition's lazy `import("./TerminalApp")` in `index.ts`.

const dir = fileURLToPath(new URL(".", import.meta.url));
const files = readdirSync(dir)
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
  .map((f) => [f, readFileSync(`${dir}${f}`, "utf8")] as const);

// A value import: not `import type`, from either content module. `[^;]`
// crosses a line break, so a multi-line import list matches.
const VALUE_IMPORT =
  /\b(?:import|export)\s+(?!type\b)[^;]*?from\s+["'](?:@beself\/content|@\/content\/static)["']/;
const BARE_IMPORT =
  /\bimport\s*\(?\s*["'](?:@beself\/content|@\/content\/static)["']/;

// The purity checks read `commands.ts` after comments are stripped, so a
// sentence in a comment cannot trip them and cannot hide an import.
const COMMENTS = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const IMPORT_STATEMENT = /^\s*import\b[^;]*;/gm;
const TYPE_IMPORT = /^\s*import\s+type\b/;
const DYNAMIC_IMPORT = /\bimport\s*\(/;
const VALUE_REEXPORT = /\bexport\s+(?!type\b)[^;]*?\bfrom\s*["']/;
// Browser and process state the engine must never read. `neofetch` has no word
// boundary before its `fetch`, so the command name does not match. `self` and
// `history` are left out on purpose: they match ordinary strings.
const OUTSIDE_REACH =
  /\b(?:window|document|navigator|globalThis|localStorage|sessionStorage|indexedDB|fetch|XMLHttpRequest|process|require|location|global|matchMedia|requestAnimationFrame|setTimeout|setInterval|setImmediate|queueMicrotask|console|crypto|performance|Buffer|__dirname|__filename)\b|\bDate\b|Math\.random|\bimport\.meta\b/;

/** Every import statement that is not `import type`. */
const valueImports = (code: string): string[] =>
  (code.match(IMPORT_STATEMENT) ?? []).filter((s) => !TYPE_IMPORT.test(s));

describe("the Terminal folder reads no private file and no content module directly", () => {
  it("has the files this test is meant to guard", () => {
    const names = files.map(([name]) => name);
    expect(names).toEqual(
      expect.arrayContaining([
        "index.ts",
        "commands.ts",
        "searchLoader.ts",
        "TerminalApp.tsx",
        "TerminalOutput.tsx",
        "history.ts",
        "screenMode.ts",
      ]),
    );
  });

  it.each(files)("%s names no private file", (_, text) => {
    expect(text).not.toContain("info.txt");
  });

  it.each(files)("%s has no value import of a content module", (_, text) => {
    expect(VALUE_IMPORT.test(text)).toBe(false);
    expect(BARE_IMPORT.test(text)).toBe(false);
  });

  it.each(files)("%s makes no phone link", (_, text) => {
    expect(text).not.toMatch(/tel:/i);
  });

  it("the import check sees a value import and lets a type import pass", () => {
    const value = 'import { staticContent } from "@/content/static";';
    const multi =
      'import {\n  content,\n  bootGroups,\n} from "@beself/content";';
    const type = 'import type { Profile } from "@beself/content";';
    expect(VALUE_IMPORT.test(value)).toBe(true);
    expect(VALUE_IMPORT.test(multi)).toBe(true);
    expect(VALUE_IMPORT.test(type)).toBe(false);
    expect(BARE_IMPORT.test('import "@beself/content";')).toBe(true);
  });
});

describe("the command engine is pure", () => {
  const code = readFileSync(`${dir}commands.ts`, "utf8").replace(COMMENTS, "");

  it("commands.ts imports values from lib/labels and lib/url only", () => {
    const from = valueImports(code).map((s) => /["']([^"']+)["']/.exec(s)?.[1]);
    expect(from.sort()).toEqual(["@/lib/labels", "@/lib/url"]);
  });

  it("commands.ts has no import() and no re-export of a value", () => {
    expect(code).not.toMatch(DYNAMIC_IMPORT);
    expect(code).not.toMatch(VALUE_REEXPORT);
  });

  it("commands.ts reaches for no browser or process state", () => {
    expect(code).not.toMatch(OUTSIDE_REACH);
  });

  it("the purity checks flag a value import and pass a type import", () => {
    expect(valueImports('import { useState } from "react";')).toHaveLength(1);
    expect(valueImports('import x from "y";')).toHaveLength(1);
    expect(valueImports('import "y";')).toHaveLength(1);
    expect(valueImports('import {\n  a,\n  b,\n} from "y";')).toHaveLength(1);
    expect(valueImports('import type { A } from "b";')).toEqual([]);
    expect(DYNAMIC_IMPORT.test('const m = await import("y");')).toBe(true);
    expect(DYNAMIC_IMPORT.test("const important = 1;")).toBe(false);
    expect(VALUE_REEXPORT.test('export { x } from "y";')).toBe(true);
    expect(VALUE_REEXPORT.test('export * from "y";')).toBe(true);
    expect(VALUE_REEXPORT.test('export type { A } from "b";')).toBe(false);
    expect(VALUE_REEXPORT.test("export const A = 1;")).toBe(false);
  });

  it("the reach check flags a browser call and passes the command name", () => {
    expect(OUTSIDE_REACH.test("window.location")).toBe(true);
    expect(OUTSIDE_REACH.test("const t = Date.now();")).toBe(true);
    expect(OUTSIDE_REACH.test('await fetch("/x");')).toBe(true);
    expect(OUTSIDE_REACH.test('["neofetch", "ls"]')).toBe(false);
  });

  it.each([
    'typeof location !== "undefined" && location.hostname',
    "await new Promise((r) => setTimeout(r, 0))",
    "performance.now()",
    "import.meta.url",
  ])("the reach check also flags %s", (code) => {
    expect(OUTSIDE_REACH.test(code)).toBe(true);
  });

  it("the reach check keeps its word boundaries", () => {
    expect(OUTSIDE_REACH.test("const relocation = 1;")).toBe(false);
  });

  it("the comment stripper hides a comment but not code", () => {
    const stripped =
      'import "y"; // import type\nconst a = 1; /* window */'.replace(
        COMMENTS,
        "",
      );
    expect(valueImports(stripped)).toHaveLength(1);
    expect(stripped).not.toMatch(OUTSIDE_REACH);
  });
});

describe("the history", () => {
  const code = readFileSync(`${dir}history.ts`, "utf8").replace(COMMENTS, "");

  // D6: no state survives a closed window except the in-memory history, and a
  // reload clears that. So the file reaches for no storage and no browser state.
  it("history.ts keeps the history in memory only", () => {
    expect(code.length).toBeGreaterThan(0);
    expect(code).not.toMatch(OUTSIDE_REACH);
  });

  it("the check sees a write to storage", () => {
    for (const store of ["localStorage", "sessionStorage", "indexedDB"]) {
      expect(OUTSIDE_REACH.test(`${store}.setItem("h", "x");`)).toBe(true);
    }
  });
});

describe("the search loader", () => {
  const code = readFileSync(`${dir}searchLoader.ts`, "utf8").replace(
    COMMENTS,
    "",
  );
  // The module of each `import("...")`, a `typeof import("...")` included.
  const IMPORT_CALL = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  const specifiers = (source: string): string[] =>
    [...source.matchAll(IMPORT_CALL)].map((m) => m[1]);

  it("has only type imports", () => {
    // A check that matched no import would pass for any file.
    expect(code.match(IMPORT_STATEMENT)?.length).toBeGreaterThan(0);
    expect(valueImports(code)).toEqual([]);
    expect(code).not.toMatch(VALUE_REEXPORT);
  });

  it("loads lib/search and the registry through import(), and nothing else", () => {
    expect(new Set(specifiers(code))).toEqual(
      new Set(["@/lib/search", "@/os/apps/registry"]),
    );
    // Every import( has a string literal, so none hides a computed module.
    expect(code.match(/\bimport\s*\(/g)).toHaveLength(specifiers(code).length);
  });

  it("is the only file in the folder that loads code, apart from the definition", () => {
    for (const [name, text] of files) {
      if (name === "searchLoader.ts" || name === "index.ts") continue;
      expect(text.replace(COMMENTS, ""), name).not.toMatch(DYNAMIC_IMPORT);
    }
  });

  it("lets the definition load the panel, and nothing else", () => {
    const index = files.find(([name]) => name === "index.ts")?.[1] ?? "";
    const stripped = index.replace(COMMENTS, "");
    expect(specifiers(stripped)).toEqual(["./TerminalApp"]);
    expect(stripped.match(/\bimport\s*\(/g)).toHaveLength(1);
  });

  it("reaches for no browser or process state", () => {
    expect(code).not.toMatch(OUTSIDE_REACH);
  });

  it("the specifier check sees every import() form", () => {
    expect(specifiers('const m = await import("@/lib/search");')).toEqual([
      "@/lib/search",
    ]);
    expect(specifiers('lib: typeof import("@/lib/search");')).toEqual([
      "@/lib/search",
    ]);
    expect(specifiers("import(path)")).toEqual([]);
    expect("import(path)".match(/\bimport\s*\(/g)).toHaveLength(1);
  });
});
