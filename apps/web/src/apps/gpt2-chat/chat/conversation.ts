// GPT-2 Chat's conversation as plain code (#242): what is in the log, what is in
// the box, what the status line is about and what a request carries. It holds no
// sentence of the window's and reaches for nothing: useChat.ts does the asking.
import {
  firstExchange,
  type ChatDone,
  type ChatEvents,
  type ChatMessage,
  type RefusalCode,
} from "@beself/content/gpt2";
import type { StreamEvent } from "./stream";

/** What the service measured while it wrote a reply. */
export type Figures = Omit<ChatDone, "reason">;

/** A row of the log. A question and its reply have the same `id`. */
export type Row =
  | { id: number; from: "visitor"; text: string }
  | {
      id: number;
      from: "gpt2";
      text: string;
      /** How the reply stands: still being written, or how it ended. */
      mark: "writing" | "end" | "length" | "stopped" | "cut";
      figures?: Figures;
    }
  | {
      id: number;
      from: "recorded";
      text: string;
      /** YYYY-MM-DD */
      date: string;
      figures: Figures;
    };

/** Why the last message got no whole reply. It stays until the next one. */
export type Notice = Exclude<RefusalCode, "unavailable"> | "withheld" | "cut";

export type Status = ChatEvents["state"]["state"] | Notice | "offline";

export interface Conversation {
  rows: readonly Row[];
  /** The box's text. */
  draft: string;
  /** "waking" until `wake` answers; "offline" means there is no backend. */
  backend: "waking" | "ready" | "offline";
  /** The reply being written, and what the service last said about it. */
  pending: { id: number; state: ChatEvents["state"]["state"] | null } | null;
  notice: Notice | null;
}

export type Action =
  | { type: "draft"; text: string }
  | { type: "woke"; ready: boolean }
  /** `replaces` is the exchange that a second try takes the place of. */
  | {
      type: "send";
      id: number;
      text: string;
      fromBox: boolean;
      replaces?: number;
    }
  | { type: "event"; id: number; event: StreamEvent }
  | { type: "refused"; id: number; code: RefusalCode }
  /** The request is over. Without a `done` before it, the reply was cut off. */
  | { type: "ended"; id: number }
  | { type: "stop"; id: number }
  | {
      type: "record";
      id: number;
      question: string;
      text: string;
      date: string;
      figures: Figures;
    };

export const initialConversation: Conversation = {
  rows: [],
  draft: "",
  backend: "waking",
  pending: null,
  notice: null,
};

export function canSend(state: Conversation, text: string): boolean {
  return (
    state.pending === null && state.backend !== "offline" && text.trim() !== ""
  );
}

/** What the status line is about, or null when it has nothing to say. */
export function statusOf(state: Conversation): Status | null {
  if (state.backend === "offline") return "offline";
  if (state.pending?.state) return state.pending.state;
  if (state.notice) return state.notice;
  return state.backend === "waking" ? "waking" : null;
}

/**
 * The messages of a request that asks `text`: the earlier exchanges whose reply
 * is GPT-2's own live text and ended at its end, at the limit or by Stop, from
 * `firstExchange` on, and then `text`.
 */
export function messagesToSend(
  state: Conversation,
  text: string,
): ChatMessage[] {
  const exchanges: ChatMessage[][] = [];
  for (const reply of state.rows) {
    if (reply.from !== "gpt2" || reply.text.trim() === "") continue;
    if (reply.mark === "writing" || reply.mark === "cut") continue;
    const question = state.rows.find(
      (row) => row.from === "visitor" && row.id === reply.id,
    );
    if (!question) continue;
    exchanges.push([
      { from: "visitor", text: question.text },
      { from: "gpt2", text: reply.text },
    ]);
  }
  return [
    ...exchanges.slice(firstExchange(exchanges.length)).flat(),
    { from: "visitor", text: text.trim() },
  ];
}

type Reply = Extract<Row, { from: "gpt2" }>;

/** The rows with the reply of `id` changed, or dropped when `change` says so. */
function withReply(
  rows: readonly Row[],
  id: number,
  change: (reply: Reply) => Reply | null,
): Row[] {
  return rows.flatMap((row) => {
    if (row.from !== "gpt2" || row.id !== id) return [row];
    const changed = change(row);
    return changed ? [changed] : [];
  });
}

/** A reply that stops short keeps its text. One with no text goes. */
const cutShort = (mark: "stopped" | "cut") => (reply: Reply) =>
  reply.text === "" ? null : { ...reply, mark };

/** Both rows of a refused message go, and its text goes back to the box. */
function refused(state: Conversation, code: RefusalCode): Conversation {
  const id = state.pending?.id;
  const question = state.rows.find(
    (row) => row.from === "visitor" && row.id === id,
  );
  return {
    ...state,
    rows: state.rows.filter((row) => row.id !== id),
    draft: state.draft.trim() === "" ? (question?.text ?? "") : state.draft,
    // A code the window knows comes from the service, so there is a backend,
    // whatever a failed `wake` said before.
    backend: code === "unavailable" ? "offline" : "ready",
    pending: null,
    notice: code === "unavailable" ? null : code,
  };
}

function received(
  state: Conversation,
  id: number,
  event: StreamEvent,
): Conversation {
  // An event is proof that there is a backend.
  const next: Conversation = { ...state, backend: "ready" };
  switch (event.name) {
    case "state":
      return { ...next, pending: { id, state: event.data.state } };
    case "text":
      return {
        ...next,
        pending: { id, state: "writing" },
        rows: withReply(state.rows, id, (reply) => ({
          ...reply,
          text: reply.text + event.data.text,
        })),
      };
    case "done": {
      const { reason, tokens, perSecond, threads } = event.data;
      const withheld = reason === "withheld";
      return {
        ...next,
        pending: null,
        notice: withheld ? "withheld" : null,
        rows: withReply(state.rows, id, (reply) =>
          reason === "withheld"
            ? null
            : {
                ...reply,
                mark: reason,
                figures: { tokens, perSecond, threads },
              },
        ),
      };
    }
  }
}

export function converse(state: Conversation, action: Action): Conversation {
  switch (action.type) {
    case "draft":
      return { ...state, draft: action.text };
    case "woke":
      // `ready` is proof that there is a backend, so it also ends "offline".
      if (action.ready) return { ...state, backend: "ready" };
      // A reply that has arrived says more than a late failure of `wake`.
      if (state.backend !== "waking") return state;
      return { ...state, backend: "offline" };
    case "send": {
      const { id, fromBox, replaces } = action;
      if (!canSend(state, action.text)) return state;
      return {
        ...state,
        rows: [
          ...state.rows.filter((row) => row.id !== replaces),
          { id, from: "visitor", text: action.text.trim() },
          { id, from: "gpt2", text: "", mark: "writing" },
        ],
        draft: fromBox ? "" : state.draft,
        pending: { id, state: null },
        notice: null,
      };
    }
    case "record": {
      // A second try asks the visitor's last row, which must not become a
      // recording's question while a reply is pending.
      if (state.pending) return state;
      const { id, question, text, date, figures } = action;
      return {
        ...state,
        rows: [
          ...state.rows,
          { id, from: "visitor", text: question },
          { id, from: "recorded", text, date, figures },
        ],
        notice: null,
      };
    }
  }
  // The rest is about one request. One that is over changes nothing.
  if (state.pending?.id !== action.id) return state;
  switch (action.type) {
    case "event":
      return received(state, action.id, action.event);
    case "refused":
      return refused(state, action.code);
    case "ended":
      return {
        ...state,
        rows: withReply(state.rows, action.id, cutShort("cut")),
        pending: null,
        notice: "cut",
      };
    case "stop":
      return {
        ...state,
        rows: withReply(state.rows, action.id, cutShort("stopped")),
        pending: null,
      };
  }
}
