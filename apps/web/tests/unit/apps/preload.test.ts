import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { preloadLinkedApp } from "@/os/apps/preload";
import { installPreloads } from "@/os/apps/preloadDesktop";
import { apps, getApp } from "@/os/apps/registry";
import type { AnyAppDefinition } from "@/os/apps/types";

// The apps are stand-ins with a spy for `preload`, except where the real
// registry's deep links are the point.

function fake(id: string, preload = () => Promise.resolve()) {
  const spy = vi.fn(preload);
  const app = { id, component: { preload: spy } };
  return { app: app as unknown as AnyAppDefinition, preload: spy };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((yes) => (resolve = yes));
  return { promise, resolve };
}

/** Lets every settled promise run its handlers. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function saveData(on: boolean): void {
  Object.defineProperty(navigator, "connection", {
    value: { saveData: on },
    configurable: true,
  });
}

let uninstall: (() => void) | undefined;
let idle: (() => void) | undefined;
const cancelIdle = vi.fn<(id: number) => void>();

function install(...list: { app: AnyAppDefinition }[]): () => void {
  uninstall = installPreloads(list.map((a) => a.app));
  return uninstall;
}

beforeEach(() => {
  idle = undefined;
  cancelIdle.mockClear();
  vi.stubGlobal(
    "requestIdleCallback",
    vi.fn((run: () => void) => {
      idle = run;
      return 3;
    }),
  );
  vi.stubGlobal("cancelIdleCallback", cancelIdle);
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  document.body.replaceChildren();
  Reflect.deleteProperty(navigator, "connection");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("preloadLinkedApp", () => {
  const spies = () =>
    apps.map((app) =>
      vi.spyOn(app.component, "preload").mockResolvedValue(undefined),
    );

  it("fetches the app a link opens, once", () => {
    const all = spies();
    preloadLinkedApp("?app=about");
    expect(getApp("about")!.component.preload).toHaveBeenCalledTimes(1);
    expect(all.flatMap((spy) => spy.mock.calls)).toHaveLength(1);
  });

  it("fetches it with saveData on: the visitor asked for that app", () => {
    spies();
    saveData(true);
    preloadLinkedApp("?app=about");
    expect(getApp("about")!.component.preload).toHaveBeenCalledTimes(1);
  });

  it.each([
    "",
    "?app=",
    "?app=nope",
    "?app=__proto__",
    "?app=%E0%A4%A",
    // No link can open the player, so nothing is fetched for one.
    "?app=video-player&projectId=x",
  ])("fetches nothing for %j", (search) => {
    const all = spies();
    expect(() => preloadLinkedApp(search)).not.toThrow();
    for (const spy of all) expect(spy).not.toHaveBeenCalled();
  });

  it("fetches nothing, and does not throw, when parse throws", () => {
    const broken = fake("broken");
    broken.app.deepLink = {
      parse: () => {
        throw new Error("bad link");
      },
      format: () => ({}),
    };
    expect(() =>
      preloadLinkedApp("?app=broken", () => broken.app),
    ).not.toThrow();
    expect(broken.preload).not.toHaveBeenCalled();
  });
});

describe("the idle fetch", () => {
  it("takes the apps one at a time, in order", async () => {
    const first = deferred();
    const a = fake("a", () => first.promise);
    const b = fake("b");
    install(a, b);
    expect(a.preload).not.toHaveBeenCalled();

    idle!();
    await settle();
    expect(a.preload).toHaveBeenCalledTimes(1);
    expect(b.preload).not.toHaveBeenCalled();

    first.resolve();
    await settle();
    expect(b.preload).toHaveBeenCalledTimes(1);
  });

  it("asks to be run within 3 s", () => {
    install(fake("a"));
    expect(requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 3000,
    });
  });

  it("fetches nothing with saveData on", async () => {
    const a = fake("a");
    install(a);
    saveData(true);
    idle!();
    await settle();
    expect(a.preload).not.toHaveBeenCalled();
  });

  it("stops at the first failure", async () => {
    const a = fake("a", () => Promise.reject(new Error("offline")));
    const b = fake("b");
    install(a, b);
    idle!();
    await settle();
    expect(a.preload).toHaveBeenCalledTimes(1);
    expect(b.preload).not.toHaveBeenCalled();
  });

  it("is cancelled by the uninstall, also between two apps", async () => {
    const first = deferred();
    const a = fake("a", () => first.promise);
    const b = fake("b");
    const off = install(a, b);
    idle!();
    off();
    expect(cancelIdle).toHaveBeenCalledWith(3);
    first.resolve();
    await settle();
    expect(b.preload).not.toHaveBeenCalled();
  });

  it("waits 1000 ms where there is no requestIdleCallback", () => {
    vi.stubGlobal("requestIdleCallback", undefined);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const a = fake("a");
    install(a);
    vi.advanceTimersByTime(999);
    expect(a.preload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(a.preload).toHaveBeenCalledTimes(1);
  });

  it("that fallback is cancelled by the uninstall", () => {
    vi.stubGlobal("requestIdleCallback", undefined);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const a = fake("a");
    install(a)();
    vi.advanceTimersByTime(5000);
    expect(a.preload).not.toHaveBeenCalled();
  });
});

describe("the fetch on intent", () => {
  /** A control for `id` with a child, as an icon inside a button. */
  function control(id: string | null): Element {
    const button = document.body.appendChild(document.createElement("button"));
    if (id !== null) button.dataset.opensApp = id;
    return button.appendChild(document.createElement("span"));
  }
  const reach = (el: Element, type: string) =>
    el.dispatchEvent(new Event(type, { bubbles: true }));

  it.each(["pointerover", "focusin"])(
    "fetches the marked app on %s, from a child too",
    (type) => {
      const a = fake("a");
      const b = fake("b");
      install(a, b);
      reach(control("b"), type);
      expect(b.preload).toHaveBeenCalledTimes(1);
      expect(a.preload).not.toHaveBeenCalled();
    },
  );

  it("sees the event even where a component stops it", () => {
    const a = fake("a");
    install(a);
    const child = control("a");
    child.addEventListener("pointerover", (e) => e.stopPropagation());
    reach(child, "pointerover");
    expect(a.preload).toHaveBeenCalledTimes(1);
  });

  it("ignores an unmarked element, an unknown id and saveData", () => {
    const a = fake("a");
    install(a);
    reach(control(null), "pointerover");
    reach(control("nope"), "pointerover");
    saveData(true);
    reach(control("a"), "pointerover");
    reach(control("a"), "focusin");
    expect(a.preload).not.toHaveBeenCalled();
  });

  it("is gone after the uninstall", () => {
    const a = fake("a");
    install(a)();
    reach(control("a"), "pointerover");
    reach(control("a"), "focusin");
    expect(a.preload).not.toHaveBeenCalled();
  });
});
