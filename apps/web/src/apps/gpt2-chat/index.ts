import { lazyApp } from "@/os/apps/lazyApp";
import { defineApp, type NoArgs } from "@/os/apps/types";

// GPT-2 Chat's definition (#242; the race in it is #198's). Its values
// are pinned by index.test.ts: the name, the 760 x 600 window, a singleton and
// a deep link with no params, so `?app=gpt2-chat` opens it. It is in the App
// Grid, and in the dock only while it has a window, so a minimised one comes
// back.
//
// registry.ts imports this file into the page's first chunk, so it imports
// only the app loader and the contract. The window, the race and its worker
// stay in the lazy chunk behind the import() below.

export default defineApp<NoArgs>({
  id: "gpt2-chat",
  name: "GPT-2 Chat",
  icon: "/icons/apps/gpt2-chat.svg",
  window: { width: 760, height: 600, resizable: false },
  capabilities: { minimize: true, maximize: false, close: true },
  singleton: true,
  dock: { pinned: false, order: 6 },
  showInAppGrid: true,
  defaultArgs: {},
  component: lazyApp(() => import("./Gpt2SpeedApp")),
  // No params: `?app=gpt2-chat` opens the app (D16).
  deepLink: { parse: () => ({}), format: () => ({}) },
});
