"use client";

// The Terminal's panel (#172): it shows what the engine in commands.ts prints,
// and runs what the visitor types or clicks. It reaches the OS only through api
// (plan 3.4), and every fact comes from api.content (D6).
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type UIEvent,
} from "react";
import type { AppProps, NoArgs } from "@/os/apps/types";
import {
  BANNER,
  complete,
  execute,
  parse,
  PROMPT,
  type Block,
  type TerminalEnv,
} from "./commands";
import { addToHistory, readHistory } from "./history";
import { isLaptopMode } from "./screenMode";
import { createTerminalSearch } from "./searchLoader";
import { EntryView, type LogEntry } from "./TerminalOutput";

// The log's first entry: the banner, with no echo.
const FIRST_ENTRY: LogEntry = {
  id: 0,
  echo: null,
  blocks: [{ type: "lines", lines: [BANNER] }],
};

// How far from the bottom still counts as at the bottom, in pixels.
const STICK_SLOP = 8;

/** What a run that threw prints. It follows the engine's `notAvailable` wording. */
function failure(line: string): Block {
  const word = parse(line)?.word ?? "terminal";
  return {
    type: "lines",
    lines: [
      [
        {
          type: "text",
          text: `${word}: something went wrong. Try again.`,
        },
      ],
    ],
  };
}

export default function TerminalApp({ api }: AppProps<NoArgs>) {
  const [entries, setEntries] = useState<LogEntry[]>([FIRST_ENTRY]);
  const [value, setValue] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);
  // Each run chains onto the one before, so an `open` that waits for the search
  // to load never prints after a later command.
  const queue = useRef<Promise<void>>(Promise.resolve());
  // Whether the visitor was at the bottom of the log at the last scroll.
  const stick = useRef(true);
  // The history line the input shows, or null while it shows what was typed.
  // `draft` is that typed text, kept while the visitor walks the history.
  const cursor = useRef<number | null>(null);
  const draft = useRef("");
  // False once the panel has unmounted. A run that was still waiting (an `open`
  // whose search was loading) then applies no effect and prints nothing, and
  // the runs queued after it do not start: a closed window is gone (D13). The
  // effect sets it true again on mount, so Strict Mode's second run turns it
  // back on.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Nothing loads until the first `open` or `search`.
  const search = useMemo(
    () => createTerminalSearch(api.content),
    [api.content],
  );
  const env = useMemo<TerminalEnv>(
    () => ({ content: api.content, search }),
    [api.content, search],
  );

  // One run. It never rejects: a failure is a line in the log, and the runs
  // after it still go. The effect comes before the entry, so a failed `open`
  // never prints "Opening ...".
  const runOne = async (line: string): Promise<void> => {
    if (!mounted.current) return;
    let blocks: readonly Block[];
    try {
      const result = await execute(line, env);
      if (!mounted.current) return;
      const { effect } = result;
      if (effect?.type === "clear") {
        setEntries([]);
        return;
      }
      if (effect?.type === "open") {
        if (effect.args === undefined) api.openApp(effect.appId);
        else api.openApp(effect.appId, effect.args);
      } else if (effect?.type === "exit") {
        api.close();
      }
      blocks = result.blocks;
    } catch {
      blocks = [failure(line)];
    }
    const id = nextId.current++;
    setEntries((prev) => [...prev, { id, echo: line, blocks }]);
  };

  const run = (line: string) => {
    addToHistory(line);
    cursor.current = null;
    queue.current = queue.current.then(() => runOne(line));
  };

  // Up, Down and Tab act only with no modifier, and nothing else is handled:
  // no Ctrl+C and no Ctrl+L (T2), and Shift+Tab always moves focus. It never
  // calls stopPropagation, so the OS's own keys still hear every press.
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // The Enter that picks a phone keyboard's candidate must not run the line.
    if (e.nativeEvent.isComposing) return;
    const plain = !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
    switch (e.key) {
      case "Enter":
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        // `exit` closes the window while this key is still down, and the focus
        // moves to the dock's icon. The browser's keypress would then land on
        // that button and open the Terminal again, so the key is taken here.
        e.preventDefault();
        run(value);
        setValue("");
        draft.current = "";
        return;
      case "ArrowUp": {
        if (!plain) return;
        e.preventDefault();
        const history = readHistory();
        if (history.length === 0) return;
        let next: number;
        if (cursor.current === null) {
          draft.current = value;
          next = history.length - 1;
        } else {
          next = Math.max(0, Math.min(cursor.current, history.length - 1) - 1);
        }
        cursor.current = next;
        setValue(history[next]);
        return;
      }
      case "ArrowDown": {
        if (!plain) return;
        e.preventDefault();
        if (cursor.current === null) return;
        const history = readHistory();
        if (cursor.current < history.length - 1) {
          cursor.current += 1;
          setValue(history[cursor.current]);
        } else {
          cursor.current = null;
          setValue(draft.current);
        }
        return;
      }
      case "Tab": {
        if (!plain) return;
        // Only with the caret at the end and nothing selected. Otherwise, and
        // when there is nothing to complete, Tab moves focus as it always does
        // (T1): the desktop's focusOrder skips a Tab that was prevented.
        const { selectionStart, selectionEnd } = e.currentTarget;
        if (selectionStart !== value.length || selectionEnd !== value.length) {
          return;
        }
        const next = complete(value, api.content);
        if (next === null) return;
        e.preventDefault();
        setValue(next);
        return;
      }
    }
  };

  // On a laptop the visitor can type at once. On a phone (the fullscreen mode,
  // T3) nothing takes focus on open, because that would raise the keyboard: the
  // input focuses only when it is tapped. The mode is read here, in an effect,
  // and never in render (plan 9, hydration).
  useEffect(() => {
    if (isLaptopMode()) inputRef.current?.focus({ preventScroll: true });
  }, []);

  // A click on the panel focuses the input, as in a real terminal, on a laptop
  // only: on a phone a tap on the output would raise the keyboard, so only a tap
  // on the input itself focuses it (T3). It does not steal a click that is
  // already doing something, a button, a link or the input, and it leaves the
  // click of a visitor who is selecting text (T2: the email, to copy it).
  // `getSelection` is read here, in the handler, and never in render.
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!isLaptopMode()) return;
    if (e.target instanceof Element && e.target.closest("button, a, input")) {
      return;
    }
    if (window.getSelection()?.isCollapsed === false) return;
    inputRef.current?.focus({ preventScroll: true });
  };

  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    stick.current =
      el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_SLOP;
  };

  // After each change to the log, stay at the bottom if the visitor was there.
  // `scrollTo` is not used: jsdom has none.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [entries]);

  return (
    <div
      data-terminal=""
      ref={rootRef}
      onScroll={onScroll}
      onClick={onClick}
      className="@container h-full overflow-y-auto bg-black p-3 font-mono text-base leading-6 text-os-panel-fg"
    >
      <div role="log" aria-live="polite" aria-label="Terminal output">
        {entries.map((entry, i) => (
          <EntryView
            key={entry.id}
            entry={entry}
            tabbable={i === entries.length - 1}
            onRun={run}
          />
        ))}
      </div>
      <div className="flex">
        <span
          aria-hidden="true"
          className="shrink-0 whitespace-pre text-green-400"
        >
          {PROMPT}
        </span>
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label="Terminal command"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-base caret-green-400 outline-none"
        />
      </div>
    </div>
  );
}
