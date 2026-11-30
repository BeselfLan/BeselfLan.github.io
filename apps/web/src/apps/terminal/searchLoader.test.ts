// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import * as realLib from "@/lib/search";
import { staticContent } from "@/content/static";
import { createTerminalSearch, type SearchModules } from "./searchLoader";

// The default importer loads the real `lib/search` and the real registry, so
// the first describe runs the whole path. The others give the loader an
// importer of their own and count what it does.

const modules: SearchModules = { lib: realLib, apps: [] };
const importerOf = () =>
  vi.fn<() => Promise<SearchModules>>(() => Promise.resolve(modules));

describe("the default importer", () => {
  it("finds Python first, and passes the limit through", async () => {
    const search = createTerminalSearch(staticContent);
    const [first, ...rest] = await search("python", 1);
    expect(first.key).toBe("skill:python");
    expect(rest).toEqual([]);
    expect(await search("python", 3)).toHaveLength(3);
  });

  it("includes the apps of the registry", async () => {
    const search = createTerminalSearch(staticContent);
    const keys = (await search("projects", 8)).map((r) => r.key);
    expect(keys).toContain("app:projects");
  });

  it("returns nothing for a blank query", async () => {
    const search = createTerminalSearch(staticContent);
    expect(await search("   ", 8)).toEqual([]);
  });
});

describe("the loader", () => {
  it("does not call the importer when the search is created", async () => {
    const importer = importerOf();
    createTerminalSearch(staticContent, importer);
    await Promise.resolve();
    expect(importer).not.toHaveBeenCalled();
  });

  it("runs the importer once for three calls at the same time", async () => {
    const importer = importerOf();
    const search = createTerminalSearch(staticContent, importer);
    const all = await Promise.all([
      search("python", 1),
      search("react", 1),
      search("pong", 1),
    ]);
    expect(importer).toHaveBeenCalledTimes(1);
    expect(all.map((r) => r[0].key)).toEqual([
      "skill:python",
      "skill:react",
      "entry:pong",
    ]);
  });

  it("does not run it again for a later call", async () => {
    const importer = importerOf();
    const search = createTerminalSearch(staticContent, importer);
    await search("python", 1);
    await search("react", 1);
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it("builds the index once, across concurrent and later calls", async () => {
    const buildSearchIndex = vi.fn(realLib.buildSearchIndex);
    const importer = vi.fn<() => Promise<SearchModules>>(() =>
      Promise.resolve({ lib: { ...realLib, buildSearchIndex }, apps: [] }),
    );
    const search = createTerminalSearch(staticContent, importer);
    await Promise.all([search("a", 1), search("b", 1)]);
    await search("c", 1);
    expect(buildSearchIndex).toHaveBeenCalledTimes(1);
    expect(buildSearchIndex.mock.calls[0][0]).toBe(staticContent);
  });

  it("gives the index the apps the importer returned", async () => {
    const importer = vi.fn<() => Promise<SearchModules>>(() =>
      Promise.resolve({
        lib: realLib,
        apps: [
          { id: "zz-app", name: "Zz App", dock: null, showInAppGrid: true },
        ],
      }),
    );
    const search = createTerminalSearch(staticContent, importer);
    expect((await search("zz app", 1))[0].key).toBe("app:zz-app");
  });
});

describe("a load that fails", () => {
  it("rejects once, and the next call tries again", async () => {
    const importer = importerOf()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(modules);
    const search = createTerminalSearch(staticContent, importer);
    await expect(search("python", 1)).rejects.toThrow("offline");
    expect((await search("python", 1))[0].key).toBe("skill:python");
    expect(importer).toHaveBeenCalledTimes(2);
    // The second load is kept.
    await search("python", 1);
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it("rejects every caller of one failed load, and a retry from the catch works", async () => {
    const importer = importerOf()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(modules);
    const search = createTerminalSearch(staticContent, importer);
    const settled = await Promise.allSettled([
      search("python", 1),
      search("react", 1),
    ]);
    expect(settled.map((s) => s.status)).toEqual(["rejected", "rejected"]);
    expect(importer).toHaveBeenCalledTimes(1);
    // A caller that retries straight from its own catch finds the slot empty.
    const retried = await search("python", 1).catch(() => search("python", 1));
    expect(retried[0].key).toBe("skill:python");
  });

  it("turns a synchronous throw of the importer into a rejection", async () => {
    const importer = importerOf().mockImplementationOnce(() => {
      throw new Error("sync");
    });
    const search = createTerminalSearch(staticContent, importer);
    let promise: ReturnType<typeof search> | undefined;
    expect(() => {
      promise = search("python", 1);
    }).not.toThrow();
    await expect(promise).rejects.toThrow("sync");
    expect((await search("python", 1))[0].key).toBe("skill:python");
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it("forgets a load whose index build throws", async () => {
    let calls = 0;
    const importer = vi.fn<() => Promise<SearchModules>>(() => {
      calls += 1;
      const first = calls === 1;
      return Promise.resolve({
        lib: {
          ...realLib,
          buildSearchIndex: (
            ...args: Parameters<typeof realLib.buildSearchIndex>
          ) => {
            if (first) throw new Error("bad index");
            return realLib.buildSearchIndex(...args);
          },
        },
        apps: [],
      });
    });
    const search = createTerminalSearch(staticContent, importer);
    await expect(search("python", 1)).rejects.toThrow("bad index");
    expect((await search("python", 1))[0].key).toBe("skill:python");
  });
});

describe("the content that is searched", () => {
  it("is the content passed in", async () => {
    const zymurgy = {
      id: "zymurgy",
      name: "Zymurgy",
      category: "practice" as const,
      icon: "box",
      color: "#123456",
      description: "Brewing.",
    };
    const fixture = { ...staticContent, skills: () => [zymurgy] };
    const search = createTerminalSearch(fixture, importerOf());
    expect((await search("zymurgy", 8)).map((r) => r.key)).toEqual([
      "skill:zymurgy",
    ]);
    // The real content does not know it, so the result is not a leftover.
    const real = createTerminalSearch(staticContent, importerOf());
    expect(await real("zymurgy", 8)).toEqual([]);
  });
});
