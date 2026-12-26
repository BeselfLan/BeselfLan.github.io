import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Importing the kernel is what the page's first script does, so each test
// takes fresh modules.
beforeEach(() => {
  vi.resetModules();
});

async function importAt(url: string) {
  window.history.replaceState(null, "", url);
  const { default: about } = await import("@/apps/about");
  const preload = vi
    .spyOn(about.component, "preload")
    .mockResolvedValue(undefined);
  await import("@/os/apps/kernel");
  return preload;
}

describe("importing the kernel", () => {
  it("fetches a link's app, before anything renders", async () => {
    expect(await importAt("/?app=about")).toHaveBeenCalledTimes(1);
  });

  it("fetches nothing without a link", async () => {
    expect(await importAt("/")).not.toHaveBeenCalled();
  });
});

describe("the desktop's early fetches", () => {
  it("are dropped quietly when their chunk does not load", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const chunk = vi.fn(() => {
      throw new Error("offline");
    });
    vi.doMock("@/os/apps/preloadDesktop", chunk);
    try {
      const { useOS } = await import("@/os/store");
      const { useKernel } = await import("@/os/apps/kernel");
      useOS.setState((s) => ({ boot: { ...s.boot, stage: "desktop" } }));
      const { unmount } = renderHook(() => useKernel());
      await vi.dynamicImportSettled();
      // Node reports after the microtasks drain, before the next timer.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(chunk).toHaveBeenCalled();
      expect(unhandled).not.toHaveBeenCalled();
      unmount();
    } finally {
      process.off("unhandledRejection", unhandled);
      vi.doUnmock("@/os/apps/preloadDesktop");
    }
  });
});
