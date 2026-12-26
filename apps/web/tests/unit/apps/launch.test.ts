import { content } from "@beself/content";
import { describe, expect, it } from "vitest";
import { appLookup, getApp } from "@/os/apps/registry";
import { os, useOS } from "@/os/store";

// An entry's `launch` names an app of this site (#198). The schema can only
// check that it is an id, so this checks that the app is there and opens.

const launches = content.entries.flatMap((entry) =>
  entry.launch ? [[entry.id, entry.launch.app] as const] : [],
);

describe("an entry's launch", () => {
  it("is used by at least one entry", () => {
    expect(launches.length).toBeGreaterThan(0);
  });

  it.each(launches)("%s opens the registered app %s", (_entry, app) => {
    expect(getApp(app)).toBeDefined();
    useOS.setState(useOS.getInitialState(), true);
    os.windows.setAppLookup(appLookup);
    // Without args, as a button under the entry's title will open it.
    expect(os.windows.openApp(app)).toBe(app);
    expect(useOS.getState().windows.items.map((w) => w.id)).toEqual([app]);
  });
});
