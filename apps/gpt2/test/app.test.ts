// The service over HTTP, with a stand-in for GPT-2: what it refuses, what a
// stream says, who waits, the limits and what is logged.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CHAT_PATH,
  WAKE_PATH,
  LIMITS,
  type ChatMessage,
} from "../../../packages/content/src/gpt2.ts";
import { createApp, IDLE_MS, REPLIES_PER_DAY } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import {
  ask,
  events,
  post,
  serve,
  textOf,
  until,
  wake,
  type Visit,
} from "./http.ts";
import { StandIn, type Writing } from "./stand-in.ts";
import { chat } from "./support.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function setup(env: Record<string, string> = {}) {
  const model = new StandIn();
  const log: string[] = [];
  const clock = { now: Date.UTC(2026, 11, 27, 23) };
  const config = loadConfig({
    PORT: "1",
    GPT2_WEIGHTS: "w",
    GPT2_PROGRAM: "p",
    ...env,
  });
  const app = createApp({
    config,
    model,
    now: () => clock.now,
    logStream: { write: (line) => log.push(line) },
  });
  const url = await serve(app);
  /** The reply that is being written, once it has started. */
  const writing = async (n = 0): Promise<Writing> => {
    await until(() => model.replies.length > n);
    return model.replies[n]!;
  };
  const lines = () =>
    log.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { url, model, log, lines, clock, writing };
}

const codeOf = (body: string) =>
  (JSON.parse(body) as { error: { code: string } }).error.code;

async function refused(visit: { done: Promise<{ body: string }> }) {
  return codeOf((await visit.done).body);
}

const messages = (...texts: string[]) =>
  JSON.stringify({ messages: chat(...texts) });

describe("a refusal", () => {
  const turns = Array.from({ length: 13 }, (_, i) => `number ${i}`);

  it.each([
    ["over 32 kB", "x".repeat(33_000), 413, "payload_too_large"],
    ["not JSON", "{", 400, "bad_request"],
    ["nothing", "", 400, "bad_request"],
    ["no message", messages(), 400, "bad_request"],
    ["13 messages", messages(...turns), 400, "bad_request"],
    ["gpt2 last", messages("hi", "ho"), 400, "bad_request"],
    [
      "two visitors in a row",
      JSON.stringify({
        messages: [0, 1, 2].map(() => ({ from: "visitor", text: "hi" })),
      }),
      400,
      "bad_request",
    ],
    ["only spaces", messages(" \n "), 400, "bad_request"],
    ["201 characters", messages("a ".repeat(100) + "a"), 400, "too_long"],
    ["40 emoji, 80 tokens", messages("😀".repeat(40)), 400, "too_long"],
    [
      "too long and off topic",
      messages("jews " + "a ".repeat(100)),
      400,
      "too_long",
    ],
    ["the owner", messages("Who made you?"), 400, "owner"],
    ["the owner and a topic", messages("beself jews"), 400, "owner"],
    ["a topic", messages("jews"), 400, "topic"],
    ["a topic said earlier", messages("jews", "no", "hi"), 400, "topic"],
    [
      "a topic before a question about the owner",
      messages("jews", "no", "Who made you?"),
      400,
      "owner",
    ],
    ["a topic GPT-2 is said to say", messages("a", "jews", "b"), 400, "topic"],
  ])("of %s", async (_, body, status, code) => {
    const { url, model } = await setup();
    const answer = await post(url + CHAT_PATH, body).done;
    expect([answer.status, codeOf(answer.body)]).toEqual([status, code]);
    expect(answer.headers["content-type"]).toContain("application/json");
    expect(model.replies).toHaveLength(0);
  });

  it("is not met by a long reply of GPT-2's own", async () => {
    const { url, model } = await setup();
    model.auto = "Yes.";
    // Nor by what comes after the part that GPT-2 will read.
    const long = `${"word ".repeat(100)} jews`;
    expect((await ask(url, chat("a", long, "b")).done).status).toBe(200);
    // Spaces do not push a word out of that part.
    const spaced = `${" ".repeat(500)}jews`;
    expect(await refused(ask(url, chat("a", spaced, "b")))).toBe("topic");
  });

  it("is unavailable after a failed start", async () => {
    const { url, model } = await setup();
    model.failedRecently = true;
    const answer = await ask(url, "hi").done;
    expect([answer.status, codeOf(answer.body)]).toEqual([503, "unavailable"]);
    const woken = await wake(url).done;
    expect([woken.status, codeOf(woken.body)]).toEqual([503, "unavailable"]);
  });
});

describe("waking and health", () => {
  it("wakes GPT-2, and health never does", async () => {
    const { url, model } = await setup();
    model.state = "asleep";
    const health = () => fetch(`${url}/health`).then((r) => r.json());
    expect(await health()).toEqual({ ok: true, state: "asleep" });
    expect(model.state).toBe("asleep");
    const answer = await wake(url).done;
    expect([answer.status, answer.body]).toEqual([200, '{"state":"ready"}']);
    expect(await health()).toEqual({ ok: true, state: "ready" });
  });
});

describe("a wake that fails", () => {
  it("is logged once however often it is asked, and again after a success", async () => {
    const { url, model, lines } = await setup();
    model.failedRecently = true;
    for (let i = 0; i < 3; i++) await wake(url).done;
    expect(lines().map((l) => l.msg)).toEqual(["bad header"]);
    model.failedRecently = false;
    await wake(url).done;
    model.failedRecently = true;
    await wake(url).done;
    expect(lines()).toHaveLength(2);
  });
});

describe("a stream", () => {
  it("says what happens, piece by piece, and nothing on the way", async () => {
    const { url, model, writing } = await setup();
    model.state = "asleep";
    const visit = ask(url, "hi");
    const reply = await writing();
    for (const piece of ["The", " cat", " sat"]) reply.write(piece);
    reply.write(" down");
    // Two words are held back.
    await until(() => textOf(visit.body()) === "The");
    reply.write(" now.");
    await until(() => textOf(visit.body()) === "The cat");
    reply.end();
    const { status, headers, body } = await visit.done;
    expect(status).toBe(200);
    expect(headers).toMatchObject({
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    });
    expect(headers).not.toHaveProperty("x-powered-by");
    expect(textOf(body)).toBe("The cat sat down now.");
    expect(events(body).filter(([name]) => name !== "text")).toEqual([
      ["state", { state: "waking" }],
      ["state", { state: "writing" }],
      ["done", { reason: "end", tokens: 5, perSecond: 1, threads: 1 }],
    ]);
  });

  it("holds a word back until it is whole", async () => {
    const { url, writing } = await setup();
    const visit = ask(url, "hi");
    const reply = await writing();
    for (const piece of ["a", " cock", "roach", " ran"]) reply.write(piece);
    reply.end();
    const { body } = await visit.done;
    expect(textOf(body)).toBe("a cockroach ran");
    expect(events(body).at(-1)![1]).toMatchObject({ reason: "end" });
  });

  it.each([
    ["a rule is met", ["please", " kill", " yourself", " now"]],
    ["the last word meets one", ["please", " kill", " yourself"]],
    ["there is no text", []],
  ])("is withheld when %s", async (_, pieces) => {
    const { url, writing } = await setup();
    const visit = ask(url, "hi");
    const reply = await writing();
    for (const piece of pieces) reply.write(piece);
    reply.end();
    const { body } = await visit.done;
    expect(body).not.toContain("kill");
    expect(events(body).at(-1)![1]).toMatchObject({ reason: "withheld" });
  });

  it("is never silent for long", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { url, writing } = await setup();
    const visit = ask(url, "hi");
    const reply = await writing();
    await until(() => visit.body().includes("writing"));
    const beats = () => visit.body().match(/^:\n\n/gm)?.length ?? 0;
    const pass = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      // Time for what was written to arrive.
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    };
    await pass(LIMITS.heartbeatMs - 1);
    expect(beats()).toBe(0);
    await pass(1);
    expect(beats()).toBe(1);
    await pass(LIMITS.heartbeatMs - 1);
    reply.write("a b c ");
    await pass(LIMITS.heartbeatMs - 1);
    // What was sent put the next one off.
    expect(beats()).toBe(1);
    await pass(1);
    expect(beats()).toBe(2);
    reply.end();
    await visit.done;
  });
});

describe("the line", () => {
  const states = (body: string) =>
    events(body).flatMap(([name, data]) =>
      name === "state" ? [(data as { state: string }).state] : [],
    );

  it("has one writing and three waiting, in the order they came", async () => {
    const { url, model, writing } = await setup();
    const visits: Visit[] = [];
    for (let i = 0; i < 4; i++) {
      visits.push(ask(url, `number ${i}`));
      await until(() => visits[i]!.body().includes("state"));
    }
    const fifth = await ask(url, "number 4").done;
    expect([fifth.status, codeOf(fifth.body)]).toEqual([503, "busy"]);

    // One leaves the line, and the place is free as soon as that is seen.
    visits[2]!.leave();
    let sixth: Visit;
    do {
      sixth = ask(url, "number 5");
      await until(() => sixth.body() !== "");
    } while (sixth.body().startsWith("{"));
    for (let n = 0; n < 4; n++) {
      const reply = await writing(n);
      reply.write("Yes.");
      reply.end();
    }
    await sixth.done;
    expect(model.replies.map((r) => r.messages[0]!.text)).toEqual(
      [0, 1, 3, 5].map((i) => `number ${i}`),
    );
    expect(states((await visits[0]!.done).body)).toEqual(["writing"]);
    for (const visit of [visits[1]!, visits[3]!, sixth]) {
      expect(states((await visit.done).body)).toEqual(["waiting", "writing"]);
    }
  });

  it("moves on when the one writing leaves", async () => {
    const { url, lines, writing } = await setup();
    const first = ask(url, "one");
    (await writing()).write("a b ");
    const second = ask(url, "two");
    await until(() => second.body().includes("waiting"));
    first.leave();
    (await writing(1)).end();
    await second.done;
    await until(() => lines().length === 2);
    expect(lines()[0]).toMatchObject({ ended: "left", read: 7, written: 1 });
  });

  it("goes on after a reply that fails, whose stream just ends", async () => {
    const { url, lines, writing } = await setup();
    const first = ask(url, "one");
    const reply = await writing();
    reply.fail(new Error("the program ended (SIGKILL)"));
    const { body } = await first.done;
    expect(events(body).map(([name]) => name)).toEqual(["state"]);
    expect(lines()[0]).toMatchObject({
      ended: "failed",
      failure: "the program ended (SIGKILL)",
    });
    ask(url, "two");
    (await writing(1)).end();
  });
});

describe("the limits", () => {
  it("take 30 messages an hour from one address", async () => {
    const { url, model } = await setup({ ADDRESS_HEADER: "cf-connecting-ip" });
    model.auto = "Yes.";
    const send = async (headers: Record<string, string>, text = "hi") => {
      const answer = await ask(url, text, headers).done;
      return answer.status === 200 ? 200 : codeOf(answer.body);
    };
    const from = (address: string) => ({ "cf-connecting-ip": address });
    // What is refused for itself does not count.
    expect(await send(from("203.0.113.5"), "jews")).toBe("topic");
    for (let i = 0; i < LIMITS.messagesPerHour; i++) {
      expect(await send(from("203.0.113.5"))).toBe(200);
    }
    const last = await ask(url, "hi", from("203.0.113.5")).done;
    expect([last.status, codeOf(last.body)]).toEqual([429, "too_many"]);
    expect(await send(from("203.0.113.6"))).toBe(200);
    // X-Forwarded-For is not read, and rubbish is not an address: both count
    // as the connection's.
    for (let i = 0; i < LIMITS.messagesPerHour; i++) {
      await send({ "x-forwarded-for": `198.51.100.${i}` });
    }
    expect(await send(from("rubbish"))).toBe("too_many");
  });

  it("still count a reply the visitor stopped, or Stop would lift them", async () => {
    const { url, lines, writing } = await setup();
    for (let i = 0; i < LIMITS.messagesPerHour; i++) {
      const visit = ask(url, "hi");
      await writing(i);
      visit.leave();
      await until(() => lines().length > i);
    }
    expect(await refused(ask(url, "hi"))).toBe("too_many");
  });

  it("count an IPv6 household once", async () => {
    const { url, model } = await setup({ ADDRESS_HEADER: "x-address" });
    model.auto = "Yes.";
    for (let i = 0; i < LIMITS.messagesPerHour; i++) {
      await ask(url, "hi", { "x-address": "2001:db8:1:2::1" }).done;
    }
    const other = { "x-address": "2001:db8:1:2:ffff::9" };
    expect(await refused(ask(url, "hi", other))).toBe("too_many");
  });

  it("take 2,000 replies a day from all", { timeout: 30_000 }, async () => {
    const { url, model, clock, lines, writing } = await setup({
      ADDRESS_HEADER: "x-address",
    });
    model.auto = "Yes.";
    const from = (n: number) => ({ "x-address": `10.${n >> 8}.${n & 255}.1` });
    const send = (n: number) => ask(url, "hi", from(n)).done;
    // All but the last, four at a time: more would be "busy".
    const most = REPLIES_PER_DAY - 1;
    for (let n = 0; n < most; n += 4) {
      const four = [n, n + 1, n + 2, n + 3].filter((i) => i < most);
      const answers = await Promise.all(four.map(send));
      expect(answers.every((a) => a.status === 200)).toBe(true);
    }
    // One leaves while GPT-2 has written nothing, one leaves the line.
    model.auto = undefined;
    const first = ask(url, "hi", from(3000));
    await writing(most);
    const second = ask(url, "hi", from(3001));
    await until(() => second.body().includes("waiting"));
    second.leave();
    await until(() => lines().length === most + 1);
    first.leave();
    await until(() => lines().length === most + 2);
    // Neither was counted, so one more is taken. It is stopped after a word,
    // and that one counts.
    const last = ask(url, "hi", from(most));
    (await writing(most + 1)).write("a ");
    last.leave();
    await until(() => lines().length === most + 3);
    model.auto = "Yes.";
    const over = await send(REPLIES_PER_DAY);
    expect([over.status, codeOf(over.body)]).toEqual([503, "daily_limit"]);
    clock.now += 2 * 60 * 60 * 1000;
    expect((await send(REPLIES_PER_DAY)).status).toBe(200);
  });
});

describe("the idle stop", () => {
  it("counts from the end of a wake or a reply, not during one", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { url, model, writing } = await setup();
    await wake(url).done;
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    const visit = ask(url, "hi");
    const reply = await writing();
    const second = ask(url, "ho");
    await until(() => second.body().includes("waiting"));
    // The wake's ten minutes pass while one writes and one waits.
    await vi.advanceTimersByTimeAsync(2 * IDLE_MS);
    expect(model.stops).toBe(0);
    reply.end();
    await visit.done;
    (await writing(1)).end();
    await second.done;
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(model.stops).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(model.stops).toBe(1);
    // Asleep, there is nothing to stop.
    await vi.advanceTimersByTimeAsync(2 * IDLE_MS);
    expect(model.stops).toBe(1);
  });
});

describe("the log", () => {
  it("has one line a reply, and nothing a visitor wrote or is", async () => {
    const consoles = (["log", "info", "warn", "error"] as const).map((name) =>
      vi.spyOn(console, name),
    );
    const { url, model, log, lines, writing } = await setup({
      ADDRESS_HEADER: "x-address",
    });
    const marker = "zyxxyq";
    const headers = { "x-address": "203.0.113.9", "x-marker": marker };
    const said: ChatMessage[] = chat(`${marker} hello`);

    const normal = ask(url, said, headers);
    (await writing(0)).end();
    await normal.done;
    await ask(url, `${marker} jews`, headers).done;
    await post(url + CHAT_PATH, `{"messages": ${marker}`, headers).done;
    await post(url + CHAT_PATH, marker.repeat(6_000), headers).done;
    const crashed = ask(url, said, headers);
    (await writing(1)).fail(new Error("no answer in 100 ms"));
    await crashed.done;
    model.auto = "Yes.";
    await ask(url, said, headers).done;
    // A start that fails is logged with its cause, and only that.
    model.failedRecently = true;
    await post(url + WAKE_PATH, marker, headers).done;

    await until(() => lines().length === 4);
    expect(lines().map((l) => [l.msg, l.ended])).toEqual([
      ["reply", "withheld"],
      ["reply", "failed"],
      ["reply", "end"],
      ["bad header", undefined],
    ]);
    const everything = [
      ...log,
      ...consoles.flatMap((spy) => spy.mock.calls.flat().map(String)),
    ].join("\n");
    expect(everything).not.toContain(marker);
    expect(everything).not.toContain("203.0.113.9");
    expect(everything).not.toContain("127.0.0.1");
    expect(Object.keys(lines()[2]!)).toEqual(
      expect.arrayContaining(["ended", "read", "written", "ms"]),
    );
  });
});
