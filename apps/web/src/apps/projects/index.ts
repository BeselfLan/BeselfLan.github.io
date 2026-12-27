import { lazyApp } from "@/os/apps/lazyApp";
import { isContentId, linkParams } from "@/os/apps/linkParams";
import { defineApp } from "@/os/apps/types";
import { isFilterId, type FilterId } from "./filters";

// The Projects definition (plan 5.1). It keeps the default export made with
// defineApp and the id "projects", because os/apps/registry.ts depends on both.
// registry.ts imports this file into the page's first chunk, so it imports only
// what that chunk can carry: the app loader, the link codec, the contract and
// the type-only filters. The component stays lazy.
//
// The deep link (D16) carries both args: `?app=projects&item=<id>` opens the
// panel of that entry, and `&filter=<chip>` starts on that chip
// (os/apps/linkParams.ts).

/**
 * `item` is an entry id to open in the panel; `filter` is the chip to start on.
 * `viewFor` (filters.ts) turns them into the starting view.
 */
export interface ProjectsArgs {
  item?: string;
  filter?: FilterId;
}

export default defineApp<ProjectsArgs>({
  id: "projects",
  name: "Projects",
  icon: "/icons/apps/projects.svg",
  window: { width: 1040, height: 640, resizable: false },
  capabilities: { minimize: true, maximize: false, close: true },
  singleton: true,
  dock: { pinned: true, order: 1 },
  showInAppGrid: true,
  defaultArgs: {},
  component: lazyApp(() => import("./ProjectsApp")),
  deepLink: linkParams<ProjectsArgs>({
    item: isContentId,
    filter: isFilterId,
  }),
});
