// `deploy`: times real deploys of a small change, in a Compose project of its own.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, cpus } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { docker, onExit } from "./docker.ts";
import { ROOT } from "./registry.ts";
import { figure, markdown, show, type Samples } from "./report.ts";

// A constant: the live site runs on this Docker, under another project.
const PROJECT = "beselfos-bench";
const LABEL = `label=com.docker.compose.project=${PROJECT}`;
const SIGNATURE = "apps/web/src/os/desktop/Signature.tsx";

export function mark(source: string, value: string): string {
  const empty = 'data-signature=""';
  if (!source.includes(empty)) throw new Error(`no ${empty} in ${SIGNATURE}`);
  return source.replace(empty, `data-signature="${value}"`);
}

/** What the project has, each with the command that removes it. */
const left = (run: typeof docker) =>
  [
    ["rm -f -v", run(["ps", "-aq", "--filter", LABEL])],
    ["network rm", run(["network", "ls", "-q", "--filter", LABEL])],
    ["volume rm", run(["volume", "ls", "-q", "--filter", LABEL])],
  ].filter(([, ids]) => ids);

export function claim(run = docker): void {
  const found = left(run).map(
    ([verb, ids]) => `docker ${verb} ${ids.split("\n").join(" ")}`,
  );
  if (found.length > 0) {
    throw new Error(
      `the project ${PROJECT} exists; if no other run is going on, remove it with: ${found.join("; ")}`,
    );
  }
  // A name is taken atomically: of two runs started together, one stops here.
  const label = `com.docker.compose.project=${PROJECT}`;
  const name = `${PROJECT}-deploy`;
  run(["create", "--name", name, "--label", label, "caddy:2-alpine"]);
}

export function remove(run = docker): void {
  const images = run(["images", "-q", "--filter", LABEL]);
  for (const [verb, ids] of [...left(run), ["rmi", images]]) {
    if (ids) run([...verb.split(" "), ...new Set(ids.split("\n"))]);
  }
}

/** Whether the page, or one of its scripts, has the value in it. */
export async function ships(
  url: string,
  value: string,
  get = async (from: string) => (await fetch(from)).text(),
): Promise<boolean> {
  const page = await get(url);
  if (page.includes(value)) return true;
  for (const [, src] of page.matchAll(/<script[^>]+src="([^"]+)"/g)) {
    if ((await get(new URL(src, url).href)).includes(value)) return true;
  }
  return false;
}

export function deployTable(samples: Samples): string {
  const [first, ...later] = samples;
  const rows = [
    ["Build", "build"],
    ["Swap, up to the answer with the change", "swap"],
    ["Whole deploy", "deploy"],
  ].map(([label, key]) => [label, show(key, first[key]), figure(later, key)]);
  const head = ["Figure", "First deploy", `Later, ${later.length} rounds`];
  return markdown([head, ...rows]);
}

export async function deploy(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { rounds: { type: "string", default: "5" } },
  });
  const rounds = Number(values.rounds);
  if (!Number.isInteger(rounds) || rounds < 1 || positionals.length > 1) {
    throw new Error("usage: deploy [folder] [--rounds n]");
  }
  const folder = resolve(process.env.INIT_CWD ?? ".", positionals[0] ?? ROOT);
  const work = join(import.meta.dirname, `../.work/deploy-${process.pid}`);
  let owned = false;
  const close = onExit(() => {
    if (!owned) return;
    remove();
    rmSync(work, { recursive: true, force: true });
  });
  claim();
  owned = true;
  try {
    const src = join(work, "src");
    mkdirSync(src, { recursive: true });
    const tar = join(work, "src.tar");
    const git = (...of: string[]) =>
      execFileSync("git", ["-C", folder, ...of], { encoding: "utf8" }).trim();
    git("archive", "-o", tar, "HEAD");
    execFileSync("tar", ["-xf", tar, "-C", src]);
    const override = join(work, "image.yml");
    writeFileSync(
      override,
      'services:\n  web:\n    image: ${WEB_IMAGE}\n    restart: "no"\n    ports: ["127.0.0.1::8080"]\n',
    );
    // The Compose files of /srv/beselfos-build/redeploy.sh, and no .env file.
    const files = ["", ".local", ".web"].map((part) =>
      join(src, `deploy/docker-compose${part}.yml`),
    );
    const names = [
      ...["API_SITE", "WEB_SITE", "CORS_ORIGINS"],
      ...["PUBLIC_MEDIA_BASE_URL", "NEXT_PUBLIC_API_URL"],
    ];
    const nowhere = names.map((name) => [name, "http://bench.invalid"]);
    const env = {
      ...process.env,
      ...Object.fromEntries(nowhere),
      HTTP_PORT: "0",
    };
    const compose = (of: string[], image = `${PROJECT}-web:run`) =>
      docker(
        [
          ...["compose", "-p", PROJECT, "--env-file", "/dev/null"],
          ...[...files, override].flatMap((file) => ["-f", file]),
          ...of,
        ],
        { ...env, WEB_IMAGE: image },
      );
    // Something to swap out, so that the first round is a swap as well.
    compose(["up", "-d", "--no-build", "web"], "caddy:2-alpine");
    const signature = join(src, SIGNATURE);
    const source = readFileSync(signature, "utf8");
    const samples: Samples = [];
    const started = Date.now();
    for (let round = 0; round <= rounds; round++) {
      console.error(round ? `round ${round} of ${rounds}` : "first round");
      // A new value each time, or the build would come whole from the cache.
      const value = `bench-${Date.now()}-${round}`;
      writeFileSync(signature, mark(source, value));
      const from = performance.now();
      compose(["build", "web"]);
      const build = performance.now() - from;
      await sleep(10); // a Ctrl+C gets in here
      const at = performance.now();
      compose(["up", "-d", "--wait", "web"]);
      const url = `http://${compose(["port", "web", "8080"])}/`;
      for (let tries = 0; !(await ships(url, value)); tries++) {
        if (tries === 20)
          throw new Error("the build does not serve the change");
        await sleep(100);
      }
      const swap = performance.now() - at;
      samples.push({ build, swap, deploy: build + swap });
    }
    console.log(
      `${new Date().toISOString().slice(0, 10)}, commit ${git("rev-parse", "--short", "HEAD")}, ${cpus()[0]?.model ?? "unknown"}, ${availableParallelism()} cores, took ${((Date.now() - started) / 60_000).toFixed(1)} min`,
    );
    console.log("\nTimes in ms: median (lowest–highest).\n");
    console.log(deployTable(samples));
  } finally {
    close();
  }
}
