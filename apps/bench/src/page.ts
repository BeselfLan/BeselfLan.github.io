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
 * GPT-2 Chat wakes its service as its window opens. The page answers that
 * itself, so no server ever sees it. Every other request goes out as it is.
 * Not a Playwright route, which would turn the browser's cache off.
 */
export function answerWake(path: string) {
  const send = window.fetch.bind(window);
  window.fetch = (input, init) =>
    init?.method === "POST" &&
    new URL(String(input), location.href).href === location.origin + path
      ? Promise.resolve(Response.json({ state: "ready" }))
      : send(input, init);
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
  // A task sent from inside a frame runs once the page has done that frame.
  const painted = () =>
    new Promise<number>((done) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => done(performance.now());
      channel.port2.postMessage(0);
    });
  const until = async (what: string, check: () => boolean, ended = painted) => {
    const end = performance.now() + 30_000;
    do {
      await frame();
      if (check()) return ended();
    } while (performance.now() < end);
    throw new Error(`timed out waiting for ${what}`);
  };

  // The browser says when a picture was put on the screen (Element Timing), for
  // an element marked before that. Not waited for: a CSS background or an SVG
  // <image> inside an app (no app has one), and a picture that is out of view
  // when the app is shown, or is added later.
  const PICTURES = "img, video[poster], [data-wallpaper]";
  // Every file must be found again; the browser keeps only 250 by default.
  performance.setResourceTimingBufferSize(3000);
  const paints: {
    element: Element | null;
    url: string;
    renderTime: number;
    /** Empty for a picture below the screen, which Chrome reports too. */
    intersectionRect: DOMRectReadOnly;
  }[] = [];
  new PerformanceObserver((list) => {
    paints.push(...(list.getEntries() as unknown as typeof paints));
  }).observe({ type: "element", buffered: true });
  new MutationObserver(() => {
    for (const el of all(`:is(${PICTURES}):not([elementtiming])`)) {
      el.setAttribute("elementtiming", "bench");
    }
  }).observe(document, { childList: true, subtree: true });

  // When this frame is on the screen: painting can take 100 ms after the work.
  const onScreen = async () => {
    const dot = document.body.appendChild(document.createElement("div"));
    dot.textContent = ".";
    dot.style.cssText = "position:fixed;top:0;left:0;z-index:2147483647";
    dot.setAttribute("elementtiming", "dot");
    const paint = () => paints.find((p) => p.element === dot);
    await until("the frame on the screen", () => !!paint());
    // Read first: an entry forgets an element that has left the page.
    const { renderTime } = paint()!;
    dot.remove();
    return renderTime;
  };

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
  /** The address it has now, which a page may change. */
  const address = (el: Element) => {
    if (el instanceof HTMLImageElement) return el.currentSrc;
    if (el instanceof HTMLVideoElement) return el.poster;
    return (
      /url\("(.+?)"\)/.exec(getComputedStyle(el).backgroundImage)?.[1] ?? ""
    );
  };
  /** True when its file is here, false with nothing to draw, null until then. */
  const file = (el: Element) => {
    if (el instanceof HTMLImageElement) {
      return el.complete ? el.naturalWidth > 0 : null;
    }
    const url = address(el);
    if (!url) return false;
    if (url.startsWith("data:")) return true;
    const [entry] = performance.getEntriesByName(
      url,
    ) as PerformanceResourceTiming[];
    if (!entry) return null;
    if (entry.responseStatus >= 400) return false;
    // Loaded once is not here: it may be on its way again, to be confirmed by
    // the server. A picture of the same address says which, and as the address
    // has been asked for, this one joins that request or sends none.
    const probe = new Image();
    probe.src = url;
    return probe.complete ? probe.naturalWidth > 0 : null;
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
  /** There in the window's first frame: a fading one gets no paint for them. */
  const there = (id: string) => {
    const pictures = all(`:is(${windowOf(id)}) :is(${PICTURES})`);
    const here = new Set<Element>(pictures.filter((el) => file(el) === true));
    return (el: Element) => here.has(el);
  };
  /**
   * `end`, or later: when the last picture of `box` in view was put on the
   * screen. One that is there and not drawn is an error: it would flatter.
   */
  const pictured = async (
    box: Element,
    end: number,
    skip: (el: Element) => boolean,
  ) => {
    const limit = performance.now() + 30_000;
    // By address: a swapped picture gets its own second.
    const since = new Map<string, number>();
    do {
      let last = end;
      let waiting = false;
      const pictures = [...box.querySelectorAll(PICTURES)].filter(
        (el) => !skip(el),
      );
      for (const el of await inView(pictures)) {
        const url = address(el);
        // The paint of the picture it has now: it may have been swapped.
        const paint = paints.find(
          (p) =>
            p.element === el &&
            // Chrome cuts a data: address short.
            (p.url === url ||
              (p.url.startsWith("data:") && url.startsWith(p.url))),
        );
        const here = paint ? false : file(el);
        if (paint) last = Math.max(last, paint.renderTime);
        // A picture that is here and has no size shows nothing.
        const { width, height } = el.getBoundingClientRect();
        if (here === false || (here && width * height === 0)) continue;
        if (here) {
          since.set(url, since.get(url) ?? performance.now());
          if (performance.now() - since.get(url)! > 1000) {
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

  /** `from`, or later: when the dock, which slides in, stood still. */
  const still = async (from: number) => {
    const limit = from + 30_000;
    const place = () => {
      const box = document
        .querySelector("[data-dock]")!
        .getBoundingClientRect();
      return `${box.x} ${box.y}`;
    };
    let at = place();
    let since = from;
    // Six frames in one place: an animation may hold its first one for a while.
    for (let frames = 0; frames < 6; frames++) {
      await frame();
      const now = await painted();
      if (now > limit) throw new Error("the dock never stands still");
      if (place() !== at) [at, since, frames] = [place(), now, 0];
    }
    return since;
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
      .then((ms) =>
        Promise.all([
          // A window's pictures belong to its app, not to the desktop.
          pictured(document.body, ms, (el) => !!el.closest("[data-window-id]")),
          still(ms),
        ]),
      )
      .then((ends) => Math.max(...ends))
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
          .then((ms) => pictured(document.body, ms, there(watch)))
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
      // Looked at once the page has done the first frame, not after Chrome.
      let skip!: (el: Element) => boolean;
      let fade: Promise<number> | 0 = 0;
      const first = async () => {
        const drawn = onScreen();
        await painted();
        skip = there(id);
        const faded = () => shown(id) && clear(id);
        if (!faded()) fade = until(`${id} to fade in`, faded);
        return drawn;
      };
      const filled = shown(id)
        ? await first()
        : await until(id, () => shown(id), first);
      // An app that crashed while the frame was drawn was never shown.
      shown(id);
      const [drawn, faded] = await Promise.all([
        pictured(document.querySelector(windowOf(id))!, filled, skip),
        fade,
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
      // The next click is timed from a desktop that Chrome has painted.
      await until(
        `${id} to close`,
        () => all(windowOf(id)).length === 0,
        onScreen,
      );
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
      .filter(
        ({ renderTime, intersectionRect: { width, height } }) =>
          renderTime <= until && width * height > 0,
      )
      .map((paint) => paint.url),
  );
  const files = performance.getEntriesByType(
    "resource",
  ) as PerformanceResourceTiming[];
  // The Resource Timing specification defines `transferSize` as the body as sent
  // plus 300 for the headers, 0 from the cache, and 300 alone when the server
  // only confirmed a copy (304).
  const crossed = (file: PerformanceResourceTiming) =>
    Math.max(0, file.transferSize - 300);
  const sum = (list: PerformanceResourceTiming[]) =>
    list.reduce((bytes, file) => bytes + crossed(file), 0);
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
        bytes: crossed(file),
      })),
    html: crossed(page),
    /** The scripts the HTML names. */
    scripts: sum(early.filter((file) => named.has(file.name))),
    beforeReady: crossed(page) + sum(early),
    total: crossed(page) + sum(files),
  };
}
