import { describe, expect, it } from "vitest";
import { getApp, gridApps } from "@/os/apps/registry";
import browser from "./index";

// What #197 decided for the Browser. Any drift fails here.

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

  it("lists it in the App Grid", () => {
    expect(gridApps).toContain(browser);
  });
});
