// The app on a free port, and a visitor who talks to it and can leave.
import { request, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import type { Express } from "express";
import { afterEach } from "vitest";
import {
  CHAT_PATH,
  WAKE_PATH,
  type ChatMessage,
} from "../../../packages/content/src/gpt2.ts";

const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((close) => close()));

export async function serve(app: Express): Promise<string> {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  closing.push(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

export interface Visit {
  /** The whole answer, once it has ended or been cut off. */
  done: Promise<Answer>;
  /** What has come so far. */
  body: () => string;
  leave: () => void;
}

export function post(
  url: string,
  body: string,
  headers: Record<string, string> = {},
): Visit {
  let text = "";
  const sent = request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
  });
  const done = new Promise<Answer>((resolve, reject) => {
    sent.on("response", (res) => {
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (text += chunk));
      res.on("error", () => {});
      res.on("close", () =>
        resolve({
          status: res.statusCode!,
          headers: res.headers,
          body: text,
        }),
      );
    });
    sent.on("error", reject);
  });
  // A visitor who leaves early has no answer to look at.
  done.catch(() => {});
  sent.end(body);
  return { done, body: () => text, leave: () => sent.destroy() };
}

export function ask(
  url: string,
  messages: ChatMessage[] | string,
  headers?: Record<string, string>,
): Visit {
  const list: ChatMessage[] =
    typeof messages === "string"
      ? [{ from: "visitor", text: messages }]
      : messages;
  return post(url + CHAT_PATH, JSON.stringify({ messages: list }), headers);
}

export const wake = (url: string) => post(url + WAKE_PATH, "");

/** The events of a stream, without the heartbeats. */
export function events(body: string): [string, unknown][] {
  return [...body.matchAll(/^event: (\w+)\ndata: (.*)\n\n/gm)].map(
    ([, name, data]) => [name!, JSON.parse(data!) as unknown],
  );
}

/** The reply as the window puts it together. */
export const textOf = (body: string) =>
  events(body)
    .flatMap(([name, data]) =>
      name === "text" ? [(data as { text: string }).text] : [],
    )
    .join("");

/** Waits without timers, so it works while they are faked. */
export async function until(condition: () => boolean): Promise<void> {
  const deadline = performance.now() + 3_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error("it never happened");
    await new Promise((resolve) => setImmediate(resolve));
  }
}
