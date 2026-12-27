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

  // The browser says when a picture was put on the screen (Element Timing), for
  // an element marked before that. A CSS background or an SVG <image> inside an
  // app is not waited for; no app has one.
  const PICTURES = "img, video[poster], [data-wallpaper]";
  // Every file must be found again; the browser keeps only 250 by default.
  performance.setResourceTimingBufferSize(3000);
  const paints: { element: Element | null; url: string; renderTime: number }[] =
    [];
  new PerformanceObserver((list) => {
    paints.push(...(list.getEntries() as unknown as typeof paints));
  }).observe({ type: "element", buffered: true });
  new MutationObserver(() => {
    for (const el of all(`:is(${PICTURES}):not([elementtiming])`)) {
      el.setAttribute("elementtiming", "bench");
    }
  }).observe(document, {
    childList: true,
    subtree: true,
    attributeFilter: ["poster"],
  });

  /** Those with a part on the screen, clipped as the browser clips them. */
  const inView = (elements: Element[]) =>
    new Promise<Element[]>((done) => {
      if (elements.length === 0) return done([]);
      const observer = new IntersectionObserver((entries) => {
        observer.disconnect();
        done(
          entries
            .filter((e) => e.isIntersecting)
            .map((e) => e.target)
            .filter((el) => getComputedStyle(el).visibility !== "hidden"),
        );
      });
      for (const element of elements) observer.observe(element);
    });
  /** True when its file is here, false with nothing to draw, null until then. */
  const file = (el: Element) => {
    if (el instanceof HTMLImageElement) {
      return el.complete ? el.naturalWidth > 0 : null;
    }
    const url =
      el instanceof HTMLVideoElement
        ? el.poster
        : /url\("(.+?)"\)/.exec(getComputedStyle(el).backgroundImage)?.[1];
    if (!url) return false;
    const [entry] = performance.getEntriesByName(
      url,
    ) as PerformanceResourceTiming[];
    if (entry) return entry.responseStatus < 400;
    return url.startsWith("data:") || null;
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
   * The one case of the builds that Element Timing gets wrong: a picture that is
   * there in the first frame of a window still fading in from nothing, as
   * Projects' icons are when it is opened again. Chrome reports no paint for it,
   * or one after the fade, but it goes on the screen with that frame, so it is
   * not waited for. Called at that frame; empty for a window that does not fade.
   */
  const unreported = (id: string) =>
    new Set(
      clear(id)
        ? []
        : [
            ...document.querySelector(windowOf(id))!.querySelectorAll(PICTURES),
          ].filter((el) => file(el) === true),
    );
  /**
   * `end`, or later: when the last picture of `box` that is in view was put on
   * the screen. One that is there and is not drawn is an error, because
   * leaving it out would make that version look faster.
   */
  const pictured = async (
    box: Element,
    end: number,
    withWindow = new Set<Element>(),
  ) => {
    const limit = performance.now() + 30_000;
    const since = new Map<Element, number>();
    do {
      let last = end;
      let waiting = false;
      const pictures = [...box.querySelectorAll(PICTURES)].filter(
        (el) => !withWindow.has(el),
      );
      for (const el of await inView(pictures)) {
        const paint = paints.find((p) => p.element === el);
        const here = paint ? false : file(el);
        if (paint) last = Math.max(last, paint.renderTime);
        // A picture that is here and has no size shows nothing.
        const { width, height } = el.getBoundingClientRect();
        if (here === false || (here && width * height === 0)) continue;
        if (here) {
          since.set(el, since.get(el) ?? performance.now());
          if (performance.now() - since.get(el)! > 1000) {
            throw new Error(`in view and never drawn: ${el.outerHTML}`);
          }
        }
        waiting = true;
      }
      if (!waiting) return last;
      await frame();
    } while (performance.now() < limit);
    throw new Error("timed out waiting for a picture");
  };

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
      box.textContent?.trim() !== "" ||
      box.querySelector("img, svg, canvas, video, iframe") !== null
    );
  };
  /** The dock and the wallpaper's element, with no boot screen over them. */
  const desktop = () => {
    if (
      document.querySelector("[data-dock]") === null ||
      document.querySelector("[data-boot-stage]") !== null
    ) {
      return false;
    }
    // Without it the timer would stop early and flatter that version.
    if (!document.querySelector("[data-wallpaper]")) {
      throw new Error("the desktop has no [data-wallpaper]");
    }
    return true;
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
    paints,
    /** When the desktop was on the screen, and what came before it. */
    desktop: until("the desktop", desktop)
      .then((ms) => pictured(document.body, ms))
      .then((readyMs) => ({
        readyMs,
        firstPaintMs:
          performance.getEntriesByName("first-contentful-paint")[0]
            ?.startTime ?? readyMs,
        blockedMs,
      })),
    /** When the app of the link was drawn. Settles only if it is opened. */
    linked: watch
      ? until(watch, () => desktop() && shown(watch))
          .then((ms) => pictured(document.body, ms, unreported(watch)))
          .then((ms) => {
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
      const filled = shown(id)
        ? await painted()
        : await until(id, () => shown(id));
      // An app that crashed while the frame was drawn was never shown.
      shown(id);
      // The fade and the pictures run beside each other.
      const [drawn, faded] = await Promise.all([
        pictured(document.querySelector(windowOf(id))!, filled, unreported(id)),
        clear(id)
          ? filled
          : until(`${id} to fade in`, () => shown(id) && clear(id)),
      ]);
      return {
        drawnMs: drawn - start,
        seenMs: Math.max(drawn, faded) - start,
      };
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
 * Only what had arrived by `until` is counted, `total` apart. `files` are what
 * the minimum is worked out from: the HTML, those scripts and the pictures that
 * were drawn, without what came from the cache.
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
  const [page] = performance.getEntriesByType(
    "navigation",
  ) as PerformanceNavigationTiming[];
  const drawn = new Set(
    window.__bench.paints
      .filter((paint) => paint.renderTime <= until)
      .map((paint) => paint.url),
  );
  const files = performance.getEntriesByType(
    "resource",
  ) as PerformanceResourceTiming[];
  const sum = (list: PerformanceResourceTiming[]) =>
    list.reduce((bytes, file) => bytes + file.encodedBodySize, 0);
  const early = files.filter((file) => file.responseEnd <= until);
  return {
    // An HTML that has not ended has a `responseEnd` of 0.
    files: [page, ...early]
      .filter(
        (file) =>
          (file === page || named.has(file.name) || drawn.has(file.name)) &&
          file.transferSize > 0 &&
          file.responseEnd > 0 &&
          file.responseEnd <= until,
      )
      .map((file) => ({
        askedMs: file.startTime,
        arrivedMs: file.responseEnd,
        bytes: file.encodedBodySize,
      })),
    html: page.encodedBodySize,
    /** The scripts the HTML names. */
    scripts: sum(early.filter((file) => named.has(file.name))),
    beforeReady: page.encodedBodySize + sum(early),
    total: page.encodedBodySize + sum(files),
  };
}
