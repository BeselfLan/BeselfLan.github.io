import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

// The static export, built, checked for staleness and served the way GitHub
// Pages would serve it. The specs, integration.spec.ts and later the benchmark
// share this module. Playwright turns it into CommonJS for the specs and Node
// runs it as it is, so it has no `import.meta`, no top-level await and no local
// import.
//
// As a program (the `webServer` command of playwright.config.ts) it builds what
// is out of date and serves the test export on $PORT:
//
//   node tests/e2e/exportServer.ts

/** The build that ships (`npm run build`). */
export const REAL_EXPORT = "out";
/**
 * The same build plus the dev-only `page.dev.tsx` routes, which the specs load
 * (ADR-0031). `next.config.ts` makes it when `E2E_EXPORT` holds this name. The
 * dot matters: a build copies worker sources in as `.ts` files, and TypeScript's
 * wildcards skip a dot folder. ESLint and git ignore `build/`.
 */
export const TEST_EXPORT = "build/.e2e";

// -- The export server ------------------------------------------------------

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

/** The file Pages would serve for a URL, or null for a 404. */
async function resolveFile(root: string, url: string): Promise<string | null> {
  let pathname: string;
  try {
    pathname = decodeURIComponent(
      new URL(url, "http://export.invalid").pathname,
    );
  } catch {
    return null;
  }
  const target = path.resolve(root, `.${pathname}`);
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  try {
    const info = await stat(target);
    if (info.isFile()) return target;
    if (!info.isDirectory()) return null;
    const index = path.join(target, "index.html");
    return (await stat(index)).isFile() ? index : null;
  } catch {
    return null;
  }
}

type ByteRange = { start: number; end: number };

/**
 * One `bytes=a-b`, `a-` or `-n`. A malformed or multiple range is ignored, as
 * the spec allows; a range outside the file is "unsatisfiable" (416).
 */
function parseRange(
  header: string | undefined,
  size: number,
): ByteRange | "unsatisfiable" | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
  if (m === null || (m[1] === "" && m[2] === "")) return null;
  let start: number;
  let end: number;
  if (m[1] === "") {
    const last = Number(m[2]);
    if (last === 0) return "unsatisfiable";
    start = Math.max(0, size - last);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  return start >= size || start > end ? "unsatisfiable" : { start, end };
}

async function serve(
  root: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  const found = await resolveFile(root, req.url ?? "/");
  const missing = path.join(root, "404.html");
  const file = found ?? missing;
  let status = found === null ? 404 : 200;
  const info = await stat(file).catch(() => null);
  if (info === null) {
    res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
    return;
  }

  const headers: Record<string, string | number> = {
    "Content-Type":
      MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
  };
  const range =
    found === null ? null : parseRange(req.headers.range, info.size);
  let slice: ByteRange | undefined;
  if (range === "unsatisfiable") {
    res.writeHead(416, { ...headers, "Content-Range": `bytes */${info.size}` });
    res.end();
    return;
  }
  if (range !== null) {
    status = 206;
    slice = range;
    headers["Content-Range"] = `bytes ${range.start}-${range.end}/${info.size}`;
    headers["Content-Length"] = range.end - range.start + 1;
  } else {
    headers["Content-Length"] = info.size;
  }
  res.writeHead(status, headers);
  if (method === "HEAD") {
    res.end();
    return;
  }
  const stream = createReadStream(file, slice);
  // An aborted request (the player cancels its download on close) must not
  // leave a stream behind or throw.
  res.on("close", () => stream.destroy());
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

export async function startExportServer(
  root: string,
  listenPort = 0,
): Promise<{ server: http.Server; origin: string }> {
  const server = http.createServer((req, res) => {
    serve(root, req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else res.writeHead(500).end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${port}` };
}

// -- The build must be there, and fresh -------------------------------------

/**
 * What an export is made from: the newest of it, and every file's size and
 * change time. Folders count towards the newest, because a deleted file changes
 * no other file's time. Tests never ship, and `page.dev.tsx` is in the test
 * export only.
 */
async function readSources(webRoot: string, folder: string) {
  const repoRoot = path.resolve(webRoot, "..", "..");
  const skip = folder === TEST_EXPORT ? /\.test\./ : /\.(test|dev)\./;
  let newest = { file: "", mtimeMs: 0 };
  const files: [string, number, number][] = [];
  const consider = async (file: string) => {
    const info = await stat(file);
    const { mtimeMs } = info;
    if (mtimeMs > newest.mtimeMs) newest = { file, mtimeMs };
    if (info.isFile()) {
      files.push([path.relative(repoRoot, file), info.size, info.ctimeMs]);
    }
  };
  const walk = async (dir: string): Promise<void> => {
    await consider(dir);
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (!skip.test(entry.name)) await consider(full);
    }
  };
  await walk(path.join(webRoot, "src"));
  await walk(path.join(webRoot, "public"));
  await walk(path.join(repoRoot, "packages", "content", "src"));
  await consider(path.join(webRoot, "next.config.ts"));
  await consider(path.join(repoRoot, "package-lock.json"));
  return {
    newest: {
      file: path.relative(repoRoot, newest.file),
      mtimeMs: newest.mtimeMs,
    },
    files: files.sort(([a], [b]) => a.localeCompare(b)),
  };
}

// Two things no modification time shows: the NEXT_PUBLIC_* variables, and a file
// put back with its old time (`cp -p`). So each build made here leaves a record
// of the variables, the .env files and each source's size and change time, which
// nothing can set back. The record is tied to the index it was made with: an
// export built by hand since has another index, and no record.

async function buildInputs(webRoot: string, folder: string) {
  const env = Object.entries(process.env)
    .filter(([name]) => name.startsWith("NEXT_PUBLIC_"))
    .sort();
  // Names, sizes and times only: what a .env file holds is never read.
  const envFiles: [string, number, number][] = [];
  for (const name of (await readdir(webRoot)).sort()) {
    if (!name.startsWith(".env")) continue;
    const { size, ctimeMs } = await stat(path.join(webRoot, name));
    envFiles.push([name, size, ctimeMs]);
  }
  const { files } = await readSources(webRoot, folder);
  return { env, envFiles, files };
}

const recordPath = (webRoot: string, folder: string) =>
  path.join(webRoot, "build", `${path.basename(folder)}.built.json`);

/** How an export's record compares with what a build would read now. */
async function record(
  webRoot: string,
  folder: string,
): Promise<"same" | "changed" | "none"> {
  try {
    const { stamp, inputs } = JSON.parse(
      await readFile(recordPath(webRoot, folder), "utf8"),
    ) as { stamp: number; inputs: unknown };
    const index = await stat(path.join(webRoot, folder, "index.html"));
    if (stamp !== index.mtimeMs) return "none";
    const now = await buildInputs(webRoot, folder);
    return JSON.stringify(inputs) === JSON.stringify(now) ? "same" : "changed";
  } catch {
    return "none";
  }
}

/** Why an export cannot be used, or null if nothing says it is out of date. */
async function staleness(
  webRoot: string,
  folder: string,
): Promise<string | null> {
  const index = await stat(path.join(webRoot, folder, "index.html")).catch(
    () => null,
  );
  if (index === null) return `no ${folder}/index.html`;
  const { newest } = await readSources(webRoot, folder);
  if (newest.mtimeMs > index.mtimeMs) return `older than ${newest.file}`;
  if ((await record(webRoot, folder)) === "changed") {
    return "built from other files, .env files or NEXT_PUBLIC_* values";
  }
  return null;
}

export async function isFresh(
  webRoot: string,
  folder: string,
): Promise<boolean> {
  return (await staleness(webRoot, folder)) === null;
}

/** For a spec that loads the real export and does not build it itself. */
export async function assertFreshExport(webRoot: string): Promise<void> {
  const why = await staleness(webRoot, REAL_EXPORT);
  if (why === null) return;
  throw new Error(
    `apps/web/out is missing or out of date (${why}); run npm run build -w apps/web`,
  );
}

async function npmBuild(webRoot: string, folder: string): Promise<void> {
  const env = { ...process.env };
  if (folder === TEST_EXPORT) env.E2E_EXPORT = folder;
  else delete env.E2E_EXPORT;
  await new Promise<void>((resolve, reject) => {
    const build = spawn("npm", ["run", "build"], {
      cwd: webRoot,
      env,
      stdio: "inherit",
    });
    build.once("error", reject);
    build.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else
        reject(new Error(`the build of ${folder} failed (${code ?? signal})`));
    });
  });
}

/**
 * Builds an export unless one made here from the same inputs is still newer than
 * every source, and says which it was. `build` is for tools.spec.ts.
 */
export async function ensureExport(
  webRoot: string,
  folder: string,
  build = npmBuild,
): Promise<"built" | "fresh"> {
  if (
    (await isFresh(webRoot, folder)) &&
    (await record(webRoot, folder)) === "same"
  ) {
    return "fresh";
  }
  const inputs = await buildInputs(webRoot, folder);
  const started = new Date();
  await build(webRoot, folder);
  // The index takes the time the build began, so that a source edited while it
  // ran is newer than the export, and the next run builds again.
  const index = path.join(webRoot, folder, "index.html");
  await utimes(index, started, started);
  const { mtimeMs } = await stat(index);
  const file = recordPath(webRoot, folder);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ stamp: mtimeMs, inputs }));
  return "built";
}

// -- The program --------------------------------------------------------------

async function main(): Promise<void> {
  const webRoot = path.resolve(path.dirname(process.argv[1]), "..", "..");
  const folders = [TEST_EXPORT];
  // integration.spec.ts loads the real export, which the quick mode leaves to
  // the caller.
  if (process.env.E2E_SERVER !== "export") folders.push(REAL_EXPORT);
  for (const folder of folders) {
    console.log(`${folder}: ${await ensureExport(webRoot, folder)}`);
  }
  const { origin } = await startExportServer(
    path.join(webRoot, TEST_EXPORT),
    Number(process.env.PORT ?? 3000),
  );
  console.log(`serving ${TEST_EXPORT} at ${origin}`);
}

if (process.argv[1]?.endsWith("exportServer.ts")) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
