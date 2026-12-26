import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dockApps, getApp, gridApps } from "@/os/apps/registry";
import terminal from "./index";

// What #172 decided for the Terminal (D1). Any drift fails here, so a change
// to the window, the dock slot or the deep link has to be made on purpose.

const deepLink = terminal.deepLink!;

describe("the definition", () => {
  it("keeps the pinned values", () => {
    expect(terminal).toMatchObject({
      id: "terminal",
      name: "Terminal",
      icon: "/icons/apps/terminal.svg",
      window: { width: 760, height: 480, resizable: false },
      singleton: true,
      dock: { pinned: true, order: 4 },
      showInAppGrid: true,
      defaultArgs: {},
    });
    // It can be minimised and closed, but not maximised.
    expect(terminal.capabilities).toEqual({
      minimize: true,
      maximize: false,
      close: true,
    });
    // Cascade placement, the default frame, and the title stays "Terminal".
    expect(terminal.window.initialPosition).toBeUndefined();
    expect(terminal.window.chrome).toBeUndefined();
    expect(terminal.instanceKey).toBeUndefined();
    expect(terminal.title).toBeUndefined();
  });
});

describe("the registry", () => {
  it("holds this very definition", () => {
    expect(getApp("terminal")).toBe(terminal);
  });

  it("puts the Terminal 4th in the dock, right after About", () => {
    expect(dockApps.map((a) => a.id)).toEqual([
      "projects",
      "skills",
      "about",
      "terminal",
      "browser",
    ]);
  });

  it("lists the Terminal in the App Grid", () => {
    expect(gridApps).toContain(terminal);
  });
});

describe("the deep link", () => {
  it("opens the app with no args, whatever else the query holds", () => {
    expect(deepLink.parse(new URLSearchParams())).toEqual({});
    expect(deepLink.parse(new URLSearchParams("app=terminal&item=x"))).toEqual(
      {},
    );
  });

  it("writes no params, and round-trips", () => {
    expect(deepLink.format({})).toEqual({});
    expect(deepLink.parse(new URLSearchParams(deepLink.format({})))).toEqual(
      {},
    );
  });
});

describe("the eager chunk", () => {
  // registry.ts imports index.ts into the page's first chunk, so it must not
  // pull in the panel, the command engine or the search (D6).
  const COMMENTS = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
  // jsdom gives import.meta a URL that is not a file URL, so use its dirname.
  const text = readFileSync(
    join(import.meta.dirname, "index.ts"),
    "utf8",
  ).replace(COMMENTS, "");

  it("stays small: index.ts imports the loader and the contract", () => {
    const lines = [...text.matchAll(/^\s*import\b.*$/gm)].map((m) =>
      m[0].trim(),
    );
    // No side-effect import and no import type slips by the count below.
    expect(lines).toHaveLength(2);
    const values = [
      ...text.matchAll(
        /^\s*import\s+(?!type\b)[^;]*?\bfrom\s*["']([^"']+)["']/gm,
      ),
    ].map((m) => m[1]);
    expect(values.sort()).toEqual(["@/os/apps/lazyApp", "@/os/apps/types"]);
    const dynamic = [
      ...text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g),
    ].map((m) => m[1]);
    expect(dynamic).toEqual(["./TerminalApp"]);
    expect(text).not.toMatch(
      /from\s*["'](\.\/commands|\.\/searchLoader|\.\/TerminalApp|@beself\/content)["']/,
    );
  });
});
