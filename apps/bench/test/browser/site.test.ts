// The site API against small pages served on a free port. It needs Chromium and
// openssl: npm run test:browser -w bench
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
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

/** A window, without a fade, that the page has soon done and Chrome has not. */
const slowToPaint = (after: number, more = "") =>
  page(
    `<div data-wallpaper></div><nav data-dock><button data-dock-app="paint">p</button></nav>
<script>
document.querySelector("button").onclick = () => {
  const frame = document.createElement("div");
  frame.dataset.windowId = "paint";
  const rect = '<rect width="900" height="600" filter="url(#noise)"/>';
  const picture = '${more}<svg width="900" height="600"><filter id="noise"><feTurbulence baseFrequency=".05" numOctaves="8"/></filter>' + rect.repeat(10) + "</svg>";
  frame.innerHTML = '<button aria-label="Close">x</button><div data-window-content></div>';
  frame.firstChild.onclick = () => frame.remove();
  document.body.append(frame);
  const show = () => { frame.lastChild.innerHTML = picture; };
  ${after} ? setTimeout(show, ${after}) : show();
};
</script>`,
  );

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "bench-fixture-"));
  await cp(join(import.meta.dirname, "fixture"), folder, { recursive: true });
  const files: Record<string, string> = {
    "big.js": `//${filler(100_000)}\n`,
    "photo.svg": picture(200_000),
    "icon.svg": picture(500),
    "half.svg": picture(100_000),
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
    // The dock slides in, and is held where it starts for the first 100 ms.
    "slides.html": page(
      `<style>@keyframes in { from { transform: translateX(-200px) } }</style><div data-wallpaper></div><nav data-dock style="animation: in 500ms 50ms backwards">dock</nav>`,
    ),
    // A link whose app is there at once, and its picture later.
    "pictured.html": page(
      `${DESKTOP}<script>${OPEN_ABOUT.replace(">about<", '><img src="photo.svg"><')}</script>`,
    ),
    // At once, and after a skeleton's time: the two ways an open is timed.
    "paint.html": slowToPaint(0),
    "later.html": slowToPaint(200),
    // Its picture comes while Chrome paints the first frame, and is never seen.
    "during.html": slowToPaint(0, '<img src="icon.svg" style="opacity:0">'),
    // The frame with the desktop takes 150 ms of the page's own work.
    "heavy.html": page(
      `${DESKTOP}<script>new ResizeObserver(() => { const end = performance.now() + 150; while (performance.now() < end); }).observe(document.querySelector("nav"));</script>`,
    ),
    // A window that fades in, its picture put into the first frame late.
    "added.html": page(
      `<div data-wallpaper></div><nav data-dock><button data-dock-app="added">a</button></nav>
<script>
const early = new Image();
early.src = "icon.svg";
document.querySelector("button").onclick = () => {
  const frame = document.createElement("div");
  frame.dataset.windowId = "added";
  frame.innerHTML = '<button aria-label="Close">x</button><div data-window-content>added</div>';
  frame.firstChild.onclick = () => frame.remove();
  frame.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: "forwards" });
  document.body.append(frame);
  // After the frame's callbacks, and before it is painted.
  new ResizeObserver((entries, observer) => {
    observer.disconnect();
    frame.lastChild.innerHTML = '<img src="icon.svg">';
  }).observe(frame.lastChild);
};
</script>`,
    ),
    // A window that fades in under a boot screen, its picture loaded before.
    "covered.html": page(`${DESKTOP}<div data-boot-stage></div>
<script>
const early = new Image();
early.src = "icon.svg";
early.onload = () => {
  ${OPEN_ABOUT.replace(">about<", '><img src="icon.svg"><')}
  // Kept at the end, as the site keeps it: Chrome then reports no paint.
  document.querySelector("[data-window-id]").animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: "forwards" });
  setTimeout(() => document.querySelector("[data-boot-stage]").remove(), 600);
};
</script>`),
    // Below the screen, and there before the desktop is.
    "below.html": page(
      `<img src="/photo.svg" style="position:absolute;top:3000px"><script src="/late.js"></script>${DESKTOP}`,
    ),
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

  it.each([
    // Not there in the first frame of the fading window, so it is waited for.
    ["late", 150],
    // The picture in the other one's place, 300 ms after the content.
    ["swap", 300 + 150],
  ])("waits for a picture that comes after the window: %s", async (app, ms) => {
    const { first } = (await phone.openApp(app))!;
    expect(first.drawnMs).toBeGreaterThan(ms + (200_000 / LINE) * 1000);
  });

  it("names a picture in view that is never drawn", async () => {
    await expect(desktop.openApp("ghost")).rejects.toThrow("never drawn");
  });

  it("ends after the frame is painted", async () => {
    const { first } = (await desktop.openApp("heavy"))!;
    expect(first.drawnMs).toBeGreaterThanOrEqual(150);
  });

  it.each([
    ["paint", 50],
    ["later", 250],
  ])(
    "ends when the frame is on the screen, not when the page is done: %s",
    async (name, ms) => {
      const site = await openSite(`${origin}/${name}.html`);
      try {
        const { first } = (await site.openApp("paint"))!;
        expect(first.drawnMs).toBeGreaterThan(ms);
        expect(first.seenMs).toBe(first.drawnMs);
      } finally {
        await site.close();
      }
    },
  );

  it("waits for a picture that comes while its frame is painted", async () => {
    const site = await openSite(`${origin}/during.html`);
    try {
      await expect(site.openApp("paint")).rejects.toThrow("never drawn");
    } finally {
      await site.close();
    }
  });

  it("takes a picture added before the first frame is painted", async () => {
    const site = await openSite(`${origin}/added.html`);
    try {
      expect(await site.openApp("added")).not.toBeNull();
    } finally {
      await site.close();
    }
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

  it("is drawn with its pictures that are there already", async () => {
    // Without a paint to wait for: the boot screen is all that takes time.
    expect((await about("covered.html")).ms).toBeGreaterThanOrEqual(600);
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

  it("waits for a picture of the app's window", async () => {
    const { ms } = await about("pictured.html");
    expect(ms).toBeGreaterThan(150 + (200_000 / LINE) * 1000);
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
      const { readyMs, minimumMs } = await load(name);
      // The picture is in the minimum as well.
      expect(minimumMs).toBeGreaterThan(150 + (200_000 / LINE) * 1000);
      expect(readyMs).toBeGreaterThanOrEqual(minimumMs);
    },
  );

  it("leaves a picture below the screen out of the minimum", async () => {
    const { minimumMs } = await load("below.html");
    // The script and two round trips, without the 200 KB picture.
    expect(minimumMs).toBeLessThan(300 + (330_000 / LINE) * 1000);
  });

  it("waits until the dock stands still", async () => {
    const { readyMs } = await load("slides.html");
    within(readyMs, 150 + 550, 150 + 700);
  });

  it("ends after the frame's work is done", async () => {
    expect((await load("heavy.html")).readyMs).toBeGreaterThanOrEqual(300);
  });

  it("counts the time the page was blocked", async () => {
    expect((await load("blocked.html")).blockedMs).toBeGreaterThanOrEqual(150);
  });

  it("fails on a desktop with no wallpaper to wait for", async () => {
    await expect(load("bare.html")).rejects.toThrow("data-wallpaper");
  });
});

// The server here says how long a copy may be kept, which the other does not.
describe("a copy the browser already has", () => {
  const SIZE = 60_000;
  const LOAD = (SIZE / LINE) * 1000;
  let cached: Server;
  let at: string;

  beforeAll(async () => {
    const poster = picture(SIZE);
    // Fetched first, and only then drawn, as the wallpaper.
    const ahead = page(
      `<script>fetch("p.svg").then((r) => r.blob()).then(() => document.body.insertAdjacentHTML("beforeend", '<div data-wallpaper style="height:99px;background-image:url(p.svg)"></div><nav data-dock></nav>'));</script>`,
    );
    // A poster fetched before the click, in a window that fades in.
    const warm =
      page(`<div data-wallpaper></div><nav data-dock><button data-dock-app="warm">w</button></nav>
<script>
fetch("p.svg");
document.querySelector("button").onclick = () => {
  const frame = document.createElement("div");
  frame.dataset.windowId = "warm";
  frame.innerHTML = '<button aria-label="Close">x</button><div data-window-content><video poster="p.svg"></video></div>';
  frame.firstChild.onclick = () => frame.remove();
  frame.animate([{ opacity: 0 }, { opacity: 1 }], 300);
  document.body.append(frame);
};
</script>`);
    cached = createServer((request, response) => {
      const path = request.url!.split("?")[0];
      if (!path.endsWith("p.svg")) {
        response.setHeader("Content-Type", "text/html");
        return response.end(path === "/warm" ? warm : ahead);
      }
      const keep = path.startsWith("/keep/") ? "max-age=600" : "no-cache";
      response.writeHead(request.headers["if-none-match"] ? 304 : 200, {
        "Content-Type": "image/svg+xml",
        "Cache-Control": keep,
        ETag: '"1"',
      });
      // Node sends no body with a 304.
      response.end(poster);
    });
    await new Promise<void>((done) => cached.listen(0, "127.0.0.1", done));
    at = `http://127.0.0.1:${(cached.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    cached?.closeAllConnections();
    cached?.close();
  });

  const visit = async <T>(path: string, run: (site: Site) => Promise<T>) => {
    const site = await openSite(`${at}/${path}`, { profile: "phone" });
    try {
      return await run(site);
    } finally {
      await site.close();
    }
  };
  const loadAhead = (path: string) => visit(path, (site) => site.firstLoad());

  it("counts its bytes once, and the round trip that confirms it", async () => {
    const { minimumMs, readyMs, bytes } = await loadAhead("ahead");
    // The picture's bytes once, and nothing for headers.
    within(bytes.total - bytes.html, SIZE, SIZE + 200);
    within(minimumMs, 450 + LOAD, 550 + LOAD);
    expect(readyMs).toBeGreaterThanOrEqual(minimumMs);
  });

  it("costs nothing when it comes from the cache alone", async () => {
    const { minimumMs, readyMs } = await loadAhead("keep/ahead");
    within(minimumMs, 300 + LOAD, 400 + LOAD);
    expect(readyMs).toBeGreaterThanOrEqual(minimumMs);
  });

  it("is waited for until the server has confirmed it", async () => {
    const { first } = (await visit("warm", (site) => site.openApp("warm")))!;
    expect(first.drawnMs).toBeGreaterThanOrEqual(150);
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

  it("answers GPT-2's wake itself, and no server sees it", async () => {
    const sent: string[] = [];
    const seen = ({ method, url }: { method?: string; url?: string }) =>
      sent.push(`${method} ${url}`);
    server.on("request", seen);
    try {
      // The window opens only on the answer that it is ready.
      expect(await desktop.link("wake")).not.toBeNull();
    } finally {
      server.off("request", seen);
    }
    expect(sent).toContain("GET /?app=wake");
    expect(sent.filter((line) => !line.startsWith("GET "))).toEqual([]);
  });

  it("stops on a chat message", async () => {
    const site = await openSite(origin);
    try {
      await expect(site.link("chat")).rejects.toThrow(
        `the page sent POST ${origin}/api/gpt2/chat`,
      );
    } finally {
      await site.close();
    }
  });

  // Last: it stops the Site for good.
  it("stops on a request that writes, and names it", async () => {
    const stopped = `the page sent POST ${origin}/`;
    await expect(desktop.link("post")).rejects.toThrow(stopped);
    await expect(desktop.firstLoad()).rejects.toThrow(stopped);
  });
});
