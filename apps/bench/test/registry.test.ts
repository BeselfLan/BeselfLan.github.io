import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  describeApps,
  readRegistry,
  ROOT,
  type Definition,
} from "../src/registry.ts";

describe("the list of apps", () => {
  it("is the registry's own, and every app has a way in", async () => {
    // A computed path keeps the type check out of the web app.
    const { apps } = (await import(
      /* @vite-ignore */ join(ROOT, "apps/web/src/os/apps/registry.ts")
    )) as { apps: Definition[] };
    const listed = await readRegistry(ROOT);

    expect(listed).toEqual(describeApps(apps));
    expect(listed.map((app) => app.id)).toEqual(apps.map((app) => app.id));
    // A new app with no dock icon, tile or link needs a row in ELSEWHERE.
    const stranded = listed.filter((a) => a.control === null && !a.hasLink);
    expect(stranded.map((a) => a.id)).toEqual([]);
  });

  it("gives no way in to an app that has none", () => {
    const hidden = {
      id: "hidden",
      name: "Hidden",
      dock: null,
      showInAppGrid: false,
    };
    expect(describeApps([hidden])).toEqual([
      { id: "hidden", name: "Hidden", control: null, hasLink: false },
    ]);
  });
});
