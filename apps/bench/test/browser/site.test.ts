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

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "bench-fixture-"));
  await cp(join(import.meta.dirname, "fixture"), folder, { recursive: true });
  const files: Record<string, string> = {
    "big.js": `//${filler(100_000)}\n`,
    "photo.svg": picture(200_000),
    // The script's name is read long before the HTML ends, and a second
    // script arrives long after the desktop is there.
    "long.html": page(
      `<script src="/big.js"></script><!--${filler(200_000).replaceAll("-", "")}-->${DESKTOP}<script async src="/late.js"></script>`,
    ),
    "late.js": `//${filler(300_000)}\n`,
    "wallpaper.html": page(
      `<div data-wallpaper style="background-image:url('photo.svg')"></div><nav data-dock></nav>`,
    ),
    "icons.html": page(
      `<div data-wallpaper></div><nav data-dock><img src="photo.svg"></nav>`,
    ),
    "bare.html": page("<nav data-dock></nav>"),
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

/** The first load of one of the small pages, on the phone. */
async function load(name: string) {
  const site = await openSite(`${origin}/${name}`, { profile: "phone" });
  try {
    return await site.firstLoad();
  } finally {
    await site.close();
  }
}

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

  it("does not wait for a picture that will not come", async () => {
    const { first } = (await desktop.openApp("album"))!;
    expect(first.drawnMs).toBeLessThan(500);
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
    // One round trip and everything: more than two and the scripts alone.
    const all = bytes.html + bytes.scripts;
    expect(minimumMs).toBeCloseTo(
      Math.max(150 + (all / LINE) * 1000, 300 + (bytes.scripts / LINE) * 1000),
    );
    within(readyMs, minimumMs, minimumMs * 1.3);
    expect(firstPaintMs).toBeLessThanOrEqual(readyMs);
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
