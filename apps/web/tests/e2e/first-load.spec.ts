import { expect, test } from "@playwright/test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { assertFreshExport } from "./exportServer";

// What a first visit downloads (ADR-0033), read from the build that ships
// (apps/web/out). No page is opened. Like integration.spec.ts it needs `out/`:
// with `E2E_SERVER` set, build it first.

/**
 * Bytes of gzip, level 9, of every script index.html loads: the size when the
 * limit was set (220,558), up to the next 1,000, plus 2,000. Raising it takes
 * an edit here, and it never goes above 225,000 (#218).
 */
const LIMIT = 223_000;

let outDir = "";

test.beforeAll(async ({}, testInfo) => {
  const webRoot = path.resolve(testInfo.project.testDir, "..", "..");
  await assertFreshExport(webRoot);
  outDir = path.join(webRoot, "out");
});

const read = (name: string) => readFile(path.join(outDir, name), "utf8");

test("the first load's JavaScript is within its limit", async () => {
  const tags = (await read("index.html")).match(/<script\b[^>]*>/g) ?? [];
  const names = new Set(
    tags.flatMap((tag) => {
      const src = /\ssrc="([^"]+)"/.exec(tag)?.[1];
      // A browser that runs modules skips a `nomodule` script.
      return src !== undefined && !/\snomodule/i.test(tag) ? [src] : [];
    }),
  );
  // Fewer means the HTML no longer reads as expected, not that the site shrank.
  expect(names.size).toBeGreaterThanOrEqual(5);

  const files = await Promise.all(
    [...names].map(async (name) => ({
      name,
      bytes: gzipSync(await readFile(path.join(outDir, name)), { level: 9 })
        .length,
    })),
  );
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  const biggest = files
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 5)
    .map((file) => `  ${file.bytes} ${file.name}`);
  expect(
    total,
    [
      `first-load JavaScript is ${total} bytes of gzip, over ${LIMIT}. The biggest:`,
      ...biggest,
    ].join("\n"),
  ).toBeLessThanOrEqual(LIMIT);
});

test("no shipped script contains Zod", async () => {
  // Zod 4 puts `_zod` on every schema, and minifiers keep property names. The
  // installed copy is the control: without it, a renamed marker would pass.
  // Hoisted to the repository's root, three folders above apps/web/out.
  const core = path.join(outDir, "../../../node_modules/zod/v4/core/core.js");
  expect(await readFile(core, "utf8")).toContain("_zod");

  const scripts = (
    await readdir(path.join(outDir, "_next/static"), { recursive: true })
  ).filter((name) => name.endsWith(".js"));
  expect(scripts.length).toBeGreaterThanOrEqual(5);
  const found: string[] = [];
  for (const name of scripts) {
    if ((await read(path.join("_next/static", name))).includes("_zod")) {
      found.push(name);
    }
  }
  expect(found).toEqual([]);
});

test("the styles are in the HTML", async () => {
  const html = await read("index.html");
  expect(html).not.toMatch(/<link[^>]+rel="stylesheet"/);
  const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)]
    .map((match) => match[1])
    .join("");
  // One rule of globals.css and one of laptop.css.
  expect(styles).toContain("overscroll-behavior:none");
  expect(styles).toContain(".boot-laptop-camera{");
});
