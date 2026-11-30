"use client";

// The Terminal's panel (#172): it shows what the engine in commands.ts prints,
// and runs what the visitor types or clicks. It reaches the OS only through api
// (plan 3.4), and every fact comes from api.content (D6).
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type UIEvent,
} from "react";
import type { AppProps, NoArgs } from "@/os/apps/types";
import {
  BANNER,
  execute,
  parse,
  PROMPT,
  type Block,
  type TerminalEnv,
} from "./commands";
import { addToHistory } from "./history";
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
    let blocks: readonly Block[];
    try {
      const result = await execute(line, env);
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
    queue.current = queue.current.then(() => runOne(line));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      run(value);
      setValue("");
    }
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
