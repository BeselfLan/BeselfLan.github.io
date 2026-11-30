import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FULLSCREEN_QUERY, isLaptopMode } from "./screenMode";

// The laptop check. jsdom has no matchMedia, which is why the file exists
// (Screen's useScreenMode() would throw there).

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isLaptopMode", () => {
  it("is false without matchMedia, and does not throw", () => {
    expect(typeof window.matchMedia).toBe("undefined");
    expect(isLaptopMode()).toBe(false);
  });

  it("is true when the fullscreen query does not match", () => {
    const matchMedia = vi.fn(() => ({ matches: false }));
    vi.stubGlobal("matchMedia", matchMedia);
    expect(isLaptopMode()).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith(FULLSCREEN_QUERY);
  });

  it("is false when the fullscreen query matches", () => {
    const matchMedia = vi.fn(() => ({ matches: true }));
    vi.stubGlobal("matchMedia", matchMedia);
    expect(isLaptopMode()).toBe(false);
    expect(matchMedia).toHaveBeenCalledWith(FULLSCREEN_QUERY);
  });

  it("reads the live value each time it is called", () => {
    const list = { matches: false };
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => list),
    );
    expect(isLaptopMode()).toBe(true);
    list.matches = true;
    expect(isLaptopMode()).toBe(false);
  });

  it("uses the same query as Screen", () => {
    const screen = readFileSync(
      join(import.meta.dirname, "../../os/screen/Screen.tsx"),
      "utf8",
    );
    expect(screen).toContain(JSON.stringify(FULLSCREEN_QUERY));
  });
});
