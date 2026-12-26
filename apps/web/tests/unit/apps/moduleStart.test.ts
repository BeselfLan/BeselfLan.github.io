import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apps } from "@/os/apps/registry";

// Every app's code is fetched while the visitor is on the desktop (ADR-0032),
// so loading it must start nothing: an app starts its work when it mounts. A
// new app is checked with no edit here. Each file has its own modules, so the
// components are imported for the first time under these spies. If a library an
// app uses trips one, import that library above and say so here.

let calls: Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  const worker = vi.fn();
  const fetch = vi.fn(() => new Promise<Response>(() => {}));
  vi.stubGlobal("Worker", worker);
  vi.stubGlobal("fetch", fetch);
  calls = {
    Worker: worker,
    fetch,
    requestAnimationFrame: vi.spyOn(window, "requestAnimationFrame"),
    setInterval: vi.spyOn(window, "setInterval"),
    setTimeout: vi.spyOn(window, "setTimeout"),
    "Storage.setItem": vi.spyOn(Storage.prototype, "setItem"),
    "window.addEventListener": vi.spyOn(window, "addEventListener"),
    "document.addEventListener": vi.spyOn(document, "addEventListener"),
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("loading an app's code", () => {
  it.each(apps.map((app) => [app.id, app] as const))(
    "starts nothing: %s",
    async (_id, app) => {
      await app.component.preload();
      for (const [name, spy] of Object.entries(calls)) {
        expect(spy.mock.calls, name).toEqual([]);
      }
    },
    30_000,
  );
});
