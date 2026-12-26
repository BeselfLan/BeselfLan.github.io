// The site API against a small page served on a free port. It needs Chromium:
// npm run test:browser -w bench
import { randomBytes } from "node:crypto";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startExportServer } from "../../../web/tests/e2e/exportServer.ts";
import { openSite, type Site } from "../../src/site.ts";

let folder: string;
let server: Server;
let origin: string;
let desktop: Site;
let phone: Site;
/** The visit each request belongs to, by the address of its page. */
const requests: string[] = [];

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "bench-fixture-"));
  await cp(join(import.meta.dirname, "fixture"), folder, { recursive: true });
  // 100 KB that no compression would shrink.
  const filler = randomBytes(75_000).toString("base64");
  await writeFile(join(folder, "big.js"), `//${filler}\n`);
  ({ server, origin } = await startExportServer(folder));
  server.on("request", (request) => {
    const page = request.headers.referer ?? request.url ?? "";
    requests.push(new URL(page, "http://fixture.invalid").search);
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

const behindSkeleton = (ms: number) => {
  expect(ms).toBeGreaterThanOrEqual(200);
  expect(ms).toBeLessThanOrEqual(240);
};

describe("the site API", () => {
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

  it("never takes the crash screen for the app", async () => {
    await expect(desktop.openApp("crash")).rejects.toThrow("crash screen");
    await expect(desktop.link("crash")).rejects.toThrow("crash screen");
  });

  it("gives null for a link the page does not have", async () => {
    expect(await desktop.link("missing")).toBeNull();
    const there = await desktop.link("slow");
    expect(there!.ms).toBeGreaterThanOrEqual(there!.minimumMs);
  });

  it("lists what this version of the site has", async () => {
    const apps = await desktop.apps();
    expect(apps.map((app) => [app.id, app.control])).toEqual([
      ["projects", null],
      ["video-player", "elsewhere"],
      ["gpt2-speed", null],
      ["slow", "dock"],
      ["crash", "dock"],
      ["tile", "grid"],
    ]);
  });

  it("is never under the proven minimum on the phone profile", async () => {
    const load = await phone.firstLoad();
    expect(load.bytes.scripts).toBeGreaterThan(100_000);
    // Two round trips of 150 ms and the bytes at 1,638 kbit/s.
    const bytes = load.bytes.html + load.bytes.scripts;
    expect(load.minimumMs).toBeCloseTo(300 + (bytes / (1638 * 128)) * 1000);
    expect(load.readyMs).toBeGreaterThanOrEqual(load.minimumMs);
    expect(load.readyMs).toBeLessThanOrEqual(load.minimumMs * 1.3);
    expect(load.firstPaintMs).toBeLessThanOrEqual(load.readyMs);
  });

  it("makes one visit at a time", async () => {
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
