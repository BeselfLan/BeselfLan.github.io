// npm run check
//
// Runs the lint, typecheck and test scripts of every workspace, at most two
// jobs at a time. Each job's output is printed whole when the job ends, and
// the run fails if any job fails. A new workspace needs no edit here: its
// scripts are found by these three names.
//
// Node 24 runs this file by stripping its types, so only erasable TypeScript
// is used here. It imports only node: modules, and `--root <dir>` moves every
// path, for the tests.
import { spawn } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// The queue's order: every lint, then every type check, then every test.
const SCRIPTS = ["lint", "typecheck", "test"] as const;
export type Script = (typeof SCRIPTS)[number];

// The host this runs on stops a command that holds over 3 GB.
const AT_ONCE = 2;

// Arguments a job gets on top of its script's own.
const EXTRA_ARGS: Record<string, string[]> = {
  // The API suite waits for its slowest file, so more workers than this mostly
  // cost memory.
  "apps/api test": ["--maxWorkers=2"],
  // The web suite is what makes the peak of a whole run. On 8 cores its own
  // config takes 4 workers: 2,500 MB, against 2,000 MB with 3 and 5 s more
  // (measured in #241).
  "apps/web test": ["--maxWorkers=3"],
};

interface Job {
  workspace: string;
  script: Script;
  /** The script's line in the workspace's package.json. */
  command: string;
}

interface Result {
  job: Job;
  ok: boolean;
}

interface Package {
  workspaces?: string[];
  scripts?: Record<string, string>;
}

function readPackage(dir: string): Package {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Package;
}

function jobsIn(root: string): Job[] {
  const patterns = readPackage(root).workspaces ?? [];
  const workspaces = globSync(patterns, { cwd: root })
    .map((dir) => dir.replaceAll("\\", "/"))
    .filter((dir) => existsSync(join(root, dir, "package.json")))
    .sort();
  return SCRIPTS.flatMap((script) =>
    workspaces.flatMap((workspace) => {
      const command = readPackage(join(root, workspace)).scripts?.[script];
      return command ? [{ workspace, script, command }] : [];
    }),
  );
}

/**
 * A workspace's tests never run beside its own lint or type check: the web
 * suite is too big to share the memory limit with ESLint or tsc on the web app,
 * and both `next typegen` and the API's build test write into their workspace.
 */
function clash(a: Job, b: Job): boolean {
  return (
    a.workspace === b.workspace &&
    (a.script === "test") !== (b.script === "test")
  );
}

/** Runs one job, then prints everything it wrote under one heading. */
function run(root: string, job: Job): Promise<Result> {
  const { workspace, script, command } = job;
  const extra = EXTRA_ARGS[`${workspace} ${script}`] ?? [];
  const cwd = join(root, workspace);
  const bins = [cwd, root].map((dir) => join(dir, "node_modules", ".bin"));
  const started = performance.now();
  const output: Buffer[] = [];
  // The script's own command in a shell, with the PATH npm would give it. Not
  // `node --run`, which exits 0 when a signal ends the shell it started.
  const child = spawn([command, ...extra].join(" "), {
    cwd,
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PATH: [...bins, process.env.PATH].join(delimiter),
    },
  });
  child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => output.push(chunk));
  child.on("error", (error) => output.push(Buffer.from(`${error.message}\n`)));

  return new Promise((done) => {
    // A job ended by a signal has a null code, so it fails too.
    child.on("close", (code) => {
      const ok = code === 0;
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      const text = Buffer.concat(output).toString();
      process.stdout.write(
        `\n== ${workspace} ${script}: ${ok ? "ok" : "FAILED"} (${seconds} s) ==\n` +
          (text === "" || text.endsWith("\n") ? text : `${text}\n`),
      );
      done({ job, ok });
    });
  });
}

/** Every job runs, whatever failed before it. */
async function runAll(root: string, jobs: Job[]): Promise<Result[]> {
  const queue = [...jobs];
  const running = new Map<Job, Promise<Result>>();
  const results: Result[] = [];
  while (queue.length > 0 || running.size > 0) {
    while (running.size < AT_ONCE) {
      const next = queue.findIndex(
        (job) => ![...running.keys()].some((other) => clash(job, other)),
      );
      if (next < 0) break;
      const [job] = queue.splice(next, 1);
      running.set(job, run(root, job));
    }
    const result = await Promise.race(running.values());
    running.delete(result.job);
    results.push(result);
  }
  return results;
}

/** Returns the exit code. */
export async function main(
  args: string[],
  defaultRoot: string,
): Promise<number> {
  const { values } = parseArgs({
    args,
    options: { root: { type: "string" } },
    strict: true,
  });
  const root = resolve(values.root ?? defaultRoot);
  const jobs = jobsIn(root);
  if (jobs.length === 0) {
    console.error(`check: no workspace in ${root} has a script to run`);
    return 1;
  }

  const started = performance.now();
  const results = await runAll(root, jobs);
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  const failed = results.filter((r) => !r.ok);
  if (failed.length === 0) {
    console.log(`\ncheck: ${jobs.length} jobs passed in ${seconds} s`);
    return 0;
  }
  console.log(
    `\ncheck: ${failed.length} of ${jobs.length} jobs FAILED in ${seconds} s. To repeat one:`,
  );
  for (const { job } of failed) {
    console.log(`  npm run ${job.script} -w ${job.workspace}`);
  }
  return 1;
}

if (import.meta.main) {
  // Not process.exit(), which can cut off output that is still in a pipe.
  process.exitCode = await main(
    process.argv.slice(2),
    fileURLToPath(new URL("..", import.meta.url)),
  );
}
