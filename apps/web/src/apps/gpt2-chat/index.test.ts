import { describe, expect, it } from "vitest";
import { dockApps, getApp, gridApps } from "@/os/apps/registry";
import gpt2Chat from "./index";

// What #242 decided for GPT-2 Chat (D1). Any drift fails here.

const deepLink = gpt2Chat.deepLink!;

describe("the definition", () => {
  it("keeps the pinned values", () => {
    expect(gpt2Chat).toMatchObject({
      id: "gpt2-chat",
      name: "GPT-2 Chat",
      icon: "/icons/apps/gpt2-chat.svg",
      window: { width: 760, height: 600, resizable: false },
      singleton: true,
      dock: { pinned: false, order: 6 },
      showInAppGrid: true,
      defaultArgs: {},
    });
    // Minimise, as the Browser has: its dock icon brings it back.
    expect(gpt2Chat.capabilities).toEqual({
      minimize: true,
      maximize: false,
      close: true,
    });
    expect(gpt2Chat.instanceKey).toBeUndefined();
    expect(gpt2Chat.title).toBeUndefined();
  });
});

describe("the registry", () => {
  it("holds this very definition", () => {
    expect(getApp("gpt2-chat")).toBe(gpt2Chat);
  });

  it("puts it in the App Grid, and in the dock last and unpinned", () => {
    expect(gridApps).toContain(gpt2Chat);
    expect(dockApps.at(-1)).toBe(gpt2Chat);
    expect(gpt2Chat.dock?.pinned).toBe(false);
  });
});

describe("the deep link", () => {
  it("opens the app with no args, whatever else the query holds", () => {
    expect(deepLink.parse(new URLSearchParams())).toEqual({});
    expect(deepLink.parse(new URLSearchParams("app=gpt2-chat&item=x"))).toEqual(
      {},
    );
    expect(deepLink.format({})).toEqual({});
  });
});
