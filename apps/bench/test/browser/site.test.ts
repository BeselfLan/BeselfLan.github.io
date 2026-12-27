// The site API against small pages served on a free port. It needs Chromium and
// openssl: npm run test:browser -w bench
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startExportServer } from "../../../web/tests/e2e/exportServer.ts";
import { openSite, type Opening, type Site } from "../../src/site.ts";

/** A phone's line: bytes a second. */
const LINE = 1638 * 128;

let folder: string;
let server: Server;
let origin: string;
let desktop: Site;
let phone: Site;
/** The visit each request belongs to, by the address of its page. */
const requests: string[] = [];

/** Bytes that no compression would shrink. */
const filler = (bytes: number) =>
  randomBytes(Math.ceil((bytes * 3) / 4)).toString("base64");

/** A valid picture of about `bytes`, so that it takes a while to arrive. */
const picture = (bytes: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><!--${filler(bytes).replaceAll("+", "a")}--></svg>`;

/** A desktop that is there as soon as its HTML is, with `parts` in it. */
const page = (parts: string) =>
  `<!doctype html><meta charset="utf-8"><body>${parts}</body>`;
const DESKTOP = "<div data-wallpaper></div><nav data-dock></nav>";
/** A script that asks for another one, and runs `then` when it has it. */
const ask = (src: string, then = "") =>
  `{ const s = document.createElement("script"); s.src = "${src}"; s.onload = () => { ${then} }; document.head.append(s); }`;
/** The window of About, which the checkout's registry can link to. */
const OPEN_ABOUT = `document.body.insertAdjacentHTML("beforeend", '<div data-window-id="about"><div data-window-content>about</div></div>');`;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "bench-fixture-"));
  await cp(join(import.meta.dirname, "fixture"), folder, { recursive: true });
  const files: Record<string, string> = {
    "big.js": `//${filler(100_000)}\n`,
    "photo.svg": picture(200_000),
    "icon.svg": picture(500),
    // The script's name is read long before the HTML ends, and a second
    // script arrives long after the desktop is there.
    "long.html": page(
      `<script src="/big.js"></script><!--${filler(200_000).replaceAll("-", "")}-->${DESKTOP}<script async src="/late.js"></script>`,
    ),
    "late.js": `//${filler(300_000)}\n`,
    "wallpaper.html": page(
      `<div data-wallpaper style="height:99px;background-image:url('photo.svg')"></div><nav data-dock></nav>`,
    ),
    "icons.html": page(
      `<div data-wallpaper></div><nav data-dock><img src="photo.svg"></nav>`,
    ),
    "bare.html": page("<nav data-dock></nav>"),
    // 200 ms of work before the desktop.
    "blocked.html": page(
      `${DESKTOP}<script>const end = performance.now() + 200; while (performance.now() < end);</script>`,
    ),
    // A link whose HTML itself asks for the app's file, and one whose script does.
    "inline.html": page(`${DESKTOP}<script>${ask("/app.js")}</script>`),
    "chain.html": page(`${DESKTOP}<script async src="/asks.js"></script>`),
    "asks.js": ask("/app.js"),
    "app.js": `${OPEN_ABOUT}\n//${filler(40_000)}`,
    // The app comes after a big file that the HTML does not name.
    "background.html": page(
      `${DESKTOP}<script async src="/first.js"></script>`,
    ),
    "first.js": ask("/big.js", ask("/app.js")),
  };
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(folder, name), text);
  }
  ({ server, origin } = await startExportServer(folder));
  server.on("request", (request) => {
    const from = request.headers.referer ?? request.url ?? "";
    requests.push(new URL(from, "http://fixture.invalid").search);
  });
  desktop = await openSite(origin);
  phone = await openSite(origin, { profile: "phone" });
});

afterAll(async () => {
  await desktop?.close();
  await phone?.close();
  server?.closeAllConnections();
  server?.close();
  if (folder) await rm(folder, { recursive: true, force: true });
});

const within = (ms: number, from: number, to: number) => {
  expect(ms).toBeGreaterThanOrEqual(from);
  expect(ms).toBeLessThanOrEqual(to);
};
const behindSkeleton = ({ drawnMs, seenMs }: Opening) => {
  within(drawnMs, 200, 240);
  expect(seenMs).toBe(drawnMs);
};

/** One visit of one of the small pages, on the phone. */
async function on<T>(name: string, visit: (site: Site) => Promise<T>) {
  const site = await openSite(`${origin}/${name}`, { profile: "phone" });
  try {
    return await visit(site);
  } finally {
    await site.close();
  }
}
const load = (name: string) => on(name, (site) => site.firstLoad());
const about = async (name: string) =>
  (await on(name, (site) => site.link("about")))!;

describe("opening an app", () => {
  it("does not count the skeleton as the app", async () => {
    const opened = await desktop.openApps(["slow", "tile", "missing"]);
    expect([...opened.keys()]).toEqual(["slow", "tile"]);
    for (const { first, again } of opened.values()) {
      behindSkeleton(first);
      behindSkeleton(again);
    }
  });

  it("opens an app from inside another one", async () => {
    const opened = await desktop.openApp("video-player");
    behindSkeleton(opened!.first);
    behindSkeleton(opened!.again);
  });

  it("gives the window's fade in a figure of its own", async () => {
    const { first, again } = (await desktop.openApp("faded"))!;
    for (const { drawnMs, seenMs } of [first, again]) {
      expect(drawnMs).toBeLessThan(100);
      within(seenMs, 300, 380);
    }
  });

  it("waits for the app's pictures", async () => {
    const { first } = (await phone.openApp("photo"))!;
    expect(first.drawnMs).toBeGreaterThan(150 + (200_000 / LINE) * 1000);
  });

  it("waits for the poster of a video", async () => {
    const { first } = (await phone.openApp("poster"))!;
    expect(first.drawnMs).toBeGreaterThan(150 + (200_000 / LINE) * 1000);
  });

  it("does not wait for a picture that is broken or out of view", async () => {
    const { first } = (await desktop.openApp("album"))!;
    expect(first.drawnMs).toBeLessThan(500);
  });

  it("names a picture in view that is never drawn", async () => {
    await expect(desktop.openApp("ghost")).rejects.toThrow("never drawn");
  });

  it("ends after the frame is painted", async () => {
    const { first } = (await desktop.openApp("heavy"))!;
    expect(first.drawnMs).toBeGreaterThanOrEqual(150);
  });

  it("slows the processor on the phone profile", async () => {
    const fast = (await desktop.openApp("busy"))!.first.drawnMs;
    const slow = (await phone.openApp("busy"))!.first.drawnMs;
    expect(slow).toBeGreaterThan(2.5 * fast);
  });

  it("never takes the crash screen for the app", async () => {
    await expect(desktop.openApp("crash")).rejects.toThrow("crash screen");
    await expect(desktop.link("crash")).rejects.toThrow("crash screen");
  });
});

describe("a link", () => {
  it("is null when the page does not have it", async () => {
    expect(await desktop.link("missing")).toBeNull();
  });

  it("is not there before the boot screen is gone", async () => {
    expect((await desktop.link("booting"))!.ms).toBeGreaterThanOrEqual(300);
  });

  it.each(["inline.html", "chain.html"])(
    "is never under its minimum, whoever asks for its file: %s",
    async (name) => {
      const { ms, minimumMs } = await about(name);
      // At least a round trip and the HTML.
      expect(minimumMs).toBeGreaterThan(150);
      expect(ms).toBeGreaterThanOrEqual(minimumMs);
    },
  );

  it("does not count a file the screen does not need", async () => {
    // The 100 KB file arrives before the app, and alone takes 480 ms.
    const { ms, minimumMs } = await about("background.html");
    expect(ms).toBeGreaterThan(150 + (100_000 / LINE) * 1000);
    expect(minimumMs).toBeLessThan(150 + (100_000 / LINE) * 1000);
  });

  it("counts the round trips in its minimum", async () => {
    // The same HTML and scripts as a first load of the page.
    const { minimumMs } = await phone.firstLoad();
    const link = (await phone.link("slow"))!;
    expect(link.minimumMs).toBeCloseTo(minimumMs);
    expect(link.ms).toBeGreaterThanOrEqual(link.minimumMs);
  });
});

describe("a first load", () => {
  it("is never under its minimum, and close to it", async () => {
    const { bytes, minimumMs, readyMs, firstPaintMs } = await phone.firstLoad();
    expect(bytes.scripts).toBeGreaterThan(100_000);
    // One or two round trips, as the browser asks, and everything once.
    const all = ((bytes.html + bytes.scripts) / LINE) * 1000;
    within(minimumMs, 150 + all, 300 + all);
    within(readyMs, minimumMs, minimumMs * 1.3);
    // A page that draws all at once can report its first paint a little later.
    expect(firstPaintMs).toBeLessThanOrEqual(readyMs + 20);
  });

  it("does not add up what overlaps or count what came later", async () => {
    const { bytes, minimumMs, readyMs } = await load("long.html");
    // Not the script that ends after the desktop.
    within(bytes.scripts, 100_000, 101_000);
    expect(readyMs).toBeGreaterThanOrEqual(minimumMs);
    // Two round trips and then all the bytes would be more than it took.
    expect(300 + ((bytes.html + bytes.scripts) / LINE) * 1000).toBeGreaterThan(
      readyMs,
    );
  });

  it.each(["wallpaper.html", "icons.html"])(
    "waits for the pictures of the desktop: %s",
    async (name) => {
      const { readyMs } = await load(name);
      expect(readyMs).toBeGreaterThan(150 + (200_000 / LINE) * 1000);
    },
  );

  it("counts the time the page was blocked", async () => {
    expect((await load("blocked.html")).blockedMs).toBeGreaterThanOrEqual(150);
  });

  it("fails on a desktop with no wallpaper to wait for", async () => {
    await expect(load("bare.html")).rejects.toThrow("data-wallpaper");
  });
});

describe("a visit", () => {
  it("refuses a certificate of its own on a live address", async () => {
    const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];
    execFileSync(
      "openssl",
      [
        ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1"],
        ...["-subj", "/CN=fixture", "-keyout", key, "-out", cert],
      ],
      { stdio: "ignore" },
    );
    const options = { key: await readFile(key), cert: await readFile(cert) };
    // Loopback both, but only 127.0.0.1 is taken for a local server.
    const visit = async (host: string) => {
      const secure = https.createServer(options, (_request, response) => {
        response.writeHead(200, { "Content-Type": "text/html" });
        response.end(page(DESKTOP));
      });
      await new Promise<void>((done) => secure.listen(0, host, done));
      const { port } = secure.address() as AddressInfo;
      const site = await openSite(`https://${host}:${port}`);
      try {
        return await site.firstLoad();
      } finally {
        await site.close();
        secure.closeAllConnections();
        secure.close();
      }
    };
    await expect(visit("127.0.0.1")).resolves.toBeDefined();
    await expect(visit("127.0.0.2")).rejects.toThrow("ERR_CERT");
  });

  it("is made one at a time", async () => {
    requests.length = 0;
    await Promise.all([desktop.firstLoad(), desktop.link("slow")]);
    const turns = requests.filter((at, i) => at !== requests[i - 1]);
    expect(turns).toEqual(["?boot=skip", "?app=slow"]);
  });

  // Last: it stops the Site for good.
  it("stops on a request that writes, and names it", async () => {
    const stopped = `the page sent POST ${origin}/`;
    await expect(desktop.link("post")).rejects.toThrow(stopped);
    await expect(desktop.firstLoad()).rejects.toThrow(stopped);
  });
});
