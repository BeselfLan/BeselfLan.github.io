import { lazyApp } from "@/os/apps/lazyApp";
import { defineApp } from "@/os/apps/types";

// The Browser (#197): a window on the deployed project sites. It opens only the
// entries that have `embed`, never an address from the URL or the visitor.
//
// registry.ts imports this file into the page's first chunk, so it imports only
// the app loader and the contract. `parse` therefore checks an id's shape and
// not the list, which the component does, with the content.

/** `site` is the id of the entry whose site to show; unset is the start page. */
export interface BrowserArgs {
  site?: string;
}

// The id pattern of `IdSchema`, repeated to keep the content package out, and
// the length limit of the Projects link.
const SITE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_SITE = 64;

export default defineApp<BrowserArgs>({
  id: "browser",
  name: "Browser",
  icon: "/icons/apps/browser.svg",
  window: { width: 1180, height: 760, resizable: false },
  capabilities: { minimize: true, maximize: false, close: true },
  singleton: true,
  // A dock icon only while it has a window, so a minimised one comes back.
  dock: { pinned: false, order: 5 },
  showInAppGrid: true,
  defaultArgs: {},
  component: lazyApp(() => import("./BrowserApp")),
  deepLink: {
    parse: (params) => {
      const site = params.get("site");
      return site && site.length <= MAX_SITE && SITE_ID.test(site)
        ? { site }
        : {};
    },
    format: ({ site }): Record<string, string> => (site ? { site } : {}),
  },
});
