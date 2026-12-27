// scripts/record.ts, run as `npm run record` runs it.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SUGGESTIONS,
  type Recordings,
} from "../../../packages/content/src/gpt2.ts";
import { writeScriptedModel } from "../scripts/tiny-model.ts";
import { CHAT } from "./build.ts";
import { scratch, tokenizer } from "./support.ts";

const dir = scratch();

describe("npm run record", () => {
  it("answers the three suggestions and prints the window's JSON", () => {
    const weights = join(dir, "cats.bin");
    writeScriptedModel(weights, tokenizer.encode(" cat"));
    const done = spawnSync(
      process.execPath,
      [join(import.meta.dirname, "../scripts/record.ts"), "--seed", "5"],
      {
        encoding: "utf8",
        env: { ...process.env, GPT2_PROGRAM: CHAT, GPT2_WEIGHTS: weights },
      },
    );
    const { date, seed, replies } = JSON.parse(done.stdout) as Recordings;
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(seed).toBe(5);
    expect(replies.map((r) => r.question)).toEqual([...SUGGESTIONS]);
    for (const reply of replies) {
      expect(reply.text.split(" ")).toHaveLength(60);
      expect(Object.keys(reply).sort()).toEqual([
        "perSecond",
        "question",
        "text",
        "threads",
        "tokens",
      ]);
    }
  });
});
