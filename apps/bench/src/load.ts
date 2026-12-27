// `load`: times one or more targets and prints what it found.
import { execFileSync } from "node:child_process";
import { availableParallelism, cpus } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { isFresh } from "../../web/tests/e2e/exportServer.ts";
import { check } from "./budgets.ts";
import { PROFILES, type ProfileName } from "./profiles.ts";
import { readRegistry, ROOT, type AppInfo } from "./registry.ts";
import { flatten, LINKS, table, type Sample, type Samples } from "./report.ts";
import { serveExport } from "./serve.ts";
import { openSite } from "./site.ts";

const USAGE =
  "load [target ...] [--rounds n] [--profile desktop|phone] [--check]";
/** A round's visits to one target on one profile, on the host of the budgets. */
const SECONDS = 35;

export function options(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      rounds: { type: "string", default: "5" },
      profile: { type: "string" },
      check: { type: "boolean", default: false },
    },
  });
  const rounds = Number(values.rounds);
  const all = Object.keys(PROFILES) as ProfileName[];
  const profiles = all.filter((name) => name === (values.profile ?? name));
  if (!Number.isInteger(rounds) || rounds < 1 || profiles.length === 0) {
    throw new Error(`usage: ${USAGE}`);
  }
  return { targets: positionals, rounds, profiles, check: values.check };
}

interface Target {
  /** The head of its column: never a path. */
  name: string;
  /** A checkout to serve, or else an address. */
  folder?: string;
  url?: string;
  /** Those the desktop can open. */
  apps: AppInfo[];
}

/** Each round takes every profile, and for it every target in turn. */
export async function rounds<T>(
  count: number,
  profiles: ProfileName[],
  targets: T[],
  visit: (target: T, profile: ProfileName) => Promise<Sample>,
): Promise<Record<string, Samples[]>> {
  const found: Record<string, Samples[]> = {};
  for (const profile of profiles) found[profile] = targets.map(() => []);
  for (let round = 1; round <= count; round++) {
    console.error(`round ${round} of ${count}`);
    for (const profile of profiles) {
      for (const [i, target] of targets.entries()) {
        const sample = await visit(target, profile).catch((error) => {
          if (!String(error).includes("net::ERR_NETWORK_CHANGED")) throw error;
          console.error("the network changed: making that visit again");
          return visit(target, profile);
        });
        found[profile][i].push(sample);
      }
    }
  }
  return found;
}

/** A checkout's commit. It only reads, so `status` may not touch the index. */
function commit(folder: string): string {
  const git = (...args: string[]) =>
    execFileSync("git", ["--no-optional-locks", "-C", folder, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  try {
    const changed = git("status", "--porcelain") ? ", uncommitted changes" : "";
    return git("rev-parse", "--short", "HEAD") + changed;
  } catch {
    return "no commit";
  }
}

async function desktopApps(root: string): Promise<AppInfo[]> {
  return (await readRegistry(root)).filter((app) => app.control !== null);
}

async function target(text: string): Promise<Target> {
  if (/^https?:\/\//.test(text)) {
    const url = new URL(text);
    url.username = url.password = "";
    return { name: url.href, url: url.href, apps: await desktopApps(ROOT) };
  }
  // npm runs the script in the repo's root, and says where it was called from.
  const folder = resolve(process.env.INIT_CWD ?? ".", text);
  const old = (await isFresh(join(folder, "apps/web"), "out"))
    ? ""
    : ", build out of date";
  const apps = await desktopApps(folder);
  return { name: commit(folder) + old, folder, apps };
}

async function visit(at: Target, profile: ProfileName): Promise<Sample> {
  // One server at a time, which `serveExport` insists on.
  const server = at.folder ? await serveExport(at.folder) : null;
  try {
    const url = server?.url ?? at.url!;
    const site = await openSite(url, { profile, root: at.folder ?? ROOT });
    try {
      const load = await site.firstLoad();
      const link: Record<string, unknown> = {};
      for (const id of LINKS) link[id] = await site.link(id);
      const open = await site.openApps(at.apps.map((app) => app.id));
      return flatten({ load, link, open: Object.fromEntries(open) });
    } finally {
      await site.close();
    }
  } finally {
    server?.close();
  }
}

export async function load(args: string[]): Promise<void> {
  const { targets, rounds: count, profiles, check: checked } = options(args);
  const found: Target[] = [];
  for (const text of targets.length > 0 ? targets : [ROOT]) {
    const next = await target(text);
    // Numbered, so that two columns of one commit are told apart.
    const number = targets.length > 1 ? `${found.length + 1}: ` : "";
    found.push({ ...next, name: number + next.name });
  }
  const minutes = (count * profiles.length * found.length * SECONDS) / 60;
  console.error(`this takes about ${Math.ceil(minutes)} min`);
  const started = Date.now();
  const samples = await rounds(count, profiles, found, visit);
  const apps = new Map(found.flatMap((t) => t.apps).map((a) => [a.id, a]));
  const columns = found.map((t) => t.name);
  const processor = cpus()[0]?.model ?? "unknown";
  console.log(
    `${new Date().toISOString().slice(0, 10)}, commit ${commit(ROOT)}, ${processor}, ${availableParallelism()} cores, rounds: ${count}, took ${((Date.now() - started) / 60_000).toFixed(1)} min`,
  );
  console.log(
    "\nTimes in ms, sizes in KB: median (lowest–highest), noisy when those are over 25% of the median apart. An app: drawn / seen. min: the soonest these files could have come in the order they were asked for, the lowest of all rounds; the proven limits are in docs/PERFORMANCE.md.",
  );
  for (const profile of profiles) {
    const of = samples[profile];
    console.log(`\n${table(profile, [...apps.values()], columns, of)}`);
  }
  if (checked) {
    const { text, over } = check(samples, columns, processor);
    console.log(`\n${text}`);
    if (over) process.exitCode = 1;
  }
}
