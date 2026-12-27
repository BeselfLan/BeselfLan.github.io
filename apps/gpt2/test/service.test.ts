// The service with the real program and a scripted model: what a visitor gets
// from end to end, a crash and the idle stop.
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { writeScriptedModel } from "../scripts/tiny-model.ts";
import { createApp, IDLE_MS } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { ask, events, serve, textOf, until, wake } from "./http.ts";
import { model, scratch, tokenizer } from "./support.ts";

const dir = scratch();
const weights = join(dir, "cats.bin");
// Says "cat" for ever, so a reply is cut at 60 tokens. 128 channels make it
// slow enough for a visitor to leave half way.
beforeAll(() =>
  writeScriptedModel(weights, tokenizer.encode(" cat"), { width: 128 }),
);
afterEach(() => {
  vi.useRealTimers();
});

async function service() {
  const gpt2 = model(weights);
  const log: string[] = [];
  const config = loadConfig({
    PORT: "1",
    GPT2_WEIGHTS: weights,
    GPT2_PROGRAM: "p",
  });
  const logStream = { write: (line: string) => log.push(line) };
  const url = await serve(createApp({ config, model: gpt2, logStream }));
  const lines = () =>
    log.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { url, gpt2, lines };
}

const sixty = Array<string>(60).fill("cat").join(" ");

describe("the service", () => {
  it("answers over HTTP from asleep", async () => {
    const { url } = await service();
    const { body } = await ask(url, "hi").done;
    expect(textOf(body)).toBe(sixty);
    expect(events(body)[0]).toEqual(["state", { state: "waking" }]);
    const [name, done] = events(body).at(-1)!;
    expect(name).toBe("done");
    expect(done).toMatchObject({ reason: "length", tokens: 60, threads: 1 });
  });

  it("stops writing for a visitor who leaves", async () => {
    const { url, lines } = await service();
    await wake(url).done;
    const first = ask(url, "hi");
    await until(() => textOf(first.body()) !== "");
    first.leave();
    const second = await ask(url, "ho").done;
    expect(textOf(second.body)).toBe(sixty);
    expect(lines()[0]).toMatchObject({ ended: "left" });
    expect(lines()[0]!.written).toBeLessThan(60);
  });

  it("cuts a stream off when the program dies, and then goes on", async () => {
    const { url, gpt2, lines } = await service();
    await wake(url).done;
    const lost = ask(url, "hi");
    await until(() => textOf(lost.body()) !== "");
    process.kill(gpt2.program.pid!, "SIGKILL");
    const { body } = await lost.done;
    expect(events(body).some(([name]) => name === "done")).toBe(false);
    expect(lines()[0]).toMatchObject({ ended: "failed" });
    expect(textOf((await ask(url, "ho").done).body)).toBe(sixty);
  });

  it("gives the memory back when idle, and starts again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { url, gpt2 } = await service();
    await wake(url).done;
    const pid = gpt2.program.pid!;
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(gpt2.state).toBe("asleep");
    await gpt2.stop();
    expect(() => process.kill(pid, 0)).toThrow("ESRCH");
    await wake(url).done;
    expect([gpt2.state, gpt2.program.starts]).toEqual(["ready", 2]);
  });
});
