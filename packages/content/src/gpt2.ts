// The contract between GPT-2 Chat's window (apps/web/src/apps/gpt2-chat) and
// its service (apps/gpt2), fixed in #241. Both import this file, so it imports
// nothing and holds only types and plain data. A change here changes both.

/** On the site's own origin. Both take a POST. */
export const WAKE_PATH = "/api/gpt2/wake";
export const CHAT_PATH = "/api/gpt2/chat";

export const LIMITS = {
  /** As `maxLength` counts them, so an emoji is 2. */
  messageChars: 200,
  /** Only the service can count tokens. */
  messageTokens: 64,
  /** An earlier reply is cut here, not refused. */
  replyChars: 400,
  /** Earlier exchanges in one request. */
  exchanges: 5,
  messagesPerHour: 30,
  /** The stream is never silent for longer than this. */
  heartbeatMs: 10_000,
  /** After this long in silence the window takes the connection for lost. */
  silenceMs: 30_000,
} as const;

/** What the window offers to ask. The recordings answer the same three. */
export const SUGGESTIONS = [
  "Tell me a story about a dragon.",
  "What do you think about rock climbing?",
  "Hi, how are you today?",
] as const;

/**
 * The first earlier exchange to send, when there are `count` of them. GPT-2
 * keeps what it has read for as long as a request starts the same way. A list
 * that loses its oldest exchange every time never does, so this one grows from
 * 3 to 5 and then loses 3 at once (measured in #241).
 */
export function firstExchange(count: number): number {
  return Math.max(0, 3 * (Math.floor(count / 3) - 1));
}

export interface ChatMessage {
  from: "visitor" | "gpt2";
  text: string;
}

/** Visitor and gpt2 in turns, the visitor first and last. */
export interface ChatRequest {
  messages: ChatMessage[];
}

/** The events of a reply, by name, with the JSON of their data. */
export interface ChatEvents {
  state: { state: "waiting" | "waking" | "writing" };
  text: { text: string };
  done: ChatDone;
}

export interface ChatDone {
  /** "length": cut at the limit. "withheld": the text sent so far must go. */
  reason: "end" | "length" | "withheld";
  tokens: number;
  /** Tokens a second while writing, without the reading. One decimal. */
  perSecond: number;
  threads: number;
}

export type RefusalCode =
  | "too_long"
  | "topic"
  | "owner"
  | "too_many"
  | "busy"
  | "daily_limit"
  | "unavailable";

export interface Refusal {
  error: { code: RefusalCode; message: string };
}

/** apps/web/src/apps/gpt2-chat/recordings.json, written by the service. */
export interface Recordings {
  /** YYYY-MM-DD */
  date: string;
  seed: number;
  replies: ({ question: string; text: string } & Omit<ChatDone, "reason">)[];
}
