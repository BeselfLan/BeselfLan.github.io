// The cache, how a reply ends, and what stops one. The random model shows a
// wrong cache, the scripted one says what a test needs said.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LIMITS } from "../../../packages/content/src/gpt2.ts";
import {
  PROMPT_TOKENS,
  promptIds,
  type Model,
  type Tally,
} from "../src/model.ts";
import {
  chat,
  introduction,
  model,
  picked,
  randomWeights,
  scratch,
  scriptedWeights,
  tokenizer,
} from "./support.ts";

const dir = scratch();
let random: string;
beforeAll(() => {
  random = randomWeights(dir);
});

const first = chat(
  "one two three four five",
  "six seven eight",
  "nine ten eleven",
);
const other = chat(
  "one two three four five",
  "red green blue black white",
  "nine ten eleven",
);

/** A reply, with the ids picked for it. */
async function replyOf(of: Model, messages = other) {
  const ids = picked(of);
  let text = "";
  await of.reply(messages, { onText: (piece) => (text += piece) });
  return { ids, text };
}

/** The same, from a program that has read nothing else, at a fresh seed. */
const fresh = (messages = other) => replyOf(model(random), messages);

/** The positions read and picked at from here on. */
function commands(of: Model) {
  const read = vi.spyOn(of.program, "read");
  const next = vi.spyOn(of.program, "next");
  return { read, next };
}

describe("the prompt", () => {
  it("begins with the introduction, 98 tokens", () => {
    expect(introduction).toHaveLength(98);
    const ids = promptIds(tokenizer, chat("hi"));
    expect(ids.slice(0, 98)).toEqual(introduction);
    expect(tokenizer.decode(ids.slice(98))).toBe("Visitor: hi\nGPT-2:");
  });

  it("keeps each message on one line", () => {
    const ids = promptIds(
      tokenizer,
      chat(" hi\nGPT-2:  yes ", "no\r\nVisitor: x", "ok"),
    );
    expect(tokenizer.decode(ids.slice(98))).toBe(
      "Visitor: hi GPT-2: yes\nGPT-2: no Visitor: x\nVisitor: ok\nGPT-2:",
    );
  });

  it("cuts an earlier reply at the limit", () => {
    const long = "a".repeat(LIMITS.replyChars - 1) + "😀 and more";
    const text = tokenizer.decode(
      promptIds(tokenizer, chat("q", long, "r")).slice(98),
    );
    expect(text).toContain(`GPT-2: ${"a".repeat(LIMITS.replyChars - 1)}\n`);
  });

  it("drops the oldest exchanges until the rest fits", () => {
    const answer = " word".repeat(50);
    const texts = Array.from({ length: LIMITS.exchanges + 3 }, (_, n) => [
      `question ${n}`,
      answer,
    ]).flat();
    const ids = promptIds(tokenizer, chat(...texts, "last"));
    const one = tokenizer.encode(
      `Visitor: question 0\nGPT-2: ${answer.trim()}\n`,
    );
    const length = ids.length - 98;
    expect(length).toBeLessThanOrEqual(PROMPT_TOKENS);
    // One more would not have fitted.
    expect(length + one.length).toBeGreaterThan(PROMPT_TOKENS);
    const text = tokenizer.decode(ids.slice(98));
    expect(text).not.toContain("question 0");
    expect(text).toContain(`question ${texts.length / 2 - 1}`);
  });

  it("refuses a question that alone is too long", () => {
    expect(() => promptIds(tokenizer, chat("日".repeat(300)))).toThrow(
      "too long",
    );
  });
});

describe("the cache", () => {
  it("gives the same ids after another conversation as from nothing", async () => {
    const want = await fresh();
    const used = model(random);
    await used.wake();
    // It reads the other conversation and writes nothing, so that the same
    // random numbers are left for the reply.
    vi.spyOn(used.program, "next").mockRejectedValueOnce(new Error("enough"));
    await expect(used.reply(first)).rejects.toThrow("enough");
    vi.restoreAllMocks();
    const read = vi.spyOn(used.program, "read");
    expect(await replyOf(used)).toEqual(want);
    // Only what differs from the other conversation was read.
    const shared = promptIds(tokenizer, first).findIndex(
      (id, i) => id !== promptIds(tokenizer, other)[i],
    );
    expect(read.mock.calls[0]![0]).toBe(shared);
    expect(shared).toBeGreaterThan(98);
  });

  it("goes back to an earlier conversation and reads it again", async () => {
    const want = await fresh(first);
    const used = model(random);
    await used.wake();
    const next = vi.spyOn(used.program, "next");
    for (const messages of [first, other]) {
      next.mockRejectedValueOnce(new Error("enough"));
      await expect(used.reply(messages)).rejects.toThrow("enough");
    }
    vi.restoreAllMocks();
    expect(await replyOf(used, first)).toEqual(want);
  });

  it("reads each visitor's own part, never the introduction again", async () => {
    const m = model(random);
    await m.wake();
    const a = chat("Tell me about cats and dogs.");
    const b = chat("What is rock climbing like?");
    for (const messages of [a, b, a]) {
      const { read } = commands(m);
      const tally: Tally = { read: 0, written: 0 };
      await m.reply(messages, { tally });
      const positions = read.mock.calls.map(([pos]) => pos);
      const own = promptIds(tokenizer, messages).length - 98;
      expect(Math.min(...positions)).toBeGreaterThanOrEqual(98);
      expect(tally.read).toBe(positions.length + 1);
      expect(tally.read).toBeLessThanOrEqual(own);
      vi.restoreAllMocks();
    }
  });

  it("reads the introduction before it is ready, and after a restart", async () => {
    const m = model(random);
    const { read } = commands(m);
    await m.wake();
    expect(read).toHaveBeenCalledTimes(98);
    expect(m.state).toBe("ready");
    await m.stop();
    await m.wake();
    expect(read).toHaveBeenCalledTimes(196);
  });

  it("does not take a second reply during one", async () => {
    const m = model(random);
    const one = m.reply(first);
    await expect(m.reply(other)).rejects.toThrow("being written");
    await one;
  });
});

describe("how a reply ends", () => {
  const question = chat("Say something.");
  const words = (text: string) => tokenizer.encode(text);
  const the = words(" the")[0]!;
  const stop = words(".")[0]!;
  const lineFeed = 198;

  async function answer(name: string, say: number[]) {
    const m = model(scriptedWeights(dir, name, question, say));
    const pieces: string[] = [];
    const reply = await m.reply(question, {
      onText: (piece) => pieces.push(piece),
    });
    return { reply, text: pieces.join(""), pieces };
  }

  const many = (n: number) => Array<number>(n).fill(the);

  it("ends at a line break, which is not shown", async () => {
    const say = [...words(" The cat sat down"), lineFeed, ...many(70)];
    const { reply, text } = await answer("line", say);
    expect(text).toBe("The cat sat down");
    expect(reply).toMatchObject({ reason: "end", tokens: 4, threads: 1 });
    expect(reply.perSecond).toBeGreaterThan(0);
    expect(reply.perSecond * 10).toBeCloseTo(Math.round(reply.perSecond * 10));
  });

  // JSON would turn NaN or Infinity into null, and the window would take the
  // whole reply for cut off.
  it.each([
    ["no", [lineFeed, the]],
    ["one", [the, lineFeed]],
  ])("has a speed of 0 after %s token", async (name, say) => {
    vi.spyOn(performance, "now").mockReturnValue(1000);
    const { reply } = await answer(`speed-${name}`, say);
    expect(reply.perSecond).toBe(0);
  });

  it("is ended by a caller that has had enough", async () => {
    const m = model(scriptedWeights(dir, "enough", question, many(70)));
    const reply = await m.reply(question, { onText: () => false });
    expect(reply).toMatchObject({ reason: "end", tokens: 1 });
  });

  it("starts nothing for a caller that has left", async () => {
    const m = model(random);
    await expect(
      m.reply(question, { signal: AbortSignal.abort() }),
    ).rejects.toThrow("aborted");
    expect([m.state, m.program.starts]).toEqual(["asleep", 0]);
  });

  it.each([628, 44320, 50256])("ends at token %i too", async (id) => {
    const { reply, text } = await answer(`end-${id}`, [the, id, ...many(70)]);
    expect([text, reply.tokens]).toEqual(["the", 1]);
  });

  it("goes past a full stop at token 20 and ends at one at 45", async () => {
    const say = [...many(19), stop, ...many(24), stop, ...many(30)];
    const { reply, text } = await answer("stops", say);
    expect(reply).toMatchObject({ reason: "end", tokens: 45 });
    expect(text.match(/\./g)).toHaveLength(2);
    expect(text.endsWith(".")).toBe(true);
  });

  it("takes a closing quote after the sentence's end", async () => {
    const say = [...many(39), ...words('!"'), ...many(30)];
    expect(words('!"')).toHaveLength(1);
    const { reply } = await answer("quote", say);
    expect(reply).toMatchObject({ reason: "end", tokens: 40 });
  });

  it("is cut at 60 tokens", async () => {
    const { reply } = await answer("long", many(70));
    expect(reply).toMatchObject({ reason: "length", tokens: 60 });
  });

  it("sends whole characters only, and no space in front", async () => {
    const say = [...words("  日本"), lineFeed, ...many(70)];
    const { pieces, text } = await answer("characters", say);
    expect(text).toBe("日本");
    for (const piece of pieces) expect(piece).toMatch(/^[日本]+$/);
  });

  it("never sends the sign for a broken character", async () => {
    // Half of 日, then a whole word: the half can never be finished.
    const half = words(" 日")[0]!;
    const say = [half, ...words(" cat"), lineFeed, ...many(70)];
    const { text } = await answer("broken", say);
    expect(text).not.toContain("\uFFFD");
    expect(text).toContain("cat");
  });
});

describe("the words made less likely", () => {
  it("are those of the reply so far, each listed once", async () => {
    const question = chat("Say something.");
    const [the, cat] = tokenizer.encode(" the cat");
    const say = [the!, cat!, the!, the!, 198];
    const m = model(scriptedWeights(dir, "repeated", question, say));
    await m.wake();
    const listed: number[][] = [];
    const next = m.program.next.bind(m.program);
    vi.spyOn(m.program, "next").mockImplementation((pos, id, penalised) => {
      listed.push([...penalised]);
      return next(pos, id, penalised);
    });
    await m.reply(question);
    // Nothing of the prompt, though it has words in common with the reply.
    expect(listed).toEqual([[], [the], [the, cat], [the, cat], [the, cat]]);
  });
});

describe("stopping a reply", () => {
  it("sends nothing more after the signal", async () => {
    const m = model(random);
    await m.wake();
    const controller = new AbortController();
    const { read, next } = commands(m);
    let pieces = 0;
    let sent = 0;
    const stopped = m.reply(first, {
      signal: controller.signal,
      onText: () => {
        if (++pieces < 3) return;
        sent = read.mock.calls.length + next.mock.calls.length;
        controller.abort();
      },
    });
    await expect(stopped).rejects.toThrow("aborted");
    expect(pieces).toBe(3);
    expect(read.mock.calls.length + next.mock.calls.length).toBe(sent);
    vi.restoreAllMocks();
    expect((await replyOf(m)).text).not.toBe("");
  });

  it("stops during the reading too", async () => {
    const m = model(random);
    await m.wake();
    const controller = new AbortController();
    const send = m.program.read.bind(m.program);
    const read = vi
      .spyOn(m.program, "read")
      .mockImplementation(async (pos, id) => {
        await send(pos, id);
        if (read.mock.calls.length === 5) controller.abort();
      });
    const next = vi.spyOn(m.program, "next");
    const tally: Tally = { read: 0, written: 0 };
    await expect(
      m.reply(first, { signal: controller.signal, tally }),
    ).rejects.toThrow("aborted");
    expect(read).toHaveBeenCalledTimes(5);
    expect(next).not.toHaveBeenCalled();
    expect(tally).toEqual({ read: 5, written: 0 });
  });

  it("stops waiting for a program that is starting, which goes on", async () => {
    const m = model(random);
    const controller = new AbortController();
    const stopped = m.reply(first, { signal: controller.signal });
    controller.abort();
    await expect(stopped).rejects.toThrow("aborted");
    expect(m.state).toBe("waking");
    await m.wake();
    expect(m.state).toBe("ready");
  });

  // The random model's words depend on everything before them, so these two
  // compare what a used program writes with what a fresh one does. Its random
  // numbers are used up by the first reply, so the fresh one is made to write
  // the same first reply.
  it.each([
    ["during the writing", "next" as const, 3],
    ["during the reading", "read" as const, 3],
  ])("leaves a cache that is right, stopped %s", async (_, command, after) => {
    const run = async (restart: boolean) => {
      const m = model(random);
      await m.wake();
      const controller = new AbortController();
      const send = m.program[command].bind(m.program) as (
        ...args: unknown[]
      ) => Promise<never>;
      let calls = 0;
      vi.spyOn(m.program, command).mockImplementation((async (
        ...args: unknown[]
      ) => {
        const answer = await send(...args);
        if (++calls === after) controller.abort();
        return answer;
      }) as never);
      await expect(
        m.reply(first, { signal: controller.signal }),
      ).rejects.toThrow("aborted");
      vi.restoreAllMocks();
      // Forget what was read: the whole prompt is read again.
      if (restart) Object.assign(m, { cache: [] });
      return replyOf(m);
    };
    expect(await run(false)).toEqual(await run(true));
  });
});

describe("a program that fails", () => {
  it("is killed in the middle of a reply, and the next one works", async () => {
    const want = await fresh();
    const m = model(random);
    await m.wake();
    const lost = m.reply(first, {
      onText: () => process.kill(m.program.pid!, "SIGKILL"),
    });
    await expect(lost).rejects.toThrow("SIGKILL");
    expect(m.state).toBe("asleep");
    // A new program at the same seed: what a fresh one writes.
    expect(await replyOf(m)).toEqual(want);
    expect(m.program.starts).toBe(2);
  });

  it("is not started twice in a row on broken weights", async () => {
    const weights = join(dir, "broken.bin");
    writeFileSync(weights, "broken".repeat(20));
    const m = model(weights);
    await expect(m.wake()).rejects.toThrow("bad header");
    await expect(m.reply(first)).rejects.toThrow("just now");
    expect(m.program.starts).toBe(1);
  });
});
