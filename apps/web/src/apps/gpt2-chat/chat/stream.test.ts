import { ReadableStream as NodeStream } from "node:stream/web";
import { describe, expect, it, vi } from "vitest";
import { readStream, type StreamEvent } from "./stream";

// jsdom has no ReadableStream; Node's own is the same thing.
const Readable = NodeStream as unknown as typeof ReadableStream;

/** A body that arrives in these chunks. */
const body = (...chunks: (string | Uint8Array)[]) =>
  new Readable<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(
          typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk,
        );
      }
      controller.close();
    },
  });

async function read(...chunks: (string | Uint8Array)[]) {
  const events: StreamEvent[] = [];
  await readStream(body(...chunks), (event) => events.push(event));
  return events;
}

const event = (name: string, data: unknown) =>
  `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

const DONE = {
  reason: "end",
  tokens: 21,
  perSecond: 27.1,
  threads: 1,
} as const;

// One reply as the service sends it, with characters of 2, 3 and 4 bytes.
const BYTES = new TextEncoder().encode(
  event("state", { state: "waiting" }) +
    ":\n\n" +
    event("state", { state: "writing" }) +
    event("text", { text: "A café in" }) +
    ": still here\n" +
    event("text", { text: " 日本 🐉." }) +
    event("done", DONE),
);

const EVENTS: StreamEvent[] = [
  { name: "state", data: { state: "waiting" } },
  { name: "state", data: { state: "writing" } },
  { name: "text", data: { text: "A café in" } },
  { name: "text", data: { text: " 日本 🐉." } },
  { name: "done", data: DONE },
];

describe("readStream", () => {
  it("gives the same events however the bytes are cut in two", async () => {
    for (let at = 0; at <= BYTES.length; at++) {
      const events = await read(BYTES.slice(0, at), BYTES.slice(at));
      expect(events, `cut at byte ${at}`).toEqual(EVENTS);
    }
  });

  it("gives the same events one byte at a time", async () => {
    const bytes = Array.from(BYTES, (byte) => Uint8Array.of(byte));
    expect(await read(...bytes)).toEqual(EVENTS);
  });

  it("gives no event for a heartbeat, but hears it", async () => {
    const onEvent = vi.fn();
    const onBytes = vi.fn();
    await readStream(body(":\n\n", ": beat\n\n"), onEvent, onBytes);
    expect(onEvent).not.toHaveBeenCalled();
    expect(onBytes).toHaveBeenCalledTimes(2);
  });

  it("skips a comment line inside an event", async () => {
    expect(await read('event: text\n:\ndata: {"text":"hi"}\n\n')).toEqual([
      { name: "text", data: { text: "hi" } },
    ]);
  });

  it("takes lines that end with CR LF", async () => {
    expect(await read('event: text\r\ndata: {"text":"hi"}\r\n\r\n')).toEqual([
      { name: "text", data: { text: "hi" } },
    ]);
  });

  it("drops an event that the body ends inside of", async () => {
    expect(await read('event: text\ndata: {"text":"hi"}\n')).toEqual([]);
  });

  it.each([
    ["an unknown name", event("error", { text: "x" })],
    ["a name from Object", event("toString", {})],
    ["data that is not JSON", "event: text\ndata: {\n\n"],
    ["data that is null", event("text", null)],
    ["text that is no string", event("text", { text: 1 })],
    ["an unknown state", event("state", { state: "asleep" })],
    ["an unknown reason", event("done", { ...DONE, reason: "tired" })],
    ["a missing figure", event("done", { reason: "end", tokens: 1 })],
  ])("skips %s and reads on", async (_, bad) => {
    expect(await read(bad + event("text", { text: "on" }))).toEqual([
      { name: "text", data: { text: "on" } },
    ]);
  });

  // JSON has no NaN or Infinity, so a figure the service could not count comes
  // as null. The text must still go.
  it("takes a withheld done whatever its figures say", async () => {
    const data = { reason: "withheld", tokens: 0, perSecond: null };
    expect(await read(event("done", data))).toEqual([{ name: "done", data }]);
  });

  it("returns at done, without waiting for the body to end", async () => {
    const cancel = vi.fn();
    const open = new Readable<Uint8Array>({
      start(controller) {
        const text = event("done", DONE) + event("text", { text: "late" });
        controller.enqueue(new TextEncoder().encode(text));
      },
      cancel,
    });
    const onEvent = vi.fn();
    await readStream(open, onEvent);
    expect(onEvent.mock.calls).toEqual([[{ name: "done", data: DONE }]]);
    expect(cancel).toHaveBeenCalled();
  });

  it("rejects when the body fails", async () => {
    const failed = new Readable<Uint8Array>({
      start: (controller) => controller.error(new Error("dropped")),
    });
    await expect(readStream(failed, () => {})).rejects.toThrow("dropped");
  });
});
