import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createElement } from "react";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appLookup, apps, renderContent } from "@/os/apps/registry";
import { os, useOS } from "@/os/store";
import { WindowIdContext } from "@/os/window/useWindowVisible";
import {
  dynamicImports,
  passedOn,
  stripComments,
  valueImports,
} from "../helpers/imports";

// What holds for every app, present and future, with no edit here (ADR-0035).
// The groups run in this order: the sources are read, then every app's code is
// loaded, and only then is one rendered. An app that was rendered may leave a
// timer behind, which would fail the app loaded after it. So nothing above the
// third group may render, and nothing else may load an app's code first. The
// preload() in the third group comes after that, and is there for `-t`.

const APPS_DIR = join(import.meta.dirname, "../../../src/apps");
const folders = readdirSync(APPS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);
const read = (path: string) => readFileSync(join(APPS_DIR, path), "utf8");
const byId = apps.map((app) => [app.id, app] as const);

/** The args of each app that has no `defaultArgs`, so that it can be opened. */
const ARGS: Record<string, unknown> = {
  "video-player": { projectId: "tetris-asm" },
};

// registry.ts puts every index.ts into the page's first chunk, so it may bring
// only the loader, the contract, the link codec and local files that bring
// nothing. lib/search.test.ts has the same rule for lib/ text in the rest of
// the first load, and leaves the index.ts files to this one.
const SHARED = ["@/os/apps/lazyApp", "@/os/apps/types", "@/os/apps/linkParams"];

/** Why `index.ts` of a folder would grow the first chunk. [] when it is fine. */
function firstChunkProblems(folder: string): string[] {
  const text = read(`${folder}/index.ts`);
  const out = passedOn(text);
  for (const spec of valueImports(text)) {
    if (SHARED.includes(spec)) continue;
    const file = join(folder, `${spec}.ts`);
    if (spec.startsWith("./") && existsSync(join(APPS_DIR, file))) {
      const code = read(file);
      const inner = [...valueImports(code), ...dynamicImports(code)];
      if (inner.length > 0) {
        const names = inner.map((name) => name ?? "a computed path");
        out.push(`${spec}, which imports ${names.join(", ")}`);
      }
      continue;
    }
    out.push(spec);
  }
  const lazy = dynamicImports(text);
  if (lazy.length !== 1 || !lazy[0]?.startsWith("./")) {
    out.push(`import() of ${JSON.stringify(lazy)}, not of one local file`);
  }
  return out;
}

describe("the first chunk", () => {
  it("has a folder for every app", () => {
    expect(folders, "one folder in src/apps per registered app").toHaveLength(
      apps.length,
    );
  });

  it.each(folders)("%s/index.ts brings no more than it may", (folder) => {
    expect(
      firstChunkProblems(folder),
      "index.ts is in the first load. Use these in the component, or import " +
        "only their types, and keep one import() of a local file",
    ).toEqual([]);
  });

  it("reads an import however it is written", () => {
    const text = [
      'import { a } from "a";',
      'import {\n  b,\n} from "b";',
      'import "c";',
      'export * from "d";',
      'import type { E } from "e";',
      'export type { F } from "f";',
      '// import { g } from "g";',
      '/*\nimport { h } from "h";\n*/',
      'const i = () => import("./i");',
      "const j = () => import(path);",
    ].join("\n");
    expect(valueImports(text).sort()).toEqual(["a", "b", "c", "d"]);
    expect(passedOn(text).sort()).toEqual(["c", "d"]);
    expect(dynamicImports(text)).toEqual(["./i", null]);
    expect(stripComments("a // b\n/* c */d")).toBe("a \nd");
  });
});

// Every app's code is fetched while the visitor is on the desktop (ADR-0032),
// so loading it must start nothing: an app starts its work when it mounts. If a
// library an app uses trips a spy, import that library above and say so here.
describe("loading an app's code", () => {
  let calls: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    const worker = vi.fn();
    const fetch = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("Worker", worker);
    vi.stubGlobal("fetch", fetch);
    calls = {
      Worker: worker,
      fetch,
      requestAnimationFrame: vi.spyOn(window, "requestAnimationFrame"),
      setInterval: vi.spyOn(window, "setInterval"),
      setTimeout: vi.spyOn(window, "setTimeout"),
      "Storage.setItem": vi.spyOn(Storage.prototype, "setItem"),
      "window.addEventListener": vi.spyOn(window, "addEventListener"),
      "document.addEventListener": vi.spyOn(document, "addEventListener"),
    };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(byId)(
    "starts nothing: %s",
    async (_id, app) => {
      await app.component.preload();
      for (const [name, spy] of Object.entries(calls)) {
        expect(
          spy.mock.calls,
          `${name} was called as the code loaded. Do this once the app mounts`,
        ).toEqual([]);
      }
    },
    30_000,
  );
});

// With its code there, an app is drawn when its window is (ADR-0032): no
// skeleton or blank fallback of its own, and no delay, so nothing is awaited
// before these checks. A short wait follows them, for an app that draws and then
// crashes.
describe("the first commit", () => {
  beforeEach(() => {
    localStorage.clear();
    useOS.setState(useOS.getInitialState(), true);
    os.windows.setAppLookup(appLookup);
  });

  it.each(byId)("draws the app: %s", async (id, app) => {
    // The group above has loaded it, unless `-t` left that group out.
    await app.component.preload();
    if (app.defaultArgs === undefined && !(id in ARGS)) {
      expect.fail(
        `${id} has no defaultArgs: add its args to ARGS in this file`,
      );
    }
    let windowId = "";
    act(() => {
      windowId = os.windows.openApp(id, ARGS[id]);
    });
    // Only the frame provides the window id; outside the layer a test does.
    const view = render(
      createElement(
        WindowIdContext,
        { value: windowId },
        renderContent(windowId),
      ),
    );
    expect(
      view.container.querySelector("[data-app-skeleton]"),
      "a skeleton of its own: draw the app in its first render",
    ).toBeNull();
    // The crash screen is text with no skeleton, so it is ruled out by role.
    expect(
      view.queryByRole("alert"),
      "it crashed as it rendered: see the error above",
    ).toBeNull();
    expect(
      view.container.textContent,
      "no text in the first render. A heading is enough, even a hidden one",
    ).toMatch(/\S{3}/);
    // Its effects may have started an import() or a 0 ms timer: see both out.
    await act(async () => {
      await vi.dynamicImportSettled();
      await new Promise<void>((done) => setTimeout(done, 0));
    });
    expect(
      view.queryByRole("alert"),
      "it crashed after it drew: see the error above",
    ).toBeNull();
  });
});

// Every fact comes from the content package through `api.content` (D6): an app
// reads no private file, imports no content module for a value, and has no
// phone link.
describe("no app", () => {
  const files = readdirSync(APPS_DIR, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => [f, read(f)] as const);

  it("has files to read in every folder", () => {
    for (const folder of folders) {
      expect(
        files.map(([f]) => dirname(f).split("/")[0]),
        "the folder has no source file",
      ).toContain(folder);
    }
  });

  it.each(files)("%s", (_file, text) => {
    expect(text, "info.txt is private: use api.content").not.toContain(
      "info.txt",
    );
    expect(text, "no phone links in an app").not.toMatch(/tel:/i);
    const content = /^(@beself\/content|@\/content\/static)$/;
    const loaded = [...valueImports(text), ...dynamicImports(text)];
    expect(
      loaded.filter((spec) => content.test(spec ?? "")),
      "read content through api.content, and import only types from here",
    ).toEqual([]);
  });
});
