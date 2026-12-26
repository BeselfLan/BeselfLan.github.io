import type { AnyAppDefinition } from "./types";

// The early fetches of a running desktop (ADR-0032). The kernel imports this
// file when the desktop shows, so it stays out of the first load. It imports
// types only and takes the apps as an argument: a value shared with the first
// load would cost that load an export.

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

/**
 * Installs both fetches and returns the uninstall.
 *
 * Once the browser is idle: every app, one after another, so that at most one
 * download competes with the wallpaper and each app's start-up is its own task.
 * It stops at the first failure: the visitor is offline, or the site was
 * redeployed, and an open tries again anyway.
 *
 * On intent: the app of what the pointer or the focus reaches. A control says
 * which with `data-opens-app="<id>"`, on itself or on an element around it, so
 * it only adds the attribute.
 */
export function installPreloads(list: readonly AnyAppDefinition[]): () => void {
  const off = new AbortController();
  const { signal } = off;

  const onIntent = ({ target }: Event) => {
    if (!(target instanceof Element) || savesData()) return;
    const marked = target.closest("[data-opens-app]");
    if (!marked) return;
    const id = marked.getAttribute("data-opens-app");
    // A failure is dropped (see `AppComponent`): opening the app tries again.
    void list.find((app) => app.id === id)?.component.preload();
  };
  // In the capture phase, so no component can stop the event first.
  for (const type of ["pointerover", "focusin"]) {
    document.addEventListener(type, onIntent, { capture: true, signal });
  }

  const run = async () => {
    try {
      for (const app of list) {
        if (signal.aborted || savesData()) return;
        await app.component.preload();
      }
    } catch {
      // Stop at the first failure.
    }
  };
  // Safari has no requestIdleCallback.
  const idle = typeof requestIdleCallback === "function";
  const request = idle
    ? requestIdleCallback(run, { timeout: 3000 })
    : window.setTimeout(run, 1000);

  return () => {
    off.abort();
    (idle ? cancelIdleCallback : clearTimeout)(request);
  };
}
