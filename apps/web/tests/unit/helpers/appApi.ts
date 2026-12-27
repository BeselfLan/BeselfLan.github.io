import { vi } from "vitest";
import { staticContent } from "@/content/static";
import type { AppApi } from "@/os/apps/types";

/**
 * An `AppApi` of `vi.fn()`s over the real content, for a test that renders an
 * app by itself. `over` replaces members. There is no cast, so a new method on
 * `AppApi` is a type error here, and in this one file.
 */
export function fakeAppApi(over: Partial<AppApi> = {}) {
  let onVisible: (visible: boolean) => void = () => {};
  const unsubscribe = vi.fn();
  const mocks = {
    close: vi.fn<AppApi["close"]>(),
    minimize: vi.fn<AppApi["minimize"]>(),
    focus: vi.fn<AppApi["focus"]>(),
    setTitle: vi.fn<AppApi["setTitle"]>(),
    openApp: vi.fn<AppApi["openApp"]>(),
    notify: vi.fn<AppApi["notify"]>(),
    isVisible: vi.fn<AppApi["isVisible"]>(() => true),
    subscribeVisible: vi.fn<AppApi["subscribeVisible"]>((cb) => {
      onVisible = cb;
      return unsubscribe;
    }),
    bounds: vi.fn<AppApi["bounds"]>(() => ({ width: 1000, height: 580 })),
    registerShortcut: vi.fn<AppApi["registerShortcut"]>(() => () => {}),
  };
  const api: AppApi = {
    ...mocks,
    content: staticContent,
    media: { status: () => "unknown", resolve: () => Promise.resolve(null) },
    ...over,
  };
  return {
    api,
    mocks,
    /** What the default `subscribeVisible` returns. */
    unsubscribe,
    /** Tells the last subscriber. */
    setVisible: (visible: boolean) => onVisible(visible),
  };
}
