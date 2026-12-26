import type { AppLookup } from "./AppHost";
import { parseDeepLink } from "./deepLink";
import { apps, getApp } from "./registry";
import type { AnyAppDefinition } from "./types";

// When an app's code is fetched early (ADR-0032). Nothing here reads `window`
// or `navigator` at import, so the server build can load the file. A failed
// fetch is dropped: opening the app tries again and shows what went wrong.

/**
 * True when the visitor asked for less data. Only some browsers have
 * `navigator.connection`, and the DOM types have no such field. Read at each
 * use, because it can change.
 */
function savesData(): boolean {
  const { connection } = navigator as Navigator & {
    connection?: { saveData?: boolean };
  };
  return connection?.saveData === true;
}

/** Fetches one app's code and drops a failure. */
function fetchEarly(app: AnyAppDefinition | undefined): void {
  app?.component.preload().catch(() => {});
}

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
    if (link) fetchEarly(lookup(link.appId));
  } catch {
    // A parse that throws ignores the link, as it does when the link opens.
  }
}

/**
 * Fetches every app once the browser is idle, one after another, so that at
 * most one download competes with the wallpaper and each app's start-up is its
 * own task. It stops at the first failure: the visitor is offline, or the site
 * was redeployed, and an open tries again anyway. Returns the cancel.
 */
function preloadWhenIdle(list: readonly AnyAppDefinition[]): () => void {
  let stopped = false;
  const run = async () => {
    for (const app of list) {
      if (stopped || savesData()) return;
      try {
        await app.component.preload();
      } catch {
        return;
      }
    }
  };
  // Safari has no requestIdleCallback.
  if (typeof requestIdleCallback !== "function") {
    const timer = setTimeout(() => void run(), 1000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }
  const request = requestIdleCallback(() => void run(), { timeout: 3000 });
  return () => {
    stopped = true;
    cancelIdleCallback(request);
  };
}

/**
 * Fetches an app when the pointer or the focus reaches something that opens it.
 * A control says which with `data-opens-app="<id>"`, on itself or on an element
 * around it. One listener on the document, so a control only adds the
 * attribute. Returns the uninstall.
 */
function preloadOnIntent(list: readonly AnyAppDefinition[]): () => void {
  const onIntent = ({ target }: Event) => {
    if (!(target instanceof Element) || savesData()) return;
    const marked = target.closest("[data-opens-app]");
    if (!marked) return;
    const id = marked.getAttribute("data-opens-app");
    fetchEarly(list.find((app) => app.id === id));
  };
  // In the capture phase, so no component can stop the event first.
  const events = ["pointerover", "focusin"] as const;
  events.forEach((type) => document.addEventListener(type, onIntent, true));
  return () => {
    events.forEach((type) =>
      document.removeEventListener(type, onIntent, true),
    );
  };
}

/** Both early fetches of a running desktop. Returns the uninstall. */
export function installPreloads(
  list: readonly AnyAppDefinition[] = apps,
): () => void {
  const uninstall = [preloadWhenIdle(list), preloadOnIntent(list)];
  return () => uninstall.forEach((off) => off());
}
