// Tiny models in a folder of their own, and the model that runs on them.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, vi } from "vitest";
import type { ChatMessage } from "../../../packages/content/src/gpt2.ts";
import { writeRandomModel, writeScriptedModel } from "../scripts/tiny-model.ts";
import { INTRODUCTION, Model, promptIds } from "../src/model.ts";
import { loadTokenizer } from "../src/tokenizer.ts";
import { CHAT } from "./build.ts";

export const tokenizer = loadTokenizer();
export const introduction = tokenizer.encode(INTRODUCTION);

export function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "gpt2-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function chat(...texts: string[]): ChatMessage[] {
  return texts.map((text, i) => ({ from: i % 2 ? "gpt2" : "visitor", text }));
}

export function randomWeights(dir: string): string {
  const path = join(dir, "random.bin");
  writeRandomModel(path);
  return path;
}

/** A model that answers `messages` with `say`, at temperature 0.8 too. */
export function scriptedWeights(
  dir: string,
  name: string,
  messages: ChatMessage[],
  say: readonly number[],
): string {
  const path = join(dir, `${name}.bin`);
  const start = promptIds(tokenizer, messages).length;
  writeScriptedModel(path, say, { start, width: 64 });
  return path;
}

const models: Model[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(models.splice(0).map((model) => model.stop()));
});

/** Stopped after the test. The same seed picks the same words. */
export function model(weights: string): Model {
  const made = new Model({ program: CHAT, weights, seed: 1, tokenizer });
  models.push(made);
  return made;
}

/** The ids the program picks from here on. */
export function picked(of: Model): number[] {
  const ids: number[] = [];
  const next = of.program.next.bind(of.program);
  vi.spyOn(of.program, "next").mockImplementation(async (...args) => {
    const id = await next(...args);
    ids.push(id);
    return id;
  });
  return ids;
}
