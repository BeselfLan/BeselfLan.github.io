// Every sentence of GPT-2 Chat's own, word for word from #242. GPT-2 is never
// given one: a row of GPT-2 holds only what the service or a recording sent.
import { LIMITS } from "@beself/content/gpt2";
import type { Figures, Status } from "./chat/conversation";

/** Above the log, so it stays in sight. */
export const HONEST =
  "GPT-2 is a small model from 2019 that guesses the next word. It makes things up, and it doesn't speak for me.";

export const CARD_LIVE =
  "This is GPT-2 running live on this site's server. The math under it is C++ I wrote by hand, with no ML library. Ask it something short. It remembers your last few messages.";

/** The first card's text when there is no backend. */
export const CARD_RECORDED =
  "These are real replies from GPT-2, word for word. The math under it is C++ I wrote by hand, with no ML library.";

export const STATUS: Record<Status, string> = {
  waking: "Waking GPT-2 up. About 5 seconds the first time.",
  writing: "GPT-2 is writing...",
  waiting: "GPT-2 is answering another visitor. You're in line.",
  busy: "GPT-2 is busy. Try again in a minute.",
  too_many: `That's ${LIMITS.messagesPerHour} messages this hour, the limit. Come back later.`,
  daily_limit: "GPT-2 has answered enough for today. Come back tomorrow.",
  too_long: "That message is too long for GPT-2. Try a shorter one.",
  cut: "The connection dropped, so this reply stops here.",
  offline: "GPT-2 isn't running right now. These are replies it wrote earlier.",
  withheld: "GPT-2 wrote something I won't show here. Ask something else.",
  topic: "I don't let GPT-2 answer that one. Ask something else.",
  owner:
    "GPT-2 knows nothing about me and would make it up. The About window has the facts.",
};

/** Who is speaking, over each row (D3). */
export const CAPTION = {
  visitor: "You",
  live: "GPT-2 · live",
  recorded: "GPT-2 · recorded",
  beself: "From Beself",
} as const;

/** What a live reply's caption adds when it did not run to its end. */
export const CUT_SHORT = { cut: "cut off", stopped: "stopped" } as const;

export const PLACEHOLDER = "Ask GPT-2 something short";
export const OFFLINE_PLACEHOLDER = "GPT-2 is offline";
export const PRIVACY = "Messages are not stored.";
/** The box stops at the limit, and shows its count from here. */
export const COUNT_FROM = 160;

/** "21 tokens · 27 a second · 1 thread": what the server measured. */
export function figuresText({ tokens, perSecond, threads }: Figures): string {
  const count = (n: number, word: string) =>
    `${n} ${word}${n === 1 ? "" : "s"}`;
  const speed = perSecond >= 10 ? Math.round(perSecond) : perSecond;
  return [
    count(tokens, "token"),
    // A reply of one token has no speed to measure.
    ...(speed > 0 ? [`${speed} a second`] : []),
    count(threads, "thread"),
  ].join(" · ");
}

/** "Dec 28, 2026", from a recording's YYYY-MM-DD. */
export function dayOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return date;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(day);
}
