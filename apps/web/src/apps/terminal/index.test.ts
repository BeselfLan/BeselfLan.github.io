import { describe, expect, it } from "vitest";
import { getApp, gridApps } from "@/os/apps/registry";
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
