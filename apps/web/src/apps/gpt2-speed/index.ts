import { lazyApp } from "@/os/apps/lazyApp";
import { defineApp, type NoArgs } from "@/os/apps/types";

// GPT-2 Speed Test's definition (#198). Its values are pinned by index.test.ts:
// the name, the 760 x 600 window, a singleton and a deep link with no params,
// so `?app=gpt2-speed` opens it. It is not in the dock or the App Grid, so it
// has no Minimise: there would be nothing to bring it back from.
//
// registry.ts imports this file into the page's first chunk, so it imports
// only the app loader and the contract. The window, the loops and the worker stay in
// the lazy chunk behind the import() below.

export default defineApp<NoArgs>({
  id: "gpt2-speed",
  name: "GPT-2 Speed Test",
  icon: "/icons/apps/gpt2-speed.svg",
  window: { width: 760, height: 600, resizable: false },
  capabilities: { minimize: false, maximize: false, close: true },
  singleton: true,
  dock: null,
  showInAppGrid: false,
  defaultArgs: {},
  component: lazyApp(() => import("./Gpt2SpeedApp")),
  // No params: `?app=gpt2-speed` opens the app (D16).
  deepLink: { parse: () => ({}), format: () => ({}) },
});
