import { lazyApp } from "@/os/apps/lazyApp";
import { defineApp, type NoArgs } from "@/os/apps/types";

// The Terminal's definition. Its values are pinned by index.test.ts: the name,
// the 760 x 480 window, the dock slot 4, the App Grid, a singleton, the icon
// path and a deep link with no params. os/apps/registry.ts needs the default
// export made with defineApp and the id "terminal", so keep both.
//
// registry.ts imports this file into the page's first chunk, so it imports
// only the app loader and the contract. The panel, the command engine and the search
// stay in the lazy chunk behind the import() below.

export default defineApp<NoArgs>({
  id: "terminal",
  name: "Terminal",
  icon: "/icons/apps/terminal.svg",
  window: { width: 760, height: 480, resizable: false },
  capabilities: { minimize: true, maximize: false, close: true },
  singleton: true,
  dock: { pinned: true, order: 4 },
  showInAppGrid: true,
  defaultArgs: {},
  component: lazyApp(() => import("./TerminalApp")),
  // No params: `?app=terminal` opens the app (D16).
  deepLink: { parse: () => ({}), format: () => ({}) },
});
