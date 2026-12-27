import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { ROOT } from "../src/registry.ts";
import { clearStale, localCaddyfile, serveExport } from "../src/serve.ts";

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
  const left = (folder: string, label?: string) => {
    const work = mkdtempSync(join(tmpdir(), "bench-stale-"));
    onTestFinished(() => rmSync(work, { recursive: true, force: true }));
    mkdirSync(join(work, folder));
    const calls: string[] = [];
    const docker = (args: string[]) => {
      calls.push(args[0]);
      return args[0] === "ps" ? "abc" : (label ?? join(work, folder));
    };
    return { work, calls, docker };
  };

  it("goes when its process is gone", () => {
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    const { work, calls, docker } = left(`site-${gone}`);
    clearStale(work, docker);
    expect(calls).toEqual(["ps", "inspect", "rm"]);
    expect(readdirSync(work)).toEqual([]);
  });

  it.each(["", "/somewhere/else"])(
    "is not removed when its label names no run: %j",
    (label) => {
      const { work, calls, docker } = left("site-1", label);
      expect(() => clearStale(work, docker)).toThrow("by another program");
      expect(calls).toEqual(["ps", "inspect"]);
    },
  );

  it("stays while its process runs, and the container is named", () => {
    const { work, calls, docker } = left(`site-${process.pid}`);
    expect(() => clearStale(work, docker)).toThrow(
      "docker rm -f beselfos-bench-load",
    );
    expect(calls).toEqual(["ps", "inspect"]);
    expect(readdirSync(work)).toHaveLength(1);
  });
});

describe("two runs started together", () => {
  it("tells the second one the name is taken", async () => {
    const root = mkdtempSync(join(tmpdir(), "bench-root-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, "apps/web/out"), { recursive: true });
    mkdirSync(join(root, "deploy/web"), { recursive: true });
    writeFileSync(join(root, "apps/web/out/index.html"), "");
    writeFileSync(join(root, "deploy/web/Caddyfile"), real);
    // Docker holds the name already, and does not list a container yet.
    const fake =
      '#!/bin/sh\n[ "$1" = create ] || exit 0\necho "name is already in use" >&2\nexit 125\n';
    writeFileSync(join(root, "docker"), fake, { mode: 0o755 });
    const path = process.env.PATH;
    process.env.PATH = `${root}:${path}`;
    try {
      await expect(serveExport(root)).rejects.toThrow("is taken, by another");
    } finally {
      process.env.PATH = path;
    }
  });
});
