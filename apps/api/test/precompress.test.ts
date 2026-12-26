import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { precompress } from "../../../deploy/web/precompress.mts";

const script = resolve(
  import.meta.dirname,
  "../../../deploy/web/precompress.mts",
);

const dirs: string[] = [];
function tempDir(files: Record<string, Buffer | string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "precompress-"));
  dirs.push(dir);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

// Text that the higher quality packs better: the same words in no fixed order.
function prose(words: number): string {
  const list = ["window", "desktop", "kernel", "boot", "dock", "theme", "app"];
  let seed = 7;
  return Array.from({ length: words }, (_, i) => {
    seed = (seed * 48271) % 2147483647;
    return `${list[seed % list.length]}_${seed % 97}(${i % 13});`;
  }).join(" ");
}

const brotli = (body: Buffer, quality: number) =>
  brotliCompressSync(body, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: quality,
      [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
    },
  });

const listing = (dir: string) =>
  (readdirSync(dir, { recursive: true }) as string[]).sort();

describe("deploy/web/precompress.mts", () => {
  it("copies a script and a nested stylesheet at the highest quality", async () => {
    const files = { "a.js": prose(3000), "_next/static/b.css": prose(2000) };
    const dir = tempDir(files);
    expect((await precompress(dir)).files).toBe(2);
    for (const [name, text] of Object.entries(files)) {
      const raw = Buffer.from(text);
      const copy = readFileSync(join(dir, `${name}.br`));
      expect(brotliDecompressSync(copy).equals(raw), name).toBe(true);
      expect(copy.length, name).toBe(brotli(raw, 11).length);
      expect(copy.length, name).toBeLessThan(brotli(raw, 5).length);
    }
  });

  it("starts above 512 bytes", async () => {
    const dir = tempDir({
      "at.txt": "a".repeat(512),
      "over.txt": "a".repeat(513),
    });
    await precompress(dir);
    expect(existsSync(join(dir, "at.txt.br"))).toBe(false);
    expect(existsSync(join(dir, "over.txt.br"))).toBe(true);
  });

  it("leaves other kinds of file, and bytes that do not shrink", async () => {
    const text = "a".repeat(4000);
    const dir = tempDir({
      "page.html": text,
      "a.mp4": text,
      "a.woff2": text,
      "a.ico": text,
      "noise.txt": randomBytes(4000),
    });
    await precompress(dir);
    expect(listing(dir).filter((f) => f.endsWith(".br"))).toEqual([
      "page.html.br",
    ]);
  });

  it("makes no copy of a copy on a second run", async () => {
    const dir = tempDir({ "a.js": prose(3000) });
    await precompress(dir);
    const first = listing(dir);
    await precompress(dir);
    expect(listing(dir)).toEqual(first);
  });

  // The image runs it as a command, so a failure has to reach the build.
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

  it("says what it did on one line", () => {
    const done = run(tempDir({ "a.js": prose(3000) }));
    expect(done.status, done.stderr).toBe(0);
    expect(done.stdout).toMatch(/^precompress: 1 files, \d+ -> \d+ bytes\n$/);
  });

  it("exits 1 on an empty folder, a missing one and no argument", () => {
    for (const args of [[tempDir()], [join(tempDir(), "gone")], []]) {
      const done = run(...args);
      expect(done.status, args.join(" ")).toBe(1);
      expect(done.stderr, args.join(" ")).toContain("precompress: ");
    }
  });
});
