"use client";

// GPT-2 Chat (#242): a conversation with the owner's program, with the speed
// story inside it. The rules of the conversation are in chat/, the texts in
// sentences.ts. This file is the window: what is where, and what a press does.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useReducedMotionConfig } from "motion/react";
import { LIMITS, SUGGESTIONS, type Recordings } from "@beself/content/gpt2";
import { isLaptopMode } from "@/lib/screenMode";
import { useStickToBottom } from "@/lib/useStickToBottom";
import type { AppProps, NoArgs } from "@/os/apps/types";
import { Button } from "@/os/ui/Button";
import { canSend, statusOf } from "./chat/conversation";
import { useChat } from "./chat/useChat";
import recordings from "./recordings.json";
import { Card, Row } from "./Row";
import {
  CARD_LIVE,
  CARD_RECORDED,
  COUNT_FROM,
  HONEST,
  OFFLINE_PLACEHOLDER,
  PLACEHOLDER,
  PRIVACY,
  STATUS,
} from "./sentences";
import { SpeedCard } from "./speed/SpeedCard";

// Real replies of the owner's program, written by its service (#241). This file
// is never edited by hand.
const RECORDINGS = recordings as Recordings;

/** An awake GPT-2 answers sooner than this, so "Waking" does not flash. */
const WAKING_AFTER_MS = 300;
/**
 * After a reply ends by itself, how long the button ignores a press: one meant
 * for Stop must not send what is half typed.
 */
const QUIET_MS = 500;

export default function ChatApp({ api }: AppProps<NoArgs>) {
  const { state, type, wake, send, stop, tryAgain, play } = useChat();
  const reduced = useReducedMotionConfig() ?? false;
  const writing = state.pending !== null;
  const offline = state.backend === "offline";

  useEffect(() => void wake(), [wake]);

  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), WAKING_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // On a laptop the visitor can type at once. On a phone that would raise the
  // keyboard over the first view.
  useEffect(() => {
    if (isLaptopMode()) inputRef.current?.focus({ preventScroll: true });
  }, []);

  // The first view starts at its top. From the first message on, the log
  // follows its bottom.
  const {
    ref: scrollerRef,
    onScroll,
    follow,
  } = useStickToBottom<HTMLDivElement>(
    state.rows.length > 0 || state.notice ? state : null,
  );

  // Whether the visitor ended the last reply, and whether the button is quiet.
  const stopped = useRef(false);
  const quiet = useRef(false);
  const wasWriting = useRef(false);
  const stopReply = useCallback(() => {
    stopped.current = true;
    stop();
  }, [stop]);
  // A layout effect, so that no press can come between the reply's end and it.
  useLayoutEffect(() => {
    if (writing) {
      wasWriting.current = true;
      stopped.current = false;
      return;
    }
    const byItself = wasWriting.current && !stopped.current;
    wasWriting.current = false;
    if (!byItself) return;
    quiet.current = true;
    const timer = setTimeout(() => (quiet.current = false), QUIET_MS);
    return () => {
      clearTimeout(timer);
      quiet.current = false;
    };
  }, [writing]);

  // Only while a reply is written: otherwise Escape is left to the OS.
  useEffect(() => {
    if (!writing) return;
    return api.registerShortcut({ combo: "Escape", handler: stopReply });
  }, [api, writing, stopReply]);

  // "How I made it fast" adds its card after the newest row, once. A question
  // and its reply have one id, and a later one is higher.
  const [cardAfter, setCardAfter] = useState<number | null>(null);
  const cardRef = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    const card = cardRef.current;
    const scroller = scrollerRef.current;
    if (cardAfter === null || !card || !scroller) return;
    // The card's top, not the log's bottom: it is read from there. offsetTop,
    // because the screen's scale does not change it.
    scroller.scrollTop = card.offsetTop - 8;
    card.focus({ preventScroll: true });
  }, [cardAfter, scrollerRef]);

  const last = state.rows.at(-1);
  // A recording comes whole, with the other suggestions under it, so the log's
  // bottom would show those. It goes to the question instead, as far as there
  // is room to.
  const recording = last?.from === "recorded" ? last.id : null;
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (recording === null || !scroller) return;
    const asked = scroller.querySelectorAll<HTMLElement>(
      '[data-row="visitor"]',
    );
    scroller.scrollTop = asked[asked.length - 1].offsetTop - 8;
  }, [recording, scrollerRef]);
  const newestReply = state.rows.findLast((row) => row.from !== "visitor");
  const speedButton = cardAfter === null &&
    !(newestReply?.from === "gpt2" && newestReply.mark === "writing") && (
      <Button onClick={() => setCardAfter(last?.id ?? 0)}>
        How I made it fast
      </Button>
    );

  const log: ReactNode[] = state.rows.map((row) => (
    <Row key={`${row.id}-${row.from}`} row={row} reduced={reduced}>
      {row === newestReply && speedButton}
    </Row>
  ));
  if (cardAfter !== null) {
    const later = state.rows.findIndex((row) => row.id > cardAfter);
    log.splice(
      later < 0 ? log.length : later,
      0,
      <Card key="speed" ref={cardRef}>
        <SpeedCard api={api} />
      </Card>,
    );
  }

  const current = statusOf(state);
  // The service's own "waking" is news at once. The window's is not.
  const status =
    current === "waking" && !state.pending?.state && !late ? null : current;
  const sentence = status && STATUS[status];
  // What a screen reader hears: the status, then the whole reply once. A
  // recording comes while "offline" stays, so it goes first.
  const spoken =
    last?.from === "recorded"
      ? last.text
      : (sentence ?? (last?.from === "gpt2" ? last.text : null));

  // The visitor's own question is brought into sight from wherever they had
  // scrolled to. A press that sends nothing moves nothing.
  const ask = (text?: string) => {
    if (canSend(state, text ?? state.draft)) follow();
    send(text);
  };

  const recordingOf = (question: string) =>
    RECORDINGS.replies.find((reply) => reply.question === question);
  const suggest = (question: string) => {
    if (!offline) return ask(question);
    const reply = recordingOf(question);
    if (reply) play(reply, RECORDINGS.date);
  };
  const suggestions = (
    <li key="suggestions">
      <ul aria-label="Suggestions" className="flex flex-wrap gap-2">
        {SUGGESTIONS.map((question) => (
          <li key={question}>
            <Button
              className="text-left"
              aria-disabled={writing || (offline && !recordingOf(question))}
              onClick={() => suggest(question)}
            >
              {question}
            </Button>
          </li>
        ))}
      </ul>
    </li>
  );

  // For the first 300 ms there is neither card nor suggestions: a card that
  // came in above them would move them as the visitor aims.
  const opened = late || state.backend !== "waking";

  const press = () => {
    if (writing) stopReply();
    else if (!quiet.current) ask();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // The Enter that picks a phone keyboard's candidate must not send.
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (!writing) ask();
  };

  return (
    <div className="flex h-full flex-col text-sm text-os-panel-fg">
      <p className="border-b border-white/10 px-4 py-2 text-xs">{HONEST}</p>
      <div
        ref={scrollerRef}
        onScroll={onScroll}
        data-scroller=""
        className="relative min-h-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto max-w-2xl">
          <ol aria-label="Conversation" className="flex flex-col gap-3 p-3">
            {opened && (
              <Card>
                <p>{offline ? CARD_RECORDED : CARD_LIVE}</p>
              </Card>
            )}
            {/* With no backend the recordings stay within reach of the newest.
                It is one item of one list, so it keeps the focus as it moves. */}
            {offline ? [...log, suggestions] : [opened && suggestions, ...log]}
          </ol>

          {/* The last thing in the scroller, and in sight however far up the
              visitor reads: a small phone has no room for it otherwise. */}
        </div>
      </div>
      <div
        data-foot=""
        className="mx-auto flex w-full max-w-2xl flex-col gap-2 border-t border-white/10 px-3 py-2"
      >
        {status && (
          <div data-status="" className="flex flex-wrap items-center gap-2">
            <p>{sentence}</p>
            {status === "cut" && (
              <Button
                onClick={() => {
                  follow();
                  tryAgain();
                  // This button goes, so the keyboard moves to Stop.
                  buttonRef.current?.focus({ preventScroll: true });
                }}
              >
                Try again
              </Button>
            )}
            {status === "owner" && (
              <Button onClick={() => api.openApp("about")}>Open About</Button>
            )}
          </div>
        )}
        <div className="flex gap-2">
          <input
            ref={inputRef}
            type="text"
            value={offline ? "" : state.draft}
            onChange={(e) => type(e.target.value)}
            onKeyDown={onKeyDown}
            readOnly={offline}
            aria-disabled={offline}
            maxLength={LIMITS.messageChars}
            aria-label={offline ? OFFLINE_PLACEHOLDER : PLACEHOLDER}
            placeholder={offline ? OFFLINE_PLACEHOLDER : PLACEHOLDER}
            autoComplete="off"
            enterKeyHint="send"
            className="min-w-0 flex-1 rounded-os-sm bg-white/10 px-2.5 py-2 text-base outline-offset-2 placeholder:text-white/60 focus-visible:outline-2 focus-visible:outline-os-accent aria-disabled:opacity-50"
          />
          {/* One button, so the keyboard keeps it when it changes. */}
          <Button
            ref={buttonRef}
            variant={writing ? "default" : "primary"}
            className="min-w-16"
            aria-disabled={!writing && (offline || state.draft.trim() === "")}
            // The second click of a double one, and a key held down, would
            // stop the reply that the first press asked for.
            onClick={(e) => e.detail < 2 && press()}
            onKeyDown={(e) => e.repeat && e.preventDefault()}
          >
            {writing ? "Stop" : "Send"}
          </Button>
        </div>
        <p className="flex justify-between gap-2 text-xs opacity-70">
          <span>{PRIVACY}</span>
          {!offline && state.draft.length >= COUNT_FROM && (
            <span data-counter="" className="tabular-nums">
              {state.draft.length}/{LIMITS.messageChars}
            </span>
          )}
        </p>
      </div>
      <p role="status" data-spoken="" className="sr-only">
        {spoken && <span key={last?.id ?? 0}>{spoken}</span>}
      </p>
    </div>
  );
}
