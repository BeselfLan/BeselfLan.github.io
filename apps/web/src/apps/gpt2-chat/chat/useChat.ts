"use client";

// The window's side of a conversation: it wakes GPT-2, sends a message, reads
// the reply as it comes, and ends a request on Stop, after a long silence or
// when the window closes. The rules are in conversation.ts.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CHAT_PATH,
  LIMITS,
  WAKE_PATH,
  type ChatMessage,
  type Recordings,
  type RefusalCode,
} from "@beself/content/gpt2";
import {
  canSend,
  converse,
  initialConversation,
  messagesToSend,
  type Action,
} from "./conversation";
import { readStream } from "./stream";

// Every code, so that a new one in the contract fails the type check here.
const CODES: Record<RefusalCode, true> = {
  too_long: true,
  topic: true,
  owner: true,
  too_many: true,
  busy: true,
  daily_limit: true,
  unavailable: true,
};

/** The code of a refusal. A body it cannot read is no backend. */
async function refusalCode(response: Response): Promise<RefusalCode> {
  try {
    const body = (await response.json()) as { error?: { code?: unknown } };
    const code = body?.error?.code;
    if (typeof code === "string" && Object.hasOwn(CODES, code)) {
      return code as RefusalCode;
    }
  } catch {}
  return "unavailable";
}

/** Aborts `controller` after `silenceMs` in which `heard` was not called. */
function silenceTimer(controller: AbortController) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const end = () => clearTimeout(timer);
  const heard = () => {
    end();
    timer = setTimeout(() => controller.abort(), LIMITS.silenceMs);
  };
  heard();
  return { heard, end };
}

export function useChat() {
  const [state, setState] = useState(initialConversation);
  // The newest conversation, for a call that comes before the next render.
  const latest = useRef(initialConversation);
  const dispatch = useCallback((action: Action) => {
    latest.current = converse(latest.current, action);
    setState(latest.current);
  }, []);

  const nextId = useRef(1);
  const waking = useRef<AbortController | null>(null);
  const writing = useRef<{ id: number; controller: AbortController } | null>(
    null,
  );

  // A closed window asks for nothing and hears nothing.
  useEffect(
    () => () => {
      const wake = waking.current;
      const reply = writing.current;
      waking.current = null;
      writing.current = null;
      wake?.abort();
      reply?.controller.abort();
    },
    [],
  );

  const wake = useCallback(async () => {
    waking.current?.abort();
    const controller = new AbortController();
    waking.current = controller;
    const silence = silenceTimer(controller);
    let ready = false;
    try {
      const response = await fetch(WAKE_PATH, {
        method: "POST",
        signal: controller.signal,
      });
      if (response.ok) {
        const body = (await response.json()) as { state?: unknown };
        ready = body?.state === "ready";
      }
    } catch {
      // No answer, or one that is not JSON.
    } finally {
      silence.end();
    }
    // Ended by the window, so it says nothing about the backend.
    if (waking.current !== controller) return;
    waking.current = null;
    dispatch({ type: "woke", ready });
  }, [dispatch]);

  const request = useCallback(
    async (
      id: number,
      messages: ChatMessage[],
      controller: AbortController,
    ) => {
      const silence = silenceTimer(controller);
      try {
        const response = await fetch(CHAT_PATH, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages }),
          signal: controller.signal,
        });
        const type = response.headers.get("Content-Type") ?? "";
        if (!response.ok) {
          const code = await refusalCode(response);
          // A body that silence ended was not unreadable.
          if (!controller.signal.aborted) {
            dispatch({ type: "refused", id, code });
          }
        } else if (!type.startsWith("text/event-stream") || !response.body) {
          dispatch({ type: "refused", id, code: "unavailable" });
        } else {
          await readStream(
            response.body,
            (event) => dispatch({ type: "event", id, event }),
            silence.heard,
          );
        }
      } catch {
        // The connection failed or was ended: "ended" below covers it.
      } finally {
        silence.end();
        if (writing.current?.controller === controller) writing.current = null;
      }
      // Changes nothing after `done`, a refusal or Stop.
      dispatch({ type: "ended", id });
    },
    [dispatch],
  );

  const ask = useCallback(
    (text: string, fromBox: boolean, replaces?: number) => {
      if (!canSend(latest.current, text)) return;
      const id = nextId.current++;
      const messages = messagesToSend(latest.current, text);
      dispatch({ type: "send", id, text, fromBox, replaces });
      const controller = new AbortController();
      writing.current = { id, controller };
      void request(id, messages, controller);
    },
    [dispatch, request],
  );

  /** Sends `text`, a suggestion, or with none what the box holds. */
  const send = useCallback(
    (text?: string) => ask(text ?? latest.current.draft, text === undefined),
    [ask],
  );

  const stop = useCallback(() => {
    const reply = writing.current;
    if (!reply) return;
    writing.current = null;
    reply.controller.abort();
    dispatch({ type: "stop", id: reply.id });
  }, [dispatch]);

  /** Asks the message of a cut-off reply again, in its place. */
  const tryAgain = useCallback(() => {
    const { notice, rows } = latest.current;
    const question = rows.findLast((row) => row.from === "visitor");
    if (notice !== "cut" || !question) return;
    ask(question.text, false, question.id);
  }, [ask]);

  const type = useCallback(
    (text: string) => dispatch({ type: "draft", text }),
    [dispatch],
  );

  /** Puts a recorded reply in the log, under its question. */
  const play = useCallback(
    (reply: Recordings["replies"][number], date: string) => {
      const { question, text, tokens, perSecond, threads } = reply;
      const figures = { tokens, perSecond, threads };
      const id = nextId.current++;
      dispatch({ type: "record", id, question, text, date, figures });
    },
    [dispatch],
  );

  return { state, type, wake, send, stop, tryAgain, play };
}
