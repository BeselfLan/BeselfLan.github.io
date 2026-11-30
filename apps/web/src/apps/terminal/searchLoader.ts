// The only file in this folder that loads code. It reaches `lib/search` and the
// app registry only through `import()` (#172's split; `lib/search.test.ts`
// guards it), so the search code stays out of the page's first chunk. The
// registry is already in that chunk, through the dock and the top bar, so
// loading it here costs nothing.
//
// The index is built from the content it is given and the registry's apps, once
// and on the first search. A failed load is forgotten, so the next search tries
// again. The shape follows `createSearchLoader` in os/desktop/topBarSearch.ts,
// which is copied and not imported: that file belongs to the desktop and
// imports the store.
import type { SearchApp, SearchContent, SearchIndex } from "@/lib/search";
import type { SearchFn } from "./commands";

/** The two modules the search needs, as the importer hands them over. */
export interface SearchModules {
  lib: typeof import("@/lib/search");
  apps: readonly SearchApp[];
}

const importModules = (): Promise<SearchModules> =>
  Promise.all([import("@/lib/search"), import("@/os/apps/registry")]).then(
    ([lib, { apps }]) => ({ lib, apps }),
  );

interface Engine {
  lib: SearchModules["lib"];
  index: SearchIndex;
}

/**
 * A `SearchFn` over `content`. Nothing loads until the first call. Concurrent
 * and later calls share one load and one index. A load that fails rejects its
 * callers and is not kept.
 */
export function createTerminalSearch(
  content: SearchContent,
  importer: () => Promise<SearchModules> = importModules,
): SearchFn {
  let pending: Promise<Engine> | null = null;

  const load = (): Promise<Engine> => {
    if (pending === null) {
      // The wrapper turns a synchronous throw of the importer into a rejection.
      const attempt = new Promise<SearchModules>((resolve) =>
        resolve(importer()),
      ).then(({ lib, apps }) => ({
        lib,
        index: lib.buildSearchIndex(content, apps),
      }));
      pending = attempt;
      // Registered before the caller's own handlers, so a caller that retries
      // from its catch finds the slot empty.
      attempt.catch(() => {
        if (pending === attempt) pending = null;
      });
    }
    return pending;
  };

  return async (query, limit) => {
    const { lib, index } = await load();
    return lib.searchContent(index, query, { limit });
  };
}
