// Reads the body of a reply into its events (the contract is in
// @beself/content/gpt2). A chunk can end anywhere, inside a character too.
import type { ChatEvents } from "@beself/content/gpt2";

export type StreamEvent = {
  [Name in keyof ChatEvents]: { name: Name; data: ChatEvents[Name] };
}[keyof ChatEvents];

type Data = Record<string, unknown>;

const STATES = ["waiting", "waking", "writing"];
const REASONS = ["end", "length", "withheld"];

/** Whether the data of each event has the shape the contract gives it. */
const SHAPES: Record<keyof ChatEvents, (data: Data) => boolean> = {
  state: (data) => STATES.includes(data.state as string),
  text: (data) => typeof data.text === "string",
  // A withheld reply is taken off the screen whatever its figures say.
  done: (data) =>
    REASONS.includes(data.reason as string) &&
    (data.reason === "withheld" ||
      [data.tokens, data.perSecond, data.threads].every(Number.isFinite)),
};

/** The event of a name and its data, or null for one it cannot read. */
function eventOf(name: string, json: string): StreamEvent | null {
  if (!Object.hasOwn(SHAPES, name)) return null;
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  if (!SHAPES[name as keyof ChatEvents](data as Data)) return null;
  return { name, data } as StreamEvent;
}

/**
 * Hands each event of `body` to `onEvent`, and returns when `done` has come or
 * the body has ended. A reply without `done` was cut off: the caller sees that
 * from the events. `onBytes` hears of every chunk, a heartbeat's too, which is
 * all a comment line is for. It rejects when the body cannot be read.
 */
export async function readStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: StreamEvent) => void,
  onBytes: () => void = () => {},
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let name = "";
  let data: string[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    // An event that the empty line has not ended yet is dropped.
    if (done) return;
    onBytes();
    const lines = (rest + decoder.decode(value, { stream: true })).split("\n");
    rest = lines.pop() ?? "";
    for (const raw of lines) {
      const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
      if (line === "") {
        const event = eventOf(name, data.join("\n"));
        name = "";
        data = [];
        if (!event) continue;
        onEvent(event);
        if (event.name === "done") {
          void reader.cancel().catch(() => {});
          return;
        }
        continue;
      }
      const colon = line.indexOf(":");
      if (colon === 0) continue;
      const field = colon < 0 ? line : line.slice(0, colon);
      const text = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "event") name = text;
      else if (field === "data") data.push(text);
    }
  }
}
