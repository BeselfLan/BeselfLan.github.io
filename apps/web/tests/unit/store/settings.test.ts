import { beforeEach, describe, expect, it } from "vitest";
import { os, rehydrateSettings, useOS } from "@/os/store";
import {
  defaultSettings,
  parseSettings,
  SETTINGS_KEY,
  SETTINGS_OPTIONS,
  type Settings,
} from "@/os/store/settings";

beforeEach(() => {
  useOS.setState(useOS.getInitialState(), true);
});

describe("settings", () => {
  it("defaults match 2.2", () => {
    expect(useOS.getState().settings).toEqual({
      reducedMotion: "system",
      bootMode: "full",
      wallpaper: "aubergine",
      showLogin: false,
      sound: false,
      theme: "dark",
      persistLayout: false,
    });
  });

  it("update changes only what it names", () => {
    os.settings.update({ wallpaper: "mono" });
    os.settings.update({ bootMode: "fast" });
    const s = useOS.getState().settings;
    expect(s.wallpaper).toBe("mono");
    expect(s.bootMode).toBe("fast");
    expect(s.theme).toBe("dark");
  });
});

// Written out rather than read from the table, so a changed value or default
// fails here. A new setting is a type error until it has a row.
const ALLOWED: { [K in keyof Settings]: [Settings[K], ...Settings[K][]] } = {
  reducedMotion: ["system", "on", "off"],
  bootMode: ["full", "fast"],
  wallpaper: ["aubergine", "orange", "mono"],
  showLogin: [false, true],
  sound: [false, true],
  theme: ["dark"],
  persistLayout: [false, true],
};

/** Values of the wrong type or nearly right, none of which may be kept. */
function refused(allowed: readonly unknown[]): unknown[] {
  return [
    null,
    undefined,
    {},
    [allowed[0]],
    ...allowed.map((v) =>
      typeof v === "string" ? v.toUpperCase() : Number(v as boolean),
    ),
    ...allowed.map((v) => (typeof v === "string" ? `${v} ` : String(v))),
  ];
}

describe("parseSettings", () => {
  const keys = Object.keys(ALLOWED) as (keyof Settings)[];
  const firsts = Object.fromEntries(
    keys.map((k) => [k, ALLOWED[k][0]]),
  ) as Settings;
  const lasts = Object.fromEntries(
    keys.map((k) => [k, ALLOWED[k].at(-1)]),
  ) as Settings;

  it("has exactly these settings and values", () => {
    expect(SETTINGS_OPTIONS).toEqual(ALLOWED);
    expect(defaultSettings).toStrictEqual(firsts);
  });

  it.each(keys)("%s: keeps every allowed value", (key) => {
    for (const value of ALLOWED[key]) {
      // The others are not their defaults, so a parse that gave up shows.
      const stored = { ...lasts, [key]: value };
      expect(parseSettings(stored)).toStrictEqual(stored);
    }
  });

  it.each(keys)("%s: gives the default for anything else", (key) => {
    const want = { ...lasts, [key]: firsts[key] };
    for (const value of refused(ALLOWED[key])) {
      expect(parseSettings({ ...lasts, [key]: value })).toStrictEqual(want);
    }
    const missing: Partial<Settings> = { ...lasts };
    delete missing[key];
    expect(parseSettings(missing)).toStrictEqual(want);
  });

  it("drops unknown keys", () => {
    expect(parseSettings({ ...lasts, legacy: 1 })).toStrictEqual(lasts);
  });

  it.each([null, undefined, [], "x", 1])("%j gives the defaults", (raw) => {
    expect(parseSettings(raw)).toStrictEqual(firsts);
  });
});

describe("settings a visitor already has", () => {
  // What the Zod version of this store wrote to localStorage, byte for byte.
  const STORED =
    '{"state":{"settings":{"reducedMotion":"on","bootMode":"fast",' +
    '"wallpaper":"mono","showLogin":true,"sound":true,"theme":"dark",' +
    '"persistLayout":true}},"version":0}';

  it("still load", () => {
    localStorage.setItem(SETTINGS_KEY, STORED);
    rehydrateSettings();
    expect(useOS.getState().settings).toStrictEqual(
      (JSON.parse(STORED) as { state: { settings: Settings } }).state.settings,
    );
    localStorage.clear();
  });
});
