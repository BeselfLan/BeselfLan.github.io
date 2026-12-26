import { describe, expect, it, vi } from "vitest";
import { loadOnce } from "./loadOnce";

describe("loadOnce", () => {
  it("loads once, and every call shares the promise", async () => {
    const load = vi.fn(() => Promise.resolve("code"));
    const once = loadOnce(load);
    expect(load).not.toHaveBeenCalled();
    const first = once();
    expect(once()).toBe(first);
    await expect(first).resolves.toBe("code");
    expect(once()).toBe(first);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("forgets a rejection, so the next call tries again", async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue("code");
    const once = loadOnce(load);
    await expect(once()).rejects.toThrow("offline");
    await expect(once()).resolves.toBe("code");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("forgets a synchronous throw of the loader", async () => {
    let broken = true;
    const once = loadOnce(() => {
      if (broken) throw new Error("sync");
      return Promise.resolve("code");
    });
    await expect(once()).rejects.toThrow("sync");
    broken = false;
    await expect(once()).resolves.toBe("code");
  });

  it("lets a caller that retries from its catch find the slot empty", async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue("code");
    const once = loadOnce(load);
    await expect(once().catch(() => once())).resolves.toBe("code");
  });

  it("may be ignored: a rejection is never unhandled", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      void loadOnce(() => Promise.reject(new Error("ignored")))();
      // Node reports after the microtasks drain, before the next timer.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
