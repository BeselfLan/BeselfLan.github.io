// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import * as realLib from "@/lib/search";
import { staticContent } from "@/content/static";
import { createTerminalSearch, type SearchModules } from "./searchLoader";

// The default importer loads the real `lib/search` and the real registry, so
// the first describe runs the whole path. The others give the loader an
// importer of their own and count what it does. lib/loadOnce.test.ts has the
// rules of loading once and of forgetting a failure.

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

  it("loads once and builds the index once, across concurrent and later calls", async () => {
    const buildSearchIndex = vi.fn(realLib.buildSearchIndex);
    const importer = vi.fn<() => Promise<SearchModules>>(() =>
      Promise.resolve({ lib: { ...realLib, buildSearchIndex }, apps: [] }),
    );
    const search = createTerminalSearch(staticContent, importer);
    await Promise.all([search("a", 1), search("b", 1)]);
    await search("c", 1);
    expect(importer).toHaveBeenCalledTimes(1);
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
