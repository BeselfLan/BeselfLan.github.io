import type { AppLookup } from "./AppHost";
import { parseDeepLink } from "./deepLink";
import { getApp } from "./registry";

// The early fetch that is part of the page's first load: the app of a link
// (ADR-0032). The fetches of a running desktop are in preloadDesktop.ts, which
// loads with the desktop. Nothing here reads `window` at import, so the server
// build can load the file.

/**
 * Fetches the app a link asks for. It takes what `applyDeepLink` would open and
 * nothing else, and it ignores saveData: the visitor asked for that app.
 */
export function preloadLinkedApp(
  search: string,
  lookup: AppLookup = getApp,
): void {
  try {
    const link = parseDeepLink(search, lookup);
    // A failure is dropped (see `AppComponent`): opening the app tries again.
    if (link) void lookup(link.appId)?.component.preload();
  } catch {
    // A parse that throws ignores the link, as it does when the link opens.
  }
}
