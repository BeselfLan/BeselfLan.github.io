import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dockApps, getApp, gridApps } from "@/os/apps/registry";
import gpt2Speed from "./index";

// What #198 decided for GPT-2 Speed Test (D1). Any drift fails here.

const deepLink = gpt2Speed.deepLink!;

describe("the definition", () => {
  it("keeps the pinned values", () => {
    expect(gpt2Speed).toMatchObject({
      id: "gpt2-speed",
      name: "GPT-2 Speed Test",
      icon: "/icons/apps/gpt2-speed.svg",
      window: { width: 760, height: 600, resizable: false },
      singleton: true,
      dock: null,
      showInAppGrid: false,
      defaultArgs: {},
    });
    // Close only: with no dock icon there is nothing to bring it back from.
    expect(gpt2Speed.capabilities).toEqual({
      minimize: false,
      maximize: false,
      close: true,
    });
    expect(gpt2Speed.instanceKey).toBeUndefined();
    expect(gpt2Speed.title).toBeUndefined();
  });
});

describe("the registry", () => {
  it("holds this very definition", () => {
    expect(getApp("gpt2-speed")).toBe(gpt2Speed);
  });

  it("keeps it out of the dock and the App Grid", () => {
    expect(dockApps).not.toContain(gpt2Speed);
    expect(gridApps).not.toContain(gpt2Speed);
  });
});

describe("the deep link", () => {
  it("opens the app with no args, whatever else the query holds", () => {
    expect(deepLink.parse(new URLSearchParams())).toEqual({});
    expect(
      deepLink.parse(new URLSearchParams("app=gpt2-speed&item=x")),
    ).toEqual({});
    expect(deepLink.format({})).toEqual({});
  });
});

describe("the eager chunk", () => {
  // registry.ts imports index.ts into the page's first chunk, so it must not
  // pull in the window, the loops or the worker.
  const COMMENTS = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
  // jsdom gives import.meta a URL that is not a file URL, so use its dirname.
  const text = readFileSync(
    join(import.meta.dirname, "index.ts"),
    "utf8",
  ).replace(COMMENTS, "");

  it("stays small: index.ts imports the loader and the contract", () => {
    const lines = [...text.matchAll(/^\s*import\b.*$/gm)];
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
    expect(dynamic).toEqual(["./Gpt2SpeedApp"]);
  });
});
