// Writes a Brotli copy beside every text file of the static export, at the
// highest quality: it is done once, when the site image is built, and Caddy
// sends the copy as it is (deploy/web/Caddyfile, `precompressed br`). Only the
// image uses this. Node 24 runs this file as it is, so it uses only syntax that
// is erasable.
// Usage: node deploy/web/precompress.mts <dir>
import { readFile, readdir, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";

const compress = promisify(brotliCompress);

const TEXT = new Set([
  ".js",
  ".css",
  ".html",
  ".svg",
  ".json",
  ".txt",
  ".xml",
  ".webmanifest",
]);

/** A file no larger than this gets no copy: Caddy's `encode` starts here too. */
const MIN_BYTES = 512;

export interface Totals {
  files: number;
  before: number;
  after: number;
}

async function compressFile(file: string, totals: Totals): Promise<void> {
  const raw = await readFile(file);
  if (raw.length <= MIN_BYTES) return;
  const small = await compress(raw, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
      [constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
    },
  });
  if (small.length >= raw.length) return;
  await writeFile(`${file}.br`, small);
  totals.files += 1;
  totals.before += raw.length;
  totals.after += small.length;
}

/** Throws when nothing was compressed: a moved export must fail the build. */
export async function precompress(dir: string): Promise<Totals> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const totals: Totals = { files: 0, before: 0, after: 0 };
  await Promise.all(
    entries
      .filter((e) => e.isFile() && TEXT.has(extname(e.name)))
      .map((e) => compressFile(join(e.parentPath, e.name), totals)),
  );
  if (totals.files === 0) throw new Error(`nothing to compress in ${dir}`);
  return totals;
}

if (import.meta.main) {
  const [dir] = process.argv.slice(2);
  try {
    if (!dir) throw new Error("usage: precompress.mts <dir>");
    const { files, before, after } = await precompress(dir);
    console.log(`precompress: ${files} files, ${before} -> ${after} bytes`);
  } catch (error) {
    console.error(
      `precompress: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
