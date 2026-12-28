// The GPT-2 half of deploy/smoke-web.sh: makes the model the rehearsal's
// service loads, and asks that service through both Caddys, where curl would
// not show when a piece of a reply arrived. Node 24 runs this file as it is, so
// it uses only syntax that is erasable (no enum, namespace or parameter
// property).
// Usage: node deploy/smoke-gpt2.mts weights <folder>
//        node deploy/smoke-gpt2.mts <live|hold|down> <port>
// Exits 2 on a bad call and 1, with SMOKE GPT2 FAIL: <what>, on a failed check.
import { mkdirSync } from "node:fs";
import { request, type IncomingMessage } from "node:http";
import { join } from "node:path";
import { writeScriptedModel } from "../apps/gpt2/scripts/tiny-model.ts";
import { loadTokenizer } from "../apps/gpt2/src/tokenizer.ts";

const [mode, argument] = process.argv.slice(2);
if (!argument || !["weights", "live", "hold", "down"].includes(mode ?? "")) {
  console.error(
    "usage: node deploy/smoke-gpt2.mts weights <folder> | <live|hold|down> <port>",
  );
  process.exit(2);
}

function check(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(what);
}

// What the scripted model says, over and over, so every reply runs to the limit
// of 60 tokens: no full stop, no line break, and no word the filter stops. More
// channels make a token slower, about 10 ms at 512, so a reply lasts long
// enough to be left.
const SCRIPT = " one two three four five six seven eight nine ten";
const WIDTH = 512;

function weights(folder: string): void {
  mkdirSync(folder, { recursive: true });
  // The name the image looks for.
  writeScriptedModel(
    join(folder, "gpt2_124M.bin"),
    loadTokenizer().encode(SCRIPT),
    { width: WIDTH },
  );
}

interface Answer {
  res: IncomingMessage;
  /** Ends the connection, as a visitor who leaves does. */
  leave: () => void;
}

// To the one loopback port, by the site's host name: our Caddy, the site's
// Caddy, the service.
function post(
  port: number,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown,
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "POST",
        headers: {
          Host: `web.localhost:${port}`,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...headers,
        },
        agent: false,
      },
      (res) => resolve({ res, leave: () => req.destroy() }),
    );
    req.setTimeout(20_000, () =>
      req.destroy(new Error(`${path}: no answer in 20 s`)),
    );
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

async function textOf(res: IncomingMessage): Promise<string> {
  let text = "";
  for await (const chunk of res) text += String(chunk);
  return text;
}

// One line, that no cache keeps the answer and no proxy changes it.
function oneCacheControl(res: IncomingMessage, what: string): void {
  const lines = res.rawHeaders.filter(
    (_, i) =>
      i % 2 === 1 && res.rawHeaders[i - 1]?.toLowerCase() === "cache-control",
  );
  check(
    lines.length === 1 && lines[0] === "no-store, no-transform",
    `${what}: Cache-Control is ${JSON.stringify(lines)}`,
  );
}

interface Event {
  name: string;
  data: { text?: string; reason?: string; tokens?: number };
  /** When the last byte of it arrived. */
  at: number;
}

interface Reply {
  events: Event[];
  /** The messages this address still has this hour. */
  left: number;
}

async function chat(
  port: number,
  address: string,
  { leaveAtText = false } = {},
): Promise<Reply> {
  const { res, leave } = await post(
    port,
    "/api/gpt2/chat",
    // As Cloudflare names a visitor, and as a browser asks.
    { "CF-Connecting-IP": address, "Accept-Encoding": "gzip, br, zstd" },
    { messages: [{ from: "visitor", text: "Hi, how are you today?" }] },
  );
  check(res.statusCode === 200, `chat is ${res.statusCode}`);
  check(
    res.headers["content-type"]?.startsWith("text/event-stream"),
    `chat is ${res.headers["content-type"]}`,
  );
  check(
    res.headers["content-encoding"] === undefined,
    `the reply is encoded as ${res.headers["content-encoding"]}`,
  );
  oneCacheControl(res, "chat");
  const remaining = /\br=(\d+)/.exec(String(res.headers.ratelimit))?.[1];
  check(remaining, `no RateLimit header: ${res.headers.ratelimit}`);
  const events: Event[] = [];
  let buffer = "";
  for await (const chunk of res) {
    buffer += String(chunk);
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      const found = /^event: (\w+)\ndata: (.*)$/.exec(part);
      if (!found) continue;
      events.push({
        name: found[1]!,
        data: JSON.parse(found[2]!) as Event["data"],
        at: performance.now(),
      });
    }
    if (leaveAtText && events.some((e) => e.name === "text")) break;
  }
  if (leaveAtText) leave();
  return { events, left: Number(remaining) };
}

async function live(port: number): Promise<void> {
  const wake = await post(port, "/api/gpt2/wake");
  const woke = await textOf(wake.res);
  check(
    wake.res.statusCode === 200 && woke === '{"state":"ready"}',
    `wake is ${wake.res.statusCode} ${woke}`,
  );
  oneCacheControl(wake.res, "wake");

  // Two addresses, with a count each.
  const first = await chat(port, "198.51.100.1");
  const texts = first.events.filter((e) => e.name === "text");
  const last = first.events.at(-1);
  check(
    last?.name === "done" && last.data.reason === "length",
    `the reply ends with ${JSON.stringify(last)}`,
  );
  check(texts.length > 1, `the reply came in ${texts.length} piece`);
  // Held back anywhere on the way, the pieces would arrive together.
  const spread = texts.at(-1)!.at - texts[0]!.at;
  check(spread >= 100, `all pieces arrived within ${spread.toFixed(0)} ms`);
  console.log(
    `gpt2: ${texts.length} pieces over ${spread.toFixed(0)} ms, ${last.data.tokens} tokens`,
  );

  // The service's log then says that each of these was left.
  const other = await chat(port, "198.51.100.2", { leaveAtText: true });
  const again = await chat(port, "198.51.100.1", { leaveAtText: true });
  const counts = [first.left, other.left, again.left].join(", ");
  check(
    counts === "29, 29, 28",
    `messages left for the addresses 1, 2 and 1 again: ${counts}`,
  );
  console.log(`gpt2: messages left by address: ${counts}`);
}

// Keeps one reply being written and two waiting until the service goes, so that
// whenever it is stopped there is a visitor of each kind. Prints "holding" once
// there is, and ends when every stream has been cut off.
async function hold(port: number): Promise<void> {
  let visitors = 0;
  let waiting = 0;
  const lane = async () => {
    // Far more replies than a stop takes to come.
    for (let i = 0; i < 20; i++) {
      let done = false;
      try {
        const { res } = await post(
          port,
          "/api/gpt2/chat",
          // A new address each time, so none reaches its limit.
          { "CF-Connecting-IP": `203.0.113.${++visitors}` },
          { messages: [{ from: "visitor", text: "Hi, how are you today?" }] },
        );
        if (res.statusCode !== 200) return;
        for await (const chunk of res) {
          const text = String(chunk);
          if (text.includes('"waiting"') && ++waiting === 2) {
            console.log("holding");
          }
          done ||= text.includes("event: done");
        }
      } catch {
        // The connection was cut, which is what is waited for.
      }
      if (!done) return;
    }
    throw new Error("the service was not stopped");
  };
  await Promise.all([lane(), lane(), lane()]);
}

// Without the service: the contract's words, at once.
async function down(port: number): Promise<void> {
  for (const path of ["/api/gpt2/wake", "/api/gpt2/chat"]) {
    const started = performance.now();
    const { res } = await post(port, path, {
      "CF-Connecting-IP": "198.51.100.3",
    });
    const body = await textOf(res);
    const ms = performance.now() - started;
    check(
      res.statusCode === 503 &&
        res.headers["content-type"] === "application/json" &&
        (JSON.parse(body) as { error?: { code?: string } }).error?.code ===
          "unavailable",
      `${path} without the service is ${res.statusCode} ${body}`,
    );
    check(ms < 3_000, `${path} took ${ms.toFixed(0)} ms to say so`);
    oneCacheControl(res, path);
    console.log(`gpt2 down: ${path} is 503 after ${ms.toFixed(0)} ms`);
  }
}

async function main(): Promise<void> {
  if (mode === "weights") return weights(argument!);
  await { live, hold, down }[mode as "live" | "hold" | "down"](
    Number(argument),
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`SMOKE GPT2 FAIL: ${message.split("\n")[0]}`);
  process.exit(1);
});
