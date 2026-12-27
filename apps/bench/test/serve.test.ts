import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "../src/registry.ts";
import { clearStale, localCaddyfile } from "../src/serve.ts";

const real = readFileSync(join(ROOT, "deploy/web/Caddyfile"), "utf8");

describe("the Caddyfile of a local run", () => {
  it("changes the global options and the address line, and nothing else", () => {
    // Put the two old lines back where the new ones are: the file must be as it was.
    const restored = localCaddyfile(real)
      .replace(
        "\tauto_https disable_redirects\n\tskip_install_trust\n\tservers {\n\t\tprotocols h1 h2\n\t}\n",
        "\tauto_https off\n",
      )
      .replace("https://localhost:8443 {\n\ttls internal\n", ":8080 {\n");
    expect(restored).toBe(real);
  });

  it.each([":8080 {", "\tauto_https off"])("throws without %j", (line) => {
    expect(() => localCaddyfile(real.replace(line, ""))).toThrow(
      "the Caddyfile has no line",
    );
  });
});

describe("what an earlier run left behind", () => {
  // Docker is faked: one container, made by the run that `folder` names.
  const left = (folder: string) => {
    const work = mkdtempSync(join(tmpdir(), "bench-stale-"));
    mkdirSync(join(work, folder));
    const calls: string[] = [];
    const docker = (args: string[]) => {
      calls.push(args[0]);
      return args[0] === "ps" ? "abc" : join(work, folder);
    };
    return { work, calls, docker };
  };

  it("goes when its process is gone", () => {
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    const { work, calls, docker } = left(`site-${gone}`);
    clearStale(work, docker);
    expect(calls).toEqual(["ps", "inspect", "rm"]);
    expect(readdirSync(work)).toEqual([]);
    rmSync(work, { recursive: true });
  });

  it("stays while its process runs, and the container is named", () => {
    const { work, calls, docker } = left(`site-${process.pid}`);
    expect(() => clearStale(work, docker)).toThrow(
      "docker rm -f beselfos-bench-load",
    );
    expect(calls).toEqual(["ps", "inspect"]);
    expect(readdirSync(work)).toHaveLength(1);
    rmSync(work, { recursive: true });
  });
});
