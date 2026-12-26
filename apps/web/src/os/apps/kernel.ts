"use client";

import { useEffect } from "react";
import { showsDesktop } from "../boot/BootSequence";
import { installFramePresses } from "../input/frames";
import { installShortcuts } from "../input/shortcuts";
import { os, useOS } from "../store";
import { applyDeepLink, startUrlSync } from "./deepLink";
import { installPreloads, preloadLinkedApp } from "./preload";
import { appLookup } from "./registry";

// At module level, so a link's app starts downloading when this script runs,
// before React hydrates and opens its window.
if (typeof window !== "undefined") preloadLinkedApp(window.location.search);

/**
 * What the page runs once so the OS works: the app lookup, the deep link in
 * the URL, the URL sync, the keyboard, presses in framed pages and the early
 * fetches of the apps' code. Call it from page.tsx only.
 */
export function useKernel(): void {
  // A plain effect, not a layout effect: Screen's layout effects set the work
  // area first, so a window opened by the link is placed in the real one (#32).
  // The lookup comes before the link, because openApp needs it (#31). The URL
  // is read here and not with useSearchParams, which a static export would
  // wrap in Suspense, so the server HTML stays the boot screen (plan 9).
  useEffect(() => {
    os.windows.setAppLookup(appLookup);
    applyDeepLink(window.location.search);
    return startUrlSync();
  }, []);

  // The keyboard (#64), presses in framed pages (#196) and the early fetches
  // (#217) work while the desktop shows. One install each, with the uninstalls as the cleanup: Strict
  // Mode's install, uninstall, install is fine, and two installs at once would
  // handle every key twice.
  const desktop = useOS((s) => showsDesktop(s.boot.stage));
  useEffect(() => {
    if (!desktop) return undefined;
    const uninstall = [
      installShortcuts(),
      installFramePresses(),
      installPreloads(),
    ];
    return () => uninstall.forEach((off) => off());
  }, [desktop]);
}
