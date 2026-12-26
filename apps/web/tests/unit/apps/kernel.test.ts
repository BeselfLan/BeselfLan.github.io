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
