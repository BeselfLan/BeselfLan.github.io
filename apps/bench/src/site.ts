// The site API: drives any address of the site through a real browser and times
// it inside the page. Each call is a visit in a new context and gives one
// sample. Medians belong to whoever calls.
import { setTimeout as sleep } from "node:timers/promises";
import {
  chromium,
  type BrowserContext,
  type Page,
  type Response,
} from "@playwright/test";
import { WAKE_PATH } from "../../../packages/content/src/gpt2.ts";
import { answerWake, install, transferred, type Control } from "./page.ts";
import {
  bytesPerSecond,
  minimumMs,
  PROFILES,
  type ProfileName,
} from "./profiles.ts";
import { ELSEWHERE, readRegistry, ROOT } from "./registry.ts";

export interface Load {
  firstPaintMs: number;
  /** The wallpaper and the dock, at rest, are on the screen with their pictures. */
  readyMs: number;
  blockedMs: number;
  /**
   * With this line, and asking for these files in this order, the screen could
   * not have been there sooner. Not that no other site could be faster: asking
   * for a file earlier lowers it, and that is a real way to improve.
   */
  minimumMs: number;
  bytes: {
    html: number;
    scripts: number;
    beforeReady: number;
    total: number;
  };
}
export interface Open {
  /**
   * From the start of the navigation until the app and every picture in view are
   * on the screen. A link boots fast, not skipped, so the boot is in it.
   */
  ms: number;
  /**
   * As a load's. The app's own script is not counted, since nothing in the page
   * says which file it is, so this is low by that script's bytes.
   */
  minimumMs: number;
}
export interface Opening {
  /** The app and every picture in view are on the screen, the window fading in. */
  drawnMs: number;
  /** Also the fade is over, so the visitor sees the app clearly. */
  seenMs: number;
}
// Against a film of the screen, a figure can be about 35 ms early or late.
export interface Opened {
  first: Opening;
  again: Opening;
}

export interface Site {
  readonly url: string;
  firstLoad(): Promise<Load>;
  /** null: this version has no such app, or no link to it. */
  link(appId: string): Promise<Open | null>;
  openApp(appId: string): Promise<Opened | null>;
  /**
   * Several in one visit, each on an empty desktop. An app this version does
   * not have is left out; `readRegistry(root)` gives the checkout's own list.
   */
  openApps(ids: string[]): Promise<Map<string, Opened>>;
  close(): Promise<void>;
}

interface Visit {
  page: Page;
  response: Response;
  /** Resolves once no request has started or ended for 2 s. */
  quiet(): Promise<void>;
}

export async function openSite(
  url: string,
  options: { profile?: ProfileName; root?: string } = {},
): Promise<Site> {
  const { profile = "desktop", root = ROOT } = options;
  const visitor = PROFILES[profile];
  const base = new URL(url);
  const local = ["localhost", "127.0.0.1"].includes(base.hostname);
  const registry = await readRegistry(root);
  const browser = await chromium.launch();
  let queue: Promise<unknown> = Promise.resolve();
  let visited = false;
  /** What stops the run: a method that is not GET or HEAD, a dropped file. */
  let written = "";

  const watch = (context: BrowserContext) => {
    let open = 0;
    let last = Date.now();
    const moved = (step: number) => {
      open += step;
      last = Date.now();
    };
    context.on("request", (request) => {
      moved(1);
      const method = request.method();
      if (method !== "GET" && method !== "HEAD") {
        written ||= `the page sent ${method} ${request.url()}`;
      }
    });
    context.on("requestfinished", () => moved(-1));
    context.on("requestfailed", (request) => {
      // A dropped picture must not end in a figure.
      const why = request.failure()?.errorText;
      if (why === "net::ERR_NETWORK_CHANGED")
        written ||= `${why}; run it again`;
      moved(-1);
    });
    return async () => {
      const end = Date.now() + 30_000;
      while (open > 0 || Date.now() - last < 2000) {
        if (Date.now() > end) throw new Error("the page never stops loading");
        await sleep(100);
      }
    };
  };

  const oneVisit = async <T>(
    query: string,
    app: string | null,
    run: (visit: Visit) => Promise<T>,
  ): Promise<T> => {
    if (written) throw new Error(written);
    // A second between the visits of a live site.
    if (!local && visited) await sleep(1000);
    visited = true;
    const context = await browser.newContext({
      viewport: visitor.viewport,
      isMobile: visitor.mobile,
      hasTouch: visitor.mobile,
      // Only the local server has a certificate of its own.
      ignoreHTTPSErrors: local,
    });
    try {
      const quiet = watch(context);
      const page = await context.newPage();
      // Emulation belongs to one page, and must be there before it loads.
      const cdp = await context.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: visitor.rttMs,
        downloadThroughput: bytesPerSecond(profile),
        uploadThroughput: bytesPerSecond(profile),
      });
      await cdp.send("Emulation.setCPUThrottlingRate", {
        rate: visitor.cpuSlowdown,
      });
      await page.addInitScript(answerWake, WAKE_PATH);
      await page.addInitScript(install, app);
      const response = await page.goto(new URL(`?${query}`, base).href, {
        waitUntil: "commit",
      });
      if (!response?.ok()) {
        throw new Error(`${base.href} answered ${response?.status()}`);
      }
      // A wait that timed out after a dropped file says that, not that it did.
      const result = await run({ page, response, quiet }).catch((error) => {
        throw written ? new Error(written) : error;
      });
      if (written) throw new Error(written);
      return result;
    } finally {
      await context.close();
    }
  };
  /** One visit at a time, also under Promise.all. */
  const visit: typeof oneVisit = (...args) => {
    const next = queue.then(() => oneVisit(...args));
    queue = next.catch(() => {});
    return next;
  };

  const desktop = (page: Page) => page.evaluate(() => window.__bench.desktop);
  const bytesAt = async ({ page, response }: Visit, until: number) =>
    page.evaluate(transferred, { html: await response.text(), until });

  /** A desktop on which the app that holds the button is already open. */
  const way = (id: string): { query: string; button: Control | null } => ({
    query: `boot=skip&${ELSEWHERE[id].query}`,
    button: { selector: "button", text: ELSEWHERE[id].button },
  });

  const twice = async (page: Page, id: string, control: Control) => {
    const open = (at: Control) =>
      page.evaluate(([app, c]) => window.__bench.open(app, c), [
        id,
        at,
      ] as const);
    const close = () => page.evaluate((app) => window.__bench.close(app), id);
    const first = await open(control);
    await close();
    // Again: a tile's grid has closed, so it is reached again.
    const next = await page.evaluate((app) => window.__bench.reach(app), id);
    const again = await open(next ?? control);
    await close();
    return { first, again };
  };

  const site: Site = {
    url: base.href,

    firstLoad: () =>
      visit("boot=skip", null, async (current) => {
        const times = await desktop(current.page);
        await current.quiet();
        const bytes = await bytesAt(current, times.readyMs);
        const { files, html, scripts, beforeReady, total } = bytes;
        return {
          ...times,
          minimumMs: minimumMs(profile, files, times.readyMs),
          bytes: { html, scripts, beforeReady, total },
        };
      }),

    async link(appId) {
      if (registry.find((app) => app.id === appId)?.hasLink === false) {
        return null;
      }
      const query = new URLSearchParams({ app: appId }).toString();
      return visit(query, appId, async (current) => {
        await desktop(current.page);
        await current.quiet();
        const there = await current.page.evaluate(
          (id) => window.__bench.isOpen(id),
          appId,
        );
        if (!there) return null;
        const ms = await current.page.evaluate(() => window.__bench.linked!);
        const { files } = await bytesAt(current, ms);
        return { ms, minimumMs: minimumMs(profile, files, ms) };
      });
    },

    async openApp(appId) {
      return (await site.openApps([appId])).get(appId) ?? null;
    },

    async openApps(ids) {
      const results = new Map<string, Opened>();
      // One visit for the apps of the desktop. An app opened from inside
      // another one takes a visit of its own.
      const plain = ids.filter((id) => !(id in ELSEWHERE));
      const visits = ids
        .filter((id) => id in ELSEWHERE)
        .map((id) => ({ ...way(id), ids: [id] }));
      if (plain.length > 0) {
        visits.unshift({ query: "boot=skip", button: null, ids: plain });
      }
      for (const { query, button, ids: here } of visits) {
        await visit(query, null, async ({ page, quiet }) => {
          await desktop(page);
          await quiet();
          for (const id of here) {
            const control = await page.evaluate(
              ([app, c]) =>
                c
                  ? window.__bench.has(c)
                    ? c
                    : null
                  : window.__bench.reach(app!),
              [id, button] as const,
            );
            if (control) results.set(id, await twice(page, id, control));
          }
        });
      }
      return results;
    },

    async close() {
      await queue;
      await browser.close();
    },
  };
  return site;
}
