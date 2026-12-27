import express from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { pinoHttp } from "pino-http";
import { isIP } from "node:net";
import { z } from "zod";
import {
  CHAT_PATH,
  LIMITS,
  WAKE_PATH,
  type ChatMessage,
  type RefusalCode,
} from "../../../packages/content/src/gpt2.ts";
import type { Config } from "./config.ts";
import { ApiError, errorHandler, notFound } from "./errors.ts";
import { refusal } from "./filter.ts";
import { Line, type Release } from "./line.ts";
import { asRead, tidy, type Model, type Tally } from "./model.ts";
import { reply } from "./reply.ts";
import { eventStream } from "./stream.ts";
import { loadTokenizer } from "./tokenizer.ts";

/** How many visitors wait while one reply is written (D6). */
export const WAITING = 3;
/**
 * For all visitors together, from midnight UTC (D7). A reply counts once GPT-2
 * has written a token of it.
 */
export const REPLIES_PER_DAY = 2_000;
/** The program stops after this long without a wake or a reply (D5). */
export const IDLE_MS = 10 * 60 * 1000;

export type Writer = Pick<
  Model,
  "state" | "failedRecently" | "wake" | "stop" | "reply"
>;

export interface AppDeps {
  config: Config;
  model: Writer;
  logStream?: { write(msg: string): void };
  now?: () => number;
}

const MESSAGES: Record<RefusalCode, string> = {
  too_long: "That message is too long",
  topic: "GPT-2 is not asked about that",
  owner: "GPT-2 knows nothing about the owner",
  too_many: "Too many messages, try again later",
  busy: "GPT-2 is busy, try again soon",
  daily_limit: "GPT-2 has had enough for today",
  unavailable: "GPT-2 is not available",
};

const STATUS: Record<RefusalCode, number> = {
  too_long: 400,
  topic: 400,
  owner: 400,
  too_many: 429,
  busy: 503,
  daily_limit: 503,
  unavailable: 503,
};

const refuse = (code: RefusalCode) =>
  new ApiError(STATUS[code], code, MESSAGES[code]);

/** Visitor and gpt2 in turns, the visitor first and last. */
const ChatSchema = z.object({
  messages: z
    .array(
      z.object({
        from: z.enum(["visitor", "gpt2"]),
        text: z.string().regex(/\S/),
      }),
    )
    .max(2 * LIMITS.exchanges + 1)
    .refine(
      (all) =>
        all.length % 2 === 1 &&
        all.every((m, i) => m.from === (i % 2 ? "gpt2" : "visitor")),
    ),
});

export function createApp(deps: AppDeps): express.Express {
  const { config, model, now = Date.now } = deps;
  const tokenizer = loadTokenizer();
  const line = new Line(WAITING);
  const app = express();
  app.disable("x-powered-by");

  // Nothing of a request is logged: no address, header or text (D10). One
  // line for each reply says how it went.
  const http = pinoHttp({
    autoLogging: false,
    quietReqLogger: true,
    stream: deps.logStream,
  });
  app.use(http);

  let idle: NodeJS.Timeout | undefined;
  /** Starts the idle time again, after a wake or a reply. */
  const rest = () => {
    clearTimeout(idle);
    idle = setTimeout(() => {
      // A reply in progress, or a start, is followed by another rest().
      if (model.state === "ready" && !line.busy) void model.stop();
    }, IDLE_MS).unref();
  };

  let day = 0;
  let replies = 0;
  const today = () => {
    const date = Math.floor(now() / 86_400_000);
    if (date !== day) [day, replies] = [date, 0];
    return replies;
  };

  /** What would refuse any message just now. */
  const notNow = (): RefusalCode | undefined => {
    if (model.failedRecently) return "unavailable";
    if (today() >= REPLIES_PER_DAY) return "daily_limit";
    if (line.full) return "busy";
    return undefined;
  };

  /** Everything that refuses a message before it counts for its sender. */
  const check: express.RequestHandler = (req, res, next) => {
    // Express 5 leaves req.body undefined when nothing was parsed.
    const parsed = ChatSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, "bad_request", "Bad request");
    }
    const { messages } = parsed.data;
    const long = ({ from, text }: ChatMessage) =>
      from === "visitor" &&
      (text.length > LIMITS.messageChars ||
        tokenizer.encode(tidy(text)).length > LIMITS.messageTokens);
    if (messages.some(long)) throw refuse("too_long");
    // Only what GPT-2 will read is looked at, or a long earlier reply would
    // cost far more than any other message, and a refused one counts for
    // nobody.
    const hits = messages.map(({ from, text }) =>
      refusal(from === "gpt2" ? asRead(text) : text, from),
    );
    if (hits.includes("owner")) throw refuse("owner");
    if (hits.includes("topic")) throw refuse("topic");
    const code = notNow();
    if (code) throw refuse(code);
    res.locals.messages = messages;
    next();
  };

  // Built here, not at module scope, so each app has its own count.
  const limiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: LIMITS.messagesPerHour,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    // Never X-Forwarded-For, which anyone can write. ipKeyGenerator counts an
    // IPv6 household once.
    keyGenerator: (req) => {
      const header = config.ADDRESS_HEADER;
      const named = header ? req.get(header) : undefined;
      return ipKeyGenerator(named && isIP(named) ? named : (req.ip ?? ""));
    },
    handler: (_req, _res, next) => next(refuse("too_many")),
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true, state: model.state });
  });

  let logged = "";
  app.post(WAKE_PATH, async (req, res) => {
    try {
      await model.wake();
      logged = "";
    } catch (error) {
      // An ApiError is not logged by errorHandler, so log it here. Not the
      // same one twice: anyone can send thousands of these while starts fail.
      if (String(error) !== logged) req.log.error(error);
      logged = String(error);
      throw refuse("unavailable");
    }
    rest();
    res.json({ state: "ready" });
  });

  app.post(
    CHAT_PATH,
    express.json({ limit: "32kb" }),
    check,
    limiter,
    async (req, res) => {
      // Others came in while the limiter counted.
      const code = notNow();
      if (code) throw refuse(code);

      const started = performance.now();
      const tally: Tally = { read: 0, written: 0 };
      // A visitor who presses Stop or leaves closes the response.
      const left = new AbortController();
      res.on("close", () => {
        if (!res.writableFinished) left.abort();
      });
      if (res.closed) left.abort();

      const events = eventStream(res);
      let release: Release | undefined;
      let ended = "failed";
      let failure: string | undefined;
      try {
        if (line.busy) events.send("state", { state: "waiting" });
        release = await line.join(left.signal);
        if (model.state !== "ready") {
          events.send("state", { state: "waking" });
        }
        const done = await reply(model, res.locals.messages as ChatMessage[], {
          signal: left.signal,
          tally,
          onReady: () => events.send("state", { state: "writing" }),
          send: (text) => events.send("text", { text }),
        });
        events.send("done", done);
        ended = done.reason;
      } catch (error) {
        // The stream just ends: there is no error event. On SIGTERM the
        // program is stopped before the close is heard, so ask the socket too.
        if (left.signal.aborted || req.socket.destroyed) ended = "left";
        else failure = error instanceof Error ? error.message : String(error);
      } finally {
        // Who left before the first word has used none of the day's replies.
        if (tally.written > 0) {
          today();
          replies++;
        }
        if (release) {
          release();
          rest();
        }
        events.end();
        http.logger[failure ? "error" : "info"](
          {
            ended,
            ...tally,
            ms: Math.round(performance.now() - started),
            failure,
          },
          "reply",
        );
      }
    },
  );

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
