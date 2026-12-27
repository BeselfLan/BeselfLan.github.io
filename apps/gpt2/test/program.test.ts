// The child process: what kills it, when it is tried again and how it stops.
// A short Node script stands for programs that misbehave.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Program, type ProgramOptions } from "../src/program.ts";
import { CHAT } from "./build.ts";
import { randomWeights, scratch } from "./support.ts";

const dir = scratch();
const programs: Program[] = [];
afterEach(async () => {
  await Promise.all(programs.splice(0).map((p) => p.stop()));
});

function program(options: ProgramOptions): Program {
  const made = new Program(options);
  programs.push(made);
  return made;
}

function node(script: string, options: Partial<ProgramOptions> = {}) {
  return program({
    command: process.execPath,
    args: ["-e", script],
    ...options,
  });
}

const real = () =>
  program({
    command: CHAT,
    args: [randomWeights(dir), "0", "40", "1", "1"],
  });

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

const READY = "console.log('ready 100 10');";
/** Reads for ever and answers nothing. */
const SILENT = "setInterval(() => {}, 1000);";

describe("the program", () => {
  it("is asleep, then waking, then ready, then asleep", async () => {
    const p = real();
    expect(p.state).toBe("asleep");
    const started = p.start();
    expect(p.state).toBe("waking");
    // A second caller joins the same start.
    await Promise.all([started, p.start()]);
    expect([p.state, p.starts, p.vocabulary, p.positions]).toEqual([
      "ready",
      1,
      50257,
      1024,
    ]);
    const pid = p.pid!;
    await p.stop();
    expect(p.state).toBe("asleep");
    expect(alive(pid)).toBe(false);
  });

  it("is killed by an answer of bad", async () => {
    const p = real();
    await p.start();
    const pid = p.pid!;
    await expect(p.read(2000, 0)).rejects.toThrow('answered "bad"');
    expect(p.state).toBe("asleep");
    await expect.poll(() => alive(pid)).toBe(false);
  });

  it("is killed when an answer is not a word it has", async () => {
    const p = node(`${READY} process.stdin.on('data', () => console.log(100))`);
    await p.start();
    await expect(p.next(0, 1, [])).rejects.toThrow('answered "100"');
    expect(p.state).toBe("asleep");
  });

  it("is killed when an answer does not come", async () => {
    const p = node(`${READY} ${SILENT}`, { commandMs: 100 });
    await p.start();
    const pid = p.pid!;
    await expect(p.read(0, 1)).rejects.toThrow("no answer in 100 ms");
    expect(p.state).toBe("asleep");
    await expect.poll(() => alive(pid)).toBe(false);
  });

  it("gives up on a start that says nothing", async () => {
    const p = node(SILENT, { startMs: 100 });
    await expect(p.start()).rejects.toThrow("no answer in 100 ms");
    expect(p.state).toBe("asleep");
  });

  it("does not try a failed start again at once, but later", async () => {
    const weights = join(dir, "broken.bin");
    writeFileSync(weights, "not a model, not a model, not a model");
    const p = program({
      command: CHAT,
      args: [weights, "0", "40", "1", "1"],
      retryMs: 300,
    });
    await expect(p.start()).rejects.toThrow("bad header");
    await expect(p.start()).rejects.toThrow("failed to start just now");
    expect([p.starts, p.failedRecently]).toEqual([1, true]);
    await expect.poll(() => p.failedRecently).toBe(false);
    await expect(p.start()).rejects.toThrow("bad header");
    expect(p.starts).toBe(2);
  });

  it("counts a failed preparation as a failed start", async () => {
    const p = node(`${READY} ${SILENT}`, {
      prepare: () => Promise.reject(new Error("no")),
    });
    await expect(p.start()).rejects.toThrow("no");
    expect([p.state, p.failedRecently]).toEqual(["asleep", true]);
  });

  it("rejects when there is no program to run", async () => {
    const p = program({ command: join(dir, "missing"), args: [] });
    await expect(p.start()).rejects.toThrow("ENOENT");
    await p.stop();
  });

  it.each(["stopped", "killed"])(
    "is started only when the one before is gone, %s",
    async (how) => {
      const p = node(
        `${READY} process.stdin.on('data', () => console.log('bad')); ${SILENT}`,
        { stopMs: 100 },
      );
      await p.start();
      const pid = p.pid!;
      if (how === "stopped") void p.stop();
      else await expect(p.read(0, 1)).rejects.toThrow('answered "bad"');
      const started = p.start();
      await expect.poll(() => p.starts, { interval: 1 }).toBe(2);
      expect(alive(pid)).toBe(false);
      await started;
    },
  );

  it("is gone when stop() returns, after it was killed", async () => {
    const p = node(
      `${READY} process.stdin.on('data', () => console.log('bad'))`,
    );
    await p.start();
    const pid = p.pid!;
    await expect(p.read(0, 1)).rejects.toThrow('answered "bad"');
    await p.stop();
    expect(alive(pid)).toBe(false);
  });

  it("may close its input without taking Node with it", async () => {
    const p = node(`require('fs').closeSync(0); ${READY} ${SILENT}`, {
      commandMs: 100,
    });
    // Heard here, so that an error nobody listens to names this test.
    const uncaught: unknown[] = [];
    const hear = (error: unknown) => uncaught.push(error);
    process.on("uncaughtException", hear);
    try {
      await p.start();
      await expect(p.read(0, 1)).rejects.toThrow("no answer in 100 ms");
    } finally {
      process.off("uncaughtException", hear);
    }
    expect(uncaught).toEqual([]);
  });

  // In a Node of its own, which is allowed few files and uses them all up.
  it("rejects with no file descriptor free, and works with one again", () => {
    const source = pathToFileURL(
      join(import.meta.dirname, "..", "src", "program.ts"),
    );
    const script = `
      import { closeSync, openSync } from "node:fs";
      import { Program } from "${source.href}";
      const p = new Program({
        command: process.execPath,
        args: ["-e", "console.log('ready 100 10'); process.stdin.resume()"],
        retryMs: 0,
      });
      const held = [];
      try { for (;;) held.push(openSync("/dev/null", "r")); } catch {}
      await p.start().catch(() => console.log("rejected"));
      held.forEach((file) => closeSync(file));
      await p.start();
      console.log(p.state);
      await p.stop();
    `;
    const done = spawnSync(
      "sh",
      [
        "-c",
        'ulimit -n 64; exec "$0" "$@"',
        process.execPath,
        "--input-type=module",
        "-e",
        script,
      ],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect([done.status, done.stdout]).toEqual([0, "rejected\nready\n"]);
  });

  it("can be stopped while it starts, which is not a failure", async () => {
    const p = node(SILENT);
    const started = expect(p.start()).rejects.toThrow("stopped");
    await p.stop();
    await started;
    expect(p.failedRecently).toBe(false);
  });

  it("is killed when the end of its input does not end it", async () => {
    const p = node(`${READY} ${SILENT}`, { stopMs: 100 });
    await p.start();
    const pid = p.pid!;
    await p.stop();
    expect(alive(pid)).toBe(false);
  });
});
