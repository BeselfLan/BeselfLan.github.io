// @vitest-environment node
import { spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { Script } from "../../../../../scripts/check";

// `npm run check` runs as a child process against temporary workspaces whose
// scripts are one short program, so no real lint or test starts.

const SCRIPT = fileURLToPath(
  new URL("../../../../../scripts/check.ts", import.meta.url),
);
const ROOT_PACKAGE = fileURLToPath(
  new URL("../../../../../package.json", import.meta.url),
);

// node job.mjs <label> <what>...: logs its start and end, in that order.
const JOB = `
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
const root = new URL(".", import.meta.url);
const [label, ...what] = process.argv.slice(2);
const log = (event) => appendFileSync(new URL("log", root), event + " " + label + "\\n");
const flag = (name) => new URL("met-" + name.replace(/\\W/g, "-"), root);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
log("start");
for (const step of what) {
  const [name, value] = step.split("=");
  if (name === "sleep") await sleep(Number(value));
  if (name === "exit") process.exitCode = Number(value);
  if (name === "kill") process.kill(process.pid, "SIGKILL");
  if (name === "args") console.log("args " + what.join(" "));
  if (name === "meet") {
    // Two lines, then wait for the other job, then two more: the two jobs'
    // output is written interleaved.
    console.log(label + " out 1");
    console.error(label + " err 1");
    writeFileSync(flag(label), "");
    for (let i = 0; i < 500 && !existsSync(flag(value)); i++) await sleep(10);
    console.log(label + " out 2");
    console.error(label + " err 2");
  }
}
log("end");
`;

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

/** A root with these workspaces; each script is the arguments of job.mjs. */
function fixture(workspaces: Record<string, Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "check-test-"));
  made.push(root);
  writeFileSync(join(root, "job.mjs"), JOB);
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ workspaces: ["apps/*", "packages/*"] }),
  );
  for (const [workspace, scripts] of Object.entries(workspaces)) {
    mkdirSync(join(root, workspace), { recursive: true });
    const commands = Object.entries(scripts).map(([name, what]) => [
      name,
      `node ../../job.mjs ${workspace}:${name} ${what}`,
    ]);
    writeFileSync(
      join(root, workspace, "package.json"),
      JSON.stringify({ scripts: Object.fromEntries(commands) }),
    );
  }
  return root;
}

function check(root: string): Promise<{ status: number | null; out: string }> {
  const child = spawn(process.execPath, [SCRIPT, "--root", root], {
    env: {
      ...process.env,
      PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH}`,
    },
  });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  return new Promise((done) =>
    child.on("close", (status) => done({ status, out })),
  );
}

/** The jobs' log: "start apps/a:lint", "end apps/a:lint", and so on. */
const log = (root: string) =>
  readFileSync(join(root, "log"), "utf8").trim().split("\n");

const started = (root: string) =>
  log(root)
    .filter((line) => line.startsWith("start "))
    .map((line) => line.slice("start ".length))
    .sort();

const ALL = { lint: "", typecheck: "", test: "" };

describe("npm run check", () => {
  it("is what the root package.json runs", () => {
    const { scripts } = JSON.parse(readFileSync(ROOT_PACKAGE, "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(scripts.check).toBe("node scripts/check.ts");
  });

  it("runs each lint, typecheck and test once, and nothing else", async () => {
    const root = fixture({
      "apps/a": { ...ALL, format: "" },
      "packages/b": { lint: "", typecheck: "" },
    });
    const run = await check(root);
    expect(run.status, run.out).toBe(0);
    expect(run.out).toContain("5 jobs passed");
    expect(started(root)).toEqual([
      "apps/a:lint",
      "apps/a:test",
      "apps/a:typecheck",
      "packages/b:lint",
      "packages/b:typecheck",
    ]);
  });

  it.each<[Script, string]>([
    ["lint", "exit=1"],
    ["typecheck", "exit=2"],
    ["test", "exit=1"],
    ["test", "kill"],
    // The shell that runs the script dies, not only its program.
    ["test", "&& kill -9 $$"],
  ])("fails when a %s job ends in %s, and runs the rest", async (name, how) => {
    const root = fixture({
      "apps/a": { ...ALL, [name]: how },
      "apps/b": ALL,
    });
    const run = await check(root);
    expect(run.status, run.out).toBe(1);
    expect(run.out).toContain(`== apps/a ${name}: FAILED`);
    expect(run.out).toContain("1 of 6 jobs FAILED");
    expect(run.out).toContain(`npm run ${name} -w apps/a`);
    expect(started(root)).toHaveLength(6);
  });

  it("prints each job's output whole", async () => {
    const root = fixture({
      "apps/a": { lint: "meet=apps/b:lint" },
      "apps/b": { lint: "meet=apps/a:lint" },
    });
    const run = await check(root);
    expect(run.status, run.out).toBe(0);
    const lines = run.out.split("\n");
    for (const label of ["apps/a:lint", "apps/b:lint"]) {
      const at = lines.flatMap((line, i) =>
        line.startsWith(`${label} `) ? [i] : [],
      );
      expect(at, run.out).toHaveLength(4);
      expect(at[3] - at[0], run.out).toBe(3);
    }
  });

  it("runs two jobs at a time", async () => {
    const root = fixture({
      "apps/a": { lint: "sleep=600" },
      "apps/b": { lint: "sleep=600" },
      "apps/c": { lint: "sleep=600" },
    });
    expect((await check(root)).status).toBe(0);
    let running = 0;
    let most = 0;
    for (const line of log(root)) {
      running += line.startsWith("start ") ? 1 : -1;
      most = Math.max(most, running);
    }
    expect(most).toBe(2);
  });

  it.each<[Script]>([["lint"], ["typecheck"]])(
    "never runs a workspace's tests beside its own %s",
    async (slow) => {
      const root = fixture({ "apps/a": { ...ALL, [slow]: "sleep=800" } });
      expect((await check(root)).status).toBe(0);
      const events = log(root);
      expect(events.indexOf("start apps/a:test")).toBeGreaterThan(
        events.indexOf(`end apps/a:${slow}`),
      );
    },
  );

  it("gives the API's and the site's tests their workers, and no other job", async () => {
    const root = fixture({
      "apps/api": { test: "args" },
      "apps/web": { test: "args" },
      "apps/other": { test: "args" },
    });
    const { out } = await check(root);
    expect(out).toMatch(/apps\/api test: ok .*\nargs args --maxWorkers=2\n/);
    expect(out).toMatch(/apps\/web test: ok .*\nargs args --maxWorkers=3\n/);
    expect(out).toMatch(/apps\/other test: ok .*\nargs args\n/);
  });

  it("fails when there is nothing to run", async () => {
    const run = await check(fixture({}));
    expect(run.status).toBe(1);
    expect(run.out).toContain("no workspace");
  });
});
