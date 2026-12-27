import { expect, type Page } from "@playwright/test";
import {
  CHAT_PATH,
  WAKE_PATH,
  type ChatDone,
  type ChatMessage,
  type RefusalCode,
} from "@beself/content/gpt2";

// A stand-in for GPT-2's service (#242). No server answers here, so `fetch` is
// replaced for its two paths before the page's scripts run; `page.route` could
// not do this, because it sends a body whole. Every test that opens the chat
// needs it, or the failed request trips the error guard. It is not a spec, so
// Playwright's default testMatch skips it.

interface Asked {
  messages: ChatMessage[];
  aborted: boolean;
  /** Answers once, with a refusal. */
  refuse(status: number, body: string): void;
  /** Writes to the stream, which it opens first. */
  write(text: string): void;
  end(): void;
  drop(): void;
}

declare global {
  interface Window {
    fakeGpt2: { asked: Asked[]; wake(ready: boolean): void };
  }
}

export interface FakeGpt2Options {
  /** What `wake` does: answer ready, answer as GitHub Pages does, or wait. */
  wake?: "ready" | "none" | "wait";
}

export async function fakeGpt2(
  page: Page,
  { wake = "ready" }: FakeGpt2Options = {},
) {
  await page.addInitScript(
    ({ wake, wakePath, chatPath }) => {
      const real = window.fetch.bind(window);
      const asked: Asked[] = [];
      const wakes: ((response: Response) => void)[] = [];
      const answerOf = (ready: boolean) =>
        ready
          ? new Response('{"state":"ready"}')
          : new Response("", { status: 405 });
      window.fakeGpt2 = {
        asked,
        wake: (ready) => wakes.splice(0).forEach((w) => w(answerOf(ready))),
      };
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : "";
        if (url !== wakePath && url !== chatPath) return real(input, init);
        const signal = init!.signal!;
        return new Promise<Response>((resolve, reject) => {
          let stream: ReadableStreamDefaultController<Uint8Array> | null = null;
          const request: Asked = {
            messages: [],
            aborted: false,
            refuse: (status, body) => resolve(new Response(body, { status })),
            write(text) {
              if (!stream) {
                const body = new ReadableStream<Uint8Array>({
                  start: (controller) => void (stream = controller),
                });
                resolve(
                  new Response(body, {
                    headers: { "Content-Type": "text/event-stream" },
                  }),
                );
              }
              stream!.enqueue(new TextEncoder().encode(text));
            },
            end: () => stream!.close(),
            drop: () => stream!.error(new TypeError("dropped")),
          };
          signal.addEventListener("abort", () => {
            request.aborted = true;
            const reason = new DOMException("aborted", "AbortError");
            stream?.error(reason);
            reject(reason);
          });
          if (url === chatPath) {
            request.messages = JSON.parse(init!.body as string).messages;
            asked.push(request);
          } else if (wake === "wait") {
            wakes.push(resolve);
          } else {
            resolve(answerOf(wake === "ready"));
          }
        });
      };
    },
    { wake, wakePath: WAKE_PATH, chatPath: CHAT_PATH },
  );

  /** Waits for request `i`, the first being 0. */
  const request = (i: number) =>
    page.waitForFunction((i) => window.fakeGpt2.asked.length > i, i);
  const send = async (i: number, name: string, data: unknown) => {
    await request(i);
    const text = `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
    await page.evaluate(({ i, text }) => window.fakeGpt2.asked[i].write(text), {
      i,
      text,
    });
  };

  return {
    send,
    text: (i: number, text: string) => send(i, "text", { text }),
    done: (i: number, over: Partial<ChatDone> = {}) =>
      send(i, "done", {
        reason: "end",
        tokens: 21,
        perSecond: 27.4,
        threads: 1,
        ...over,
      }),
    async refuse(i: number, status: number, code: RefusalCode) {
      await request(i);
      const body = JSON.stringify({ error: { code, message: "" } });
      await page.evaluate(
        ({ i, status, body }) => window.fakeGpt2.asked[i].refuse(status, body),
        { i, status, body },
      );
    },
    end: (i: number) => page.evaluate((i) => window.fakeGpt2.asked[i].end(), i),
    /** The connection fails in the middle of a reply. */
    drop: (i: number) =>
      page.evaluate((i) => window.fakeGpt2.asked[i].drop(), i),
    wake: (ready: boolean) =>
      page.evaluate((ready) => window.fakeGpt2.wake(ready), ready),
    async messages(i: number) {
      await request(i);
      return page.evaluate((i) => window.fakeGpt2.asked[i].messages, i);
    },
    count: () => page.evaluate(() => window.fakeGpt2.asked.length),
    expectAborted: (i: number, aborted = true) =>
      expect
        .poll(() => page.evaluate((i) => window.fakeGpt2.asked[i].aborted, i))
        .toBe(aborted),
  };
}
