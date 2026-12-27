// What GPT-2 is given to read and when its reply ends. The program keeps the
// keys and values of what it has read, and this knows which tokens those are,
// so only the part of a prompt that is new gets read.
import {
  LIMITS,
  type ChatDone,
  type ChatMessage,
} from "../../../packages/content/src/gpt2.ts";
import { Program, type ProgramState } from "./program.ts";
import { loadTokenizer, type Tokenizer } from "./tokenizer.ts";

/** GPT-2 only continues text, so it continues this conversation (D3). */
export const INTRODUCTION = [
  "A visitor chats with GPT-2, a small language model from 2019. GPT-2 gives short, friendly answers.",
  "",
  "Visitor: Hello! Who are you?",
  "GPT-2: Hi! I'm GPT-2, a language model. I learned to write by reading web pages.",
  "Visitor: What are you good at?",
  "GPT-2: Guessing the next word, again and again. Sometimes it even makes sense.",
  "",
].join("\n");

// How a word is picked and where a reply ends (D4).
export const TEMPERATURE = 0.8;
export const TOP_K = 40;
export const PENALTY = 1.15;
/** From this many tokens on, the end of a sentence ends the reply. */
export const SENTENCE_FROM = 40;
export const REPLY_TOKENS = 60;
/** The most a prompt holds after the introduction, far below 1,024. */
export const PROMPT_TOKENS = 400;

const SENTENCE_END = /[.!?…]["'”’]*$/;
const LINE_FEED = 10;
/** Line breaks of other kinds, and what stands for broken bytes. */
const NOT_SHOWN = /[\r\n\v\f\u0085\u2028\u2029\uFFFD]/g;

/** One line, however it was typed, so a message cannot speak for GPT-2. */
export function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** What GPT-2 reads of an earlier reply of its own: one line, cut. */
export function asRead(reply: string): string {
  return (
    tidy(reply)
      .slice(0, LIMITS.replyChars)
      // Half an emoji, left by the cut.
      .replace(/[\uD800-\uDBFF]$/, "")
  );
}

/** The ids of the introduction, the exchanges that fit and the question. */
export function promptIds(
  tokenizer: Tokenizer,
  messages: readonly ChatMessage[],
): number[] {
  const question = messages.at(-1);
  if (!question) throw new Error("there is no question");
  const last = tokenizer.encode(`Visitor: ${tidy(question.text)}\nGPT-2:`);
  if (last.length > PROMPT_TOKENS) throw new Error("the question is too long");
  const exchanges: number[][] = [];
  for (let i = 0; i + 2 < messages.length; i += 2) {
    const asked = tidy(messages[i]!.text);
    const answer = asRead(messages[i + 1]!.text);
    exchanges.push(tokenizer.encode(`Visitor: ${asked}\nGPT-2: ${answer}\n`));
  }
  let length = exchanges.reduce((sum, ids) => sum + ids.length, last.length);
  while (length > PROMPT_TOKENS) length -= exchanges.shift()!.length;
  // Each part starts a line, so encoding them apart gives the ids of the whole.
  return [...tokenizer.encode(INTRODUCTION), ...exchanges.flat(), ...last];
}

export interface ModelOptions {
  /** The compiled cpp/chat.cpp. */
  program: string;
  weights: string;
  seed?: number;
  tokenizer?: Tokenizer;
}

/** Filled in while a reply is made, so it is there after a failure too. */
export interface Tally {
  /** Prompt tokens the model had to run. */
  read: number;
  written: number;
}

export interface ReplyOptions {
  /** Stops the work before the next token. reply() then rejects. */
  signal?: AbortSignal;
  /** The program is loaded and the reply is about to be read and written. */
  onReady?: () => void;
  /** Returning false ends the reply there. */
  onText?: (piece: string) => unknown;
  tally?: Tally;
}

export type Reply = Omit<ChatDone, "reason"> & { reason: "end" | "length" };

export class Model {
  readonly program: Program;
  private readonly tokenizer: Tokenizer;
  /** The ids at positions 0, 1, ... of the program's cache. */
  private cache: number[] = [];
  /** Which process that cache is in. */
  private cacheOf = 0;
  private replying = false;

  constructor(options: ModelOptions) {
    this.tokenizer = options.tokenizer ?? loadTokenizer();
    const introduction = this.tokenizer.encode(INTRODUCTION);
    const seed = options.seed ?? Math.floor(Math.random() * 2 ** 32);
    this.program = new Program({
      command: options.program,
      args: [options.weights, TEMPERATURE, TOP_K, PENALTY, seed].map(String),
      // Read before anyone asks. Every prompt begins with these ids, so
      // visitors who take turns never overwrite them.
      prepare: () => this.read(introduction),
    });
  }

  get state(): ProgramState {
    return this.program.state;
  }

  /** True while wake() refuses to try again. */
  get failedRecently(): boolean {
    return this.program.failedRecently;
  }

  /** Starts the program if it is asleep and waits until it can answer. */
  wake(): Promise<void> {
    return this.program.start();
  }

  stop(): Promise<void> {
    return this.program.stop();
  }

  /** Stops for good: whoever is next in line cannot start it again. */
  end(): Promise<void> {
    return this.program.end();
  }

  /**
   * The answer to the last message. One at a time: the program has one cache,
   * so the caller queues.
   */
  async reply(
    messages: readonly ChatMessage[],
    {
      signal,
      onReady,
      onText,
      tally = { read: 0, written: 0 },
    }: ReplyOptions = {},
  ): Promise<Reply> {
    if (this.replying) throw new Error("a reply is being written");
    this.replying = true;
    try {
      // A caller that has left must not start the program.
      signal?.throwIfAborted();
      const prompt = promptIds(this.tokenizer, messages);
      await unlessAborted(this.wake(), signal);
      onReady?.();
      let pos = prompt.length - 1;
      let id = prompt[pos]!;
      await this.read(prompt.slice(0, pos), signal, tally);
      tally.read++;

      // One decoder a reply: it holds back half a character until the rest has
      // come, and is never flushed.
      const decoder = new TextDecoder();
      const seen = new Set<number>();
      let text = "";
      let picks = 0;
      const started = performance.now();
      const done = (reason: Reply["reason"]): Reply => {
        const seconds = (performance.now() - started) / 1000;
        // Always finite, as JSON turns NaN and Infinity into null. One token
        // or none has no speed, and the window leaves out a speed of 0.
        const rate = tally.written > 1 && seconds > 0 ? picks / seconds : 0;
        return {
          reason,
          tokens: tally.written,
          perSecond: Math.round(rate * 10) / 10,
          threads: 1,
        };
      };
      for (;;) {
        signal?.throwIfAborted();
        const picked = await this.program.next(pos, id, seen);
        this.remember(pos, id);
        picks++;
        const bytes = this.tokenizer.bytes(picked);
        if (picked === this.tokenizer.end || bytes[0] === LINE_FEED) {
          return done("end");
        }
        tally.written++;
        seen.add(picked);
        let piece = decoder
          .decode(bytes, { stream: true })
          .replace(NOT_SHOWN, "");
        if (!text) piece = piece.trimStart();
        if (piece) {
          text += piece;
          if (onText?.(piece) === false) return done("end");
          if (tally.written >= SENTENCE_FROM && SENTENCE_END.test(text)) {
            return done("end");
          }
        }
        if (tally.written >= REPLY_TOKENS) return done("length");
        id = picked;
        pos++;
      }
    } finally {
      this.replying = false;
    }
  }

  /** Makes the cache hold `ids`, reading what follows the shared start. */
  private async read(
    ids: readonly number[],
    signal?: AbortSignal,
    tally?: Tally,
  ): Promise<void> {
    if (this.cacheOf !== this.program.starts) {
      this.cacheOf = this.program.starts;
      this.cache = [];
    }
    let pos = 0;
    while (pos < ids.length && this.cache[pos] === ids[pos]) pos++;
    for (; pos < ids.length; pos++) {
      signal?.throwIfAborted();
      await this.program.read(pos, ids[pos]!);
      this.remember(pos, ids[pos]!);
      if (tally) tally.read++;
    }
  }

  /** `id` was run at `pos`, so what was cached after it no longer holds. */
  private remember(pos: number, id: number): void {
    this.cache.length = pos;
    this.cache.push(id);
  }
}

/** Gives up waiting, without ending what is waited for. */
function unlessAborted(
  promise: Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason as Error);
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}
