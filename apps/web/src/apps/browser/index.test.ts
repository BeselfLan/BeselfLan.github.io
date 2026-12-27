import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dockApps, getApp, gridApps } from "@/os/apps/registry";
import browser from "./index";

// What #197 decided for the Browser. Any drift fails here.

const deepLink = browser.deepLink!;
const parse = (site: string) =>
  deepLink.parse(new URLSearchParams({ app: "browser", site }));

describe("the definition", () => {
  it("keeps the pinned values", () => {
    expect(browser).toMatchObject({
      id: "browser",
      name: "Browser",
      icon: "/icons/apps/browser.svg",
      window: { width: 1180, height: 760, resizable: false },
      singleton: true,
      dock: { pinned: false, order: 5 },
      showInAppGrid: true,
      defaultArgs: {},
    });
    expect(browser.capabilities).toEqual({
      minimize: true,
      maximize: false,
      close: true,
    });
    expect(browser.title).toBeUndefined();
    expect(browser.instanceKey).toBeUndefined();
  });
});

describe("the registry", () => {
  it("holds this very definition", () => {
    expect(getApp("browser")).toBe(browser);
  });

  it("gives it the last dock slot and a place in the App Grid", () => {
    expect(dockApps.at(-1)).toBe(browser);
    expect(gridApps).toContain(browser);
  });
});

describe("the deep link", () => {
  it("takes an entry id", () => {
    expect(parse("trivia-knockouts")).toEqual({ site: "trivia-knockouts" });
    expect(parse("a".repeat(64))).toEqual({ site: "a".repeat(64) });
  });

  it.each(["https://example.com", "//x", "Trivia", "a--b", "a".repeat(65), ""])(
    "drops %j",
    (site) => {
      expect(parse(site)).toEqual({});
    },
  );

  it("opens the start page with no params", () => {
    expect(deepLink.parse(new URLSearchParams("app=browser"))).toEqual({});
  });

  it("writes the site, and nothing when it is unset", () => {
    expect(deepLink.format({})).toEqual({});
    expect(deepLink.format({ site: "x" })).toEqual({ site: "x" });
  });
});

describe("the eager chunk", () => {
  const COMMENTS = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
  const text = readFileSync(
    join(import.meta.dirname, "index.ts"),
    "utf8",
  ).replace(COMMENTS, "");

  it("stays small: index.ts imports the loader and the contract", () => {
    const lines = [...text.matchAll(/^\s*import\b.*$/gm)];
    expect(lines).toHaveLength(3);
    const values = [
      ...text.matchAll(
        /^\s*import\s+(?!type\b)[^;]*?\bfrom\s*["']([^"']+)["']/gm,
      ),
    ].map((m) => m[1]);
    expect(values.sort()).toEqual([
      "@/os/apps/lazyApp",
      "@/os/apps/linkParams",
      "@/os/apps/types",
    ]);
    const dynamic = [
      ...text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g),
    ].map((m) => m[1]);
    expect(dynamic).toEqual(["./BrowserApp"]);
  });
});
