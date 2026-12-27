// cpp/chat.cpp by itself: the lines it takes and what it answers.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { writeScriptedModel } from "../scripts/tiny-model.ts";
import { CHAT } from "./build.ts";
import { scratch } from "./support.ts";

const dir = scratch();
const weights = join(dir, "scripted.bin");

// Says token 1000 first, at whatever position it is asked.
beforeAll(() => writeScriptedModel(weights, [1000]));

function run(lines: string[], { penalty = 1, temperature = 0 } = {}) {
  const done = spawnSync(
    CHAT,
    [weights, temperature, 40, penalty, 1].map(String),
    { input: lines.map((l) => `${l}\n`).join(""), encoding: "utf8" },
  );
  return { status: done.status, lines: done.stdout.trimEnd().split("\n") };
}

describe("the chat program", () => {
  it("says it is ready after the line the owner's load prints", () => {
    const { status, lines } = run([]);
    expect(lines[0]).toMatch(/^loaded /);
    expect(lines.slice(1)).toEqual(["ready 50257 1024"]);
    // The end of its input ends it.
    expect(status).toBe(0);
  });

  it("reads a token, and reads one and picks the next", () => {
    expect(run(["read 0 5", "next 1 5"]).lines.slice(2)).toEqual([
      "ok",
      "1000",
    ]);
  });

  it("makes the listed ids less likely", () => {
    const [, , without, listed] = run(["next 0 5", "next 0 5 1000"], {
      penalty: 100,
    }).lines;
    expect(without).toBe("1000");
    expect(listed).not.toBe("1000");
  });

  it.each([
    "next 1024 5",
    "next -1 5",
    "next 0 50257",
    "next 0 -1",
    "next 0 5 50257",
    "next 0 5 -1",
    "next 0 5 six",
    "read 0",
    "read 0 5 6",
    "read 0 5x",
    "write 0 5",
    "",
  ])("answers %j with bad, and goes on", (line) => {
    expect(run([line, "read 0 5"]).lines.slice(2)).toEqual(["bad", "ok"]);
  });

  it("exits on a file that is not a model", () => {
    const done = spawnSync(CHAT, [CHAT, "0", "40", "1", "1"], {
      encoding: "utf8",
    });
    expect(done.status).toBe(1);
    expect(done.stderr).toContain("bad header");
  });
});
