// Serves a checkout's `out/` as the site image does: that checkout's own
// Caddyfile, its Brotli copies, HTTP/2 over TLS, on a free loopback port.
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { get } from "node:https";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { docker, onExit } from "./docker.ts";
import { ROOT } from "./registry.ts";

const CONTAINER = "beselfos-bench-load";

/**
 * The site's Caddyfile for a local run. Only the global options and the address
 * change: TLS with Caddy's own certificate, and no HTTP/3, whose port is not
 * published.
 */
export function localCaddyfile(text: string): string {
  const changes: [RegExp, string][] = [
    [
      /^\tauto_https off$/m,
      "\tauto_https disable_redirects\n\tskip_install_trust\n\tservers {\n\t\tprotocols h1 h2\n\t}",
    ],
    [/^:8080 \{$/m, "https://localhost:8443 {\n\ttls internal"],
  ];
  return changes.reduce((result, [line, replacement]) => {
    if (!line.test(result)) {
      throw new Error(`the Caddyfile has no line that matches ${line.source}`);
    }
    return result.replace(line, replacement);
  }, text);
}

/** The status of one request, or 0 when nothing answers. */
const status = (url: string): Promise<number> =>
  new Promise((done) => {
    get(url, { rejectUnauthorized: false }, (response) => {
      response.resume();
      done(response.statusCode ?? 0);
    }).on("error", () => done(0));
  });

/** The process of a run's folder, `site-<pid>`, if that process is there. */
function owner(folder: string): number | null {
  const pid = Number(/site-(\d+)$/.exec(folder)?.[1]);
  if (!pid) return null;
  try {
    process.kill(pid, 0);
    return pid;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM" ? pid : null;
  }
}

/**
 * Removes what a run that is gone left behind, after a `kill -9` or a crash. A
 * process id can be used again, so a container in use is named, not removed.
 */
export function clearStale(work: string, run = docker): void {
  const id = run(["ps", "-aq", "--filter", `name=^${CONTAINER}$`]);
  if (id) {
    const label = '{{index .Config.Labels "bench.run"}}';
    const pid = owner(run(["inspect", "-f", label, id]));
    if (pid) {
      throw new Error(
        `process ${pid} is serving from the container ${CONTAINER}; if that is no run of this benchmark, remove it with: docker rm -f ${CONTAINER}`,
      );
    }
    run(["rm", "-f", id]);
  }
  for (const name of readdirSync(work)) {
    if (name.startsWith("site-") && !owner(name)) {
      rmSync(join(work, name), { recursive: true, force: true });
    }
  }
}

export async function serveExport(
  root: string = ROOT,
): Promise<{ url: string; close(): void }> {
  const out = join(root, "apps/web/out");
  if (!existsSync(join(out, "index.html"))) {
    throw new Error(`no ${out}/index.html; build the site first`);
  }
  const work = join(import.meta.dirname, "../.work");
  await mkdir(work, { recursive: true });
  clearStale(work);
  const dir = join(work, `site-${process.pid}`);
  await mkdir(dir);
  // By a label of this run's own: a container of another run is never removed.
  const label = `bench.run=${dir}`;
  const close = onExit(() => {
    rmSync(dir, { recursive: true, force: true });
    const ids = docker(["ps", "-aq", "--filter", `label=${label}`]);
    if (ids) docker(["rm", "-f", ids]);
  });
  try {
    await cp(out, join(dir, "srv"), { recursive: true });
    // An older checkout may have no Brotli copies.
    const precompress = join(root, "deploy/web/precompress.mts");
    if (existsSync(precompress)) {
      const module = (await import(pathToFileURL(precompress).href)) as {
        precompress(folder: string): Promise<unknown>;
      };
      await module.precompress(join(dir, "srv"));
    }
    const caddyfile = await readFile(
      join(root, "deploy/web/Caddyfile"),
      "utf8",
    );
    await writeFile(join(dir, "Caddyfile"), localCaddyfile(caddyfile));
    // Fails while another run holds the name.
    docker([
      ...["create", "--name", CONTAINER, "--label", label],
      ...["-p", "127.0.0.1::8443", "--memory", "256m", "--tmpfs", "/tmp"],
      ...["-e", "API_ORIGIN=", "-e", "XDG_DATA_HOME=/tmp/data"],
      ...["-e", "XDG_CONFIG_HOME=/tmp/config"],
      ...["-v", `${join(dir, "srv")}:/srv:ro`],
      ...["-v", `${join(dir, "Caddyfile")}:/etc/caddy/Caddyfile:ro`],
      "caddy:2-alpine",
    ]);
    docker(["start", CONTAINER]);
    const port = docker(["port", CONTAINER, "8443"]).split(":").pop();
    const url = `https://localhost:${port}`;
    for (let tries = 0; (await status(url)) !== 200; tries++) {
      if (tries === 100) {
        throw new Error(`no answer from Caddy: ${docker(["logs", CONTAINER])}`);
      }
      await sleep(100);
    }
    return { url, close };
  } catch (error) {
    close();
    throw error;
  }
}
