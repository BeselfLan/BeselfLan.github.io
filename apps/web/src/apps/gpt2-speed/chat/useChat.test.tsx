import { act, renderHook } from "@testing-library/react";
import { ReadableStream as NodeStream } from "node:stream/web";
import { StrictMode, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHAT_PATH, LIMITS, WAKE_PATH } from "@beself/content/gpt2";
import { statusOf } from "./conversation";
import { useChat } from "./useChat";

// jsdom has no ReadableStream; Node's own is the same thing.
const Readable = NodeStream as unknown as typeof ReadableStream;

// The hook against a stand-in backend: each request waits until the test
// answers it, and ends as fetch does when it is aborted.

interface Call {
  url: string;
  init: RequestInit;
  signal: AbortSignal;
  answer(body: BodyInit | null, init?: ResponseInit): Promise<void>;
  /** Answers with an event stream, which the test then writes. */
  stream(): Promise<{
    write(text: string): Promise<void>;
    end(): Promise<void>;
  }>;
}

let calls: Call[];

/** Lets promises and the hook's updates run, and `ms` pass. */
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit) => {
      const signal = init.signal as AbortSignal;
      return new Promise<Response>((resolve, reject) => {
        let body: ReadableStreamDefaultController<Uint8Array> | null = null;
        signal.addEventListener("abort", () => {
          const reason = new DOMException("aborted", "AbortError");
          body?.error(reason);
          reject(reason);
        });
        const answer: Call["answer"] = async (content, options) => {
          resolve(new Response(content, options));
          await pass();
        };
        calls.push({
          url,
          init,
          signal,
          answer,
          async stream() {
            const readable = new Readable<Uint8Array>({
              start(controller) {
                body = controller;
              },
            });
            await answer(readable, {
              headers: {
                "Content-Type": "text/event-stream; charset=utf-8",
              },
            });
            return {
              async write(text) {
                body?.enqueue(new TextEncoder().encode(text));
                await pass();
              },
              async end() {
                body?.close();
                await pass();
              },
            };
          },
        });
      });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const event = (name: string, data: unknown) =>
  `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
const DONE = { reason: "end", tokens: 2, perSecond: 27, threads: 1 };

function mount() {
  const view = renderHook(() => useChat());
  const chat = () => view.result.current;
  return {
    ...view,
    chat,
    state: () => chat().state,
    status: () => statusOf(chat().state),
    rows: () => chat().state.rows,
    run: (action: () => void) =>
      act(async () => {
        action();
        await vi.advanceTimersByTimeAsync(0);
      }),
  };
}

/** A hook with GPT-2 awake and one message on its way. */
async function asked(message = "hello") {
  const hook = mount();
  await hook.run(() => void hook.chat().wake());
  await calls[0].answer('{"state":"ready"}');
  await hook.run(() => hook.chat().type(message));
  await hook.run(() => hook.chat().send());
  return hook;
}

describe("wake", () => {
  it("posts once, and ready ends the waking", async () => {
    const hook = mount();
    expect(hook.status()).toBe("waking");
    await hook.run(() => void hook.chat().wake());
    expect(calls.map((c) => [c.url, c.init.method])).toEqual([
      [WAKE_PATH, "POST"],
    ]);
    await calls[0].answer('{"state":"ready"}');
    expect(hook.state().backend).toBe("ready");
    expect(hook.status()).toBeNull();
  });

  it.each([
    ["a 405 from GitHub Pages", "", { status: 405 }],
    ["an HTML page", "<!doctype html>", { status: 200 }],
    ["another JSON", '{"state":"asleep"}', { status: 200 }],
    [
      "unavailable",
      '{"error":{"code":"unavailable","message":""}}',
      { status: 503 },
    ],
  ])("takes %s for no backend", async (_, body, init) => {
    const hook = mount();
    await hook.run(() => void hook.chat().wake());
    await calls[0].answer(body, init);
    expect(hook.status()).toBe("offline");
  });

  it("gives up after a long silence", async () => {
    const hook = mount();
    await hook.run(() => void hook.chat().wake());
    await pass(LIMITS.silenceMs - 1);
    expect(hook.status()).toBe("waking");
    await pass(1);
    expect(calls[0].signal.aborted).toBe(true);
    expect(hook.status()).toBe("offline");
  });

  it("aborted by Strict Mode's second run is not no backend", async () => {
    const view = renderHook(
      () => {
        const chat = useChat();
        const { wake } = chat;
        useEffect(() => void wake(), [wake]);
        return chat;
      },
      { wrapper: StrictMode },
    );
    await pass();
    expect(calls.map((c) => c.signal.aborted)).toEqual([true, false]);
    expect(view.result.current.state.backend).toBe("waking");
    await calls[1].answer('{"state":"ready"}');
    expect(view.result.current.state.backend).toBe("ready");
  });
});

describe("send", () => {
  it("posts the messages as JSON and shows the reply as it comes", async () => {
    const hook = await asked("hello");
    expect(calls[1].url).toBe(CHAT_PATH);
    expect(calls[1].init.method).toBe("POST");
    expect(calls[1].init.headers).toEqual({
      "Content-Type": "application/json",
    });
    expect(JSON.parse(calls[1].init.body as string)).toEqual({
      messages: [{ from: "visitor", text: "hello" }],
    });
    expect(hook.state().draft).toBe("");

    const reply = await calls[1].stream();
    await reply.write(event("state", { state: "waiting" }));
    expect(hook.status()).toBe("waiting");
    await reply.write(event("text", { text: "Hi" }));
    expect(hook.rows()[1]).toMatchObject({ text: "Hi", mark: "writing" });
    await reply.write(event("done", DONE));
    expect(hook.rows()[1]).toMatchObject({ text: "Hi", mark: "end" });
    expect(hook.status()).toBeNull();

    await hook.run(() => hook.chat().send("again"));
    expect(JSON.parse(calls[2].init.body as string)).toEqual({
      messages: [
        { from: "visitor", text: "hello" },
        { from: "gpt2", text: "Hi" },
        { from: "visitor", text: "again" },
      ],
    });
  });

  it("sends once when called twice before a render", async () => {
    const hook = mount();
    await hook.run(() => {
      void hook.chat().send("one");
      void hook.chat().send("two");
    });
    expect(calls).toHaveLength(1);
    expect(hook.rows()).toHaveLength(2);
  });

  it.each([
    ["a refusal", 429, '{"error":{"code":"too_many"}}', "too_many"],
    ["a busy service", 503, '{"error":{"code":"busy"}}', "busy"],
    ["a code it does not know", 400, '{"error":{"code":"new"}}', "offline"],
    ["a name from Object", 400, '{"error":{"code":"toString"}}', "offline"],
    ["a body it cannot read", 502, "<html>", "offline"],
    ["an HTML page", 200, "<!doctype html>", "offline"],
  ])("reads %s by its code", async (_, status, body, expected) => {
    const hook = await asked();
    await calls[1].answer(body, { status });
    expect(hook.status()).toBe(expected);
    expect(hook.rows()).toEqual([]);
    expect(hook.state().draft).toBe("hello");
  });

  it("is cut off when the request fails", async () => {
    const hook = mount();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("no network"))),
    );
    await hook.run(() => hook.chat().send("hello"));
    expect(hook.status()).toBe("cut");
  });

  it("is cut off when the stream ends without done", async () => {
    const hook = await asked();
    const reply = await calls[1].stream();
    await reply.write(event("text", { text: "Hi" }));
    await reply.end();
    expect(hook.status()).toBe("cut");
    expect(hook.rows()[1]).toMatchObject({ text: "Hi", mark: "cut" });
  });
});

describe("silence", () => {
  it("of 30 s cuts a reply", async () => {
    expect(LIMITS.silenceMs).toBe(30_000);
    const hook = await asked();
    const reply = await calls[1].stream();
    await reply.write(event("text", { text: "Hi" }));
    await pass(29_999);
    expect(hook.status()).toBe("writing");
    await pass(1);
    expect(calls[1].signal.aborted).toBe(true);
    expect(hook.status()).toBe("cut");
  });

  it("is prevented by a heartbeat at 29 s", async () => {
    const hook = await asked();
    const reply = await calls[1].stream();
    await reply.write(event("state", { state: "writing" }));
    await pass(29_000);
    await reply.write(":\n\n");
    await pass(29_999);
    expect(calls[1].signal.aborted).toBe(false);
    expect(hook.status()).toBe("writing");
    await pass(1);
    expect(hook.status()).toBe("cut");
  });

  it("before any answer cuts too", async () => {
    const hook = await asked();
    await pass(30_000);
    expect(hook.status()).toBe("cut");
  });

  it("during a refusal's body is a cut, not no backend", async () => {
    const hook = await asked();
    // A body that never ends, and fails when the request is aborted, as
    // fetch's does.
    const hanging = new Readable<Uint8Array>({
      start: (controller) =>
        calls[1].signal.addEventListener("abort", () =>
          controller.error(new DOMException("aborted", "AbortError")),
        ),
    });
    await calls[1].answer(hanging, { status: 503 });
    await pass(30_000);
    expect(hook.status()).toBe("cut");
  });
});

describe("stop", () => {
  it("aborts the request and keeps the text", async () => {
    const hook = await asked();
    const reply = await calls[1].stream();
    await reply.write(event("text", { text: "Hi" }));
    await hook.run(() => hook.chat().stop());
    expect(calls[1].signal.aborted).toBe(true);
    expect(hook.rows()[1]).toMatchObject({ text: "Hi", mark: "stopped" });
    expect(hook.status()).toBeNull();
  });

  it("does nothing when nothing is written", async () => {
    const hook = await asked();
    const reply = await calls[1].stream();
    await reply.write(event("done", DONE));
    await hook.run(() => hook.chat().stop());
    expect(calls[1].signal.aborted).toBe(false);
  });
});

describe("try again", () => {
  it("asks the cut-off message again, in its place", async () => {
    const hook = await asked("hello");
    const reply = await calls[1].stream();
    await reply.write(event("text", { text: "Hi" }));
    await reply.end();
    await hook.run(() => hook.chat().type("something new"));
    await hook.run(() => hook.chat().tryAgain());
    expect(JSON.parse(calls[2].init.body as string)).toEqual({
      messages: [{ from: "visitor", text: "hello" }],
    });
    expect(hook.rows()).toMatchObject([
      { from: "visitor", text: "hello" },
      { from: "gpt2", text: "", mark: "writing" },
    ]);
    expect(hook.state().draft).toBe("something new");
  });

  it("never asks a recording's question", async () => {
    const hook = await asked("hello");
    const recording = { question: "q", text: "a", ...DONE };
    await hook.run(() => hook.chat().play(recording, "2026-12-28"));
    const reply = await calls[1].stream();
    await reply.write(event("text", { text: "Hi" }));
    await reply.end();
    await hook.run(() => hook.chat().tryAgain());
    expect(JSON.parse(calls[2].init.body as string)).toEqual({
      messages: [{ from: "visitor", text: "hello" }],
    });
  });

  it("does nothing after a whole reply", async () => {
    const hook = await asked();
    const reply = await calls[1].stream();
    await reply.write(event("done", DONE));
    await hook.run(() => hook.chat().tryAgain());
    expect(calls).toHaveLength(2);
  });
});

describe("closing the window", () => {
  it("aborts the reply", async () => {
    const hook = await asked();
    await calls[1].stream();
    hook.unmount();
    expect(calls[1].signal.aborted).toBe(true);
  });

  it("aborts wake", async () => {
    const hook = mount();
    await hook.run(() => void hook.chat().wake());
    hook.unmount();
    expect(calls[0].signal.aborted).toBe(true);
  });
});

describe("play", () => {
  it("puts a recording in the log and asks for nothing", async () => {
    const hook = mount();
    const recording = {
      question: "q",
      text: "a",
      tokens: 2,
      perSecond: 27,
      threads: 1,
    };
    await hook.run(() => hook.chat().play(recording, "2026-12-28"));
    expect(calls).toEqual([]);
    expect(hook.rows()).toMatchObject([
      { from: "visitor", text: "q" },
      { from: "recorded", text: "a", date: "2026-12-28" },
    ]);
  });
});
