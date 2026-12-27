// What runs in the page. Each exported function is sent to the browser as text,
// so none of them may use anything that is declared outside itself.

/** A button: the selector, and its text when the selector is not enough. */
export interface Control {
  selector: string;
  text?: string;
}

export type Bench = ReturnType<typeof install>;

declare global {
  interface Window {
    __bench: Bench;
  }
}

/**
 * Installed before the page's own scripts, so both timers run from the start of
 * the navigation. `watch` is the app a link asks for.
 */
export function install(watch: string | null) {
  const all = (selector: string) => [
    ...document.querySelectorAll<HTMLElement>(selector),
  ];
  const find = ({ selector, text }: Control) =>
    all(selector).find((el) => !text || el.textContent?.trim() === text);
  const windowOf = (id: string) =>
    `[data-window-id="${id}"], [data-window-id^="${id}:"]`;

  const frame = () =>
    new Promise<void>((done) => requestAnimationFrame(() => done()));
  // A task sent from inside a frame runs once that frame is painted.
  const painted = () =>
    new Promise<number>((done) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => done(performance.now());
      channel.port2.postMessage(0);
    });
  const until = async (what: string, check: () => boolean) => {
    const end = performance.now() + 30_000;
    do {
      await frame();
      if (check()) return painted();
    } while (performance.now() < end);
    throw new Error(`timed out waiting for ${what}`);
  };

  /** Whether any of it is within the screen. A hidden box has no rectangle. */
  const inView = (element: Element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return (
      element.getClientRects().length > 0 &&
      right >= 0 &&
      bottom >= 0 &&
      left <= innerWidth &&
      top <= innerHeight
    );
  };
  // A picture that has not arrived is an empty box. A broken one is `complete`
  // too, and a lazy one out of sight is never asked for.
  const arrived = (box: Element) =>
    [...box.querySelectorAll("img")].every(
      (img) => img.complete || (img.loading === "lazy" && !inView(img)),
    );

  /** Content, not the skeleton. The crash screen is an error. */
  const shown = (id: string) => {
    const box = document
      .querySelector(windowOf(id))
      ?.querySelector("[data-window-content]");
    if (!box) return false;
    // The OS's own alert stands directly in the window; an app's is deeper.
    if (box.querySelector(':scope > [role="alert"]')) {
      throw new Error(`${id} shows the crash screen`);
    }
    if (box.querySelector("[data-app-skeleton]")) return false;
    return (
      (box.textContent?.trim() !== "" ||
        box.querySelector("img, svg, canvas, video, iframe") !== null) &&
      arrived(box)
    );
  };
  /** The window's own fade is over: nothing around its content is see-through. */
  const clear = (id: string) => {
    let box = document
      .querySelector(windowOf(id))
      ?.querySelector("[data-window-content]");
    for (; box; box = box.parentElement) {
      if (Number(getComputedStyle(box).opacity) < 1) return false;
    }
    return true;
  };
  /**
   * The dock, its icons and the wallpaper, with no boot screen over them. The
   * wallpaper's picture has arrived; it may not be drawn yet, so on desktop
   * this is still about 0.1 s before the eye sees it.
   */
  const desktop = () => {
    if (
      document.querySelector("[data-dock]") === null ||
      document.querySelector("[data-boot-stage]") !== null
    ) {
      return false;
    }
    const wallpaper = document.querySelector("[data-wallpaper]");
    // Without it the timer would stop early and flatter that version.
    if (!wallpaper) throw new Error("the desktop has no [data-wallpaper]");
    const picture = /url\("(.+)"\)/.exec(
      getComputedStyle(wallpaper).backgroundImage,
    )?.[1];
    return (
      arrived(document.body) &&
      (!picture || performance.getEntriesByName(picture).length > 0)
    );
  };

  const toggleGrid = async () => {
    find({
      selector: '[data-dock] [aria-controls="desktop-app-grid"]',
    })?.click();
    await frame();
    await frame();
  };

  let blockedMs = 0;
  new PerformanceObserver((list) => {
    for (const task of list.getEntries()) {
      blockedMs += Math.max(0, task.duration - 50);
    }
  }).observe({ type: "longtask", buffered: true });

  const bench = {
    /** When the desktop was painted, and what came before it. */
    desktop: until("the desktop", desktop).then((readyMs) => ({
      readyMs,
      firstPaintMs:
        performance.getEntriesByName("first-contentful-paint")[0]?.startTime ??
        readyMs,
      blockedMs,
    })),
    /** When the app of the link was painted. Settles only if it is opened. */
    linked: watch
      ? until(watch, () => desktop() && shown(watch)).then((ms) => {
          shown(watch);
          return ms;
        })
      : null,
    /** The control that opens the app, with the grid left open for a tile. */
    async reach(id: string): Promise<Control | null> {
      const dock = { selector: `[data-dock-app="${id}"]` };
      if (find(dock)) return dock;
      const tile = { selector: `[data-app-grid-tile="${id}"]` };
      await toggleGrid();
      if (find(tile)) return tile;
      await toggleGrid();
      return null;
    },
    has: (control: Control) => find(control) !== undefined,
    isOpen: (id: string) => all(windowOf(id)).length > 0,
    /**
     * From the click until the app is drawn, and until it is seen clearly,
     * which is after the window has faded in.
     */
    async open(id: string, control: Control) {
      await until(control.selector, () => find(control) !== undefined);
      // Clicked at the start of a frame, so the wait for the screen's next
      // refresh is not in the figure.
      await frame();
      const start = performance.now();
      find(control)!.click();
      // React has drawn the click's result by the next microtask.
      await null;
      const drawn = shown(id)
        ? await painted()
        : await until(id, () => shown(id));
      // An app that crashed while the frame was drawn was never shown.
      shown(id);
      const seen = clear(id)
        ? drawn
        : await until(`${id} to fade in`, () => shown(id) && clear(id));
      return { drawnMs: drawn - start, seenMs: seen - start };
    },
    async close(id: string) {
      all(windowOf(id))[0]
        ?.querySelector<HTMLElement>('button[aria-label="Close"]')
        ?.click();
      await until(`${id} to close`, () => all(windowOf(id)).length === 0);
    },
  };
  // A failure is reported when the promise is read, not as a page error.
  bench.desktop.catch(() => {});
  bench.linked?.catch(() => {});
  window.__bench = bench;
  return bench;
}

/**
 * The bytes of this visit as they crossed the line, without headers. `html` is
 * the page's own text, which says what its first load is: the scripts it names.
 * Only what had arrived by `until` is counted, `total` apart.
 */
export function transferred({ html, until }: { html: string; until: number }) {
  const named = new Set(
    [
      ...new DOMParser()
        .parseFromString(html, "text/html")
        .querySelectorAll(
          "script[src]:not([nomodule]), link[rel=modulepreload], link[rel=preload][as=script]",
        ),
    ].map(
      (el) =>
        new URL(
          el.getAttribute("src") ?? el.getAttribute("href")!,
          location.href,
        ).href,
    ),
  );
  const page = (
    performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming
  ).encodedBodySize;
  const files = performance.getEntriesByType(
    "resource",
  ) as PerformanceResourceTiming[];
  const sum = (list: PerformanceResourceTiming[]) =>
    list.reduce((bytes, file) => bytes + file.encodedBodySize, 0);
  const early = files.filter((file) => file.responseEnd <= until);
  const scripts = early.filter((file) =>
    new URL(file.name).pathname.endsWith(".js"),
  );
  return {
    html: page,
    /** The scripts the HTML names. */
    named: sum(scripts.filter((file) => named.has(file.name))),
    /** The others, whose names only a running script knows. */
    later: sum(scripts.filter((file) => !named.has(file.name))),
    beforeReady: page + sum(early),
    total: page + sum(files),
  };
}
