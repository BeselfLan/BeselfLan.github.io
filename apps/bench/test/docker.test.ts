import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { constants, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { docker } from "../src/docker.ts";

const folder = mkdtempSync(join(tmpdir(), "bench-docker-"));
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true, force: true });
});

const group = (pid: number) =>
  execFileSync("ps", ["-o", "pgid=", "-p", `${pid}`], { encoding: "utf8" });

describe("a stopped run", () => {
  it("does not stop Docker's client with it: a process group of its own", () => {
    // A program named docker that says which group it is in.
    const fake = join(folder, "docker");
    writeFileSync(fake, "#!/bin/sh\nps -o pgid= -p $$\n");
    chmodSync(fake, 0o755);
    vi.stubEnv("PATH", `${folder}${delimiter}${process.env.PATH}`);
    expect(docker([])).not.toBe(group(process.pid).trim());
  });

  it.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)(
    "cleans up on %s",
    (signal) => {
      const mark = join(folder, signal);
      const module = pathToFileURL(
        join(import.meta.dirname, "../src/docker.ts"),
      );
      const run = spawnSync(process.execPath, [
        "--input-type=module",
        "-e",
        `import { writeFileSync } from "node:fs";
         import { onExit } from "${module.href}";
         onExit(() => writeFileSync(${JSON.stringify(mark)}, ""));
         process.kill(process.pid, "${signal}");
         setTimeout(() => {}, 5000);`,
      ]);
      expect(existsSync(mark)).toBe(true);
      expect(run.status).toBe(128 + constants.signals[signal]);
    },
  );
});
