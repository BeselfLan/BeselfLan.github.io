import { lazyApp } from "@/os/apps/lazyApp";
import { isContentId, linkParams } from "@/os/apps/linkParams";
import { defineApp } from "@/os/apps/types";

// The Browser (#197): a window on the deployed project sites. It opens only the
// entries that have `embed`, never an address from the URL or the visitor.
//
// registry.ts imports this file into the page's first chunk, so it imports only
// the app loader, the link codec and the contract. The link therefore checks an
// id's shape and not the list, which the component does, with the content.

/** `site` is the id of the entry whose site to show; unset is the start page. */
export interface BrowserArgs {
  site?: string;
}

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
  deepLink: linkParams<BrowserArgs>({ site: isContentId }),
});
