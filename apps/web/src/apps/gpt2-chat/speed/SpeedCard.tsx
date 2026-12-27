"use client";

// The card that "How I made it fast" adds to the chat: what the owner did, one
// button, and a live race between the two matrix loops (#198's window, moved
// here by #242). A visitor who is not an engineer reads the top first, so the
// code is closed and the small print comes last. Every figure names its
// machine and comes from the README of GPT2-In-Cpp.
import { useRef } from "react";
import { useReducedMotionConfig } from "motion/react";
import type { AppProps, NoArgs } from "@/os/apps/types";
import { Button } from "@/os/ui/Button";
import { CODE, type CodeLine } from "./code";
import { answerSentence, barShares, raceSentence, speedRatio } from "./result";
import { useRace, type RaceState } from "./useRace";

const REPORT = "https://github.com/BeselfLan/GPT2-In-Cpp#optimization-report";

const SIDES = [
  ["original", "Original loops"],
  ["swapped", "Swapped loops"],
] as const;

// Tokens a second, without and with the cache, on the owner's server.
const CACHE = [
  ["Without the cache", 2.1],
  ["With the cache", 25.8],
] as const;

function Bars({ state, reduced }: { state: RaceState; reduced: boolean }) {
  const report =
    state.status === "running" || state.status === "done" ? state.report : null;
  const shares = report
    ? barShares(report.original.rows, report.swapped.rows, report.target)
    : { original: 0, swapped: 0 };
  return (
    <div className="flex flex-col gap-2">
      {SIDES.map(([side, label]) => (
        <div key={side} data-bar={side} className="flex flex-col gap-1">
          <div className="flex justify-between gap-2">
            <span className="font-medium">{label}</span>
            <span data-bar-count="" className="tabular-nums">
              {(report?.[side].rows ?? 0).toLocaleString("en-US")} rows
            </span>
          </div>
          <div
            aria-hidden="true"
            className="h-5 overflow-hidden rounded-os-sm bg-white/10"
          >
            <div
              data-bar-fill=""
              className={`h-full ${side === "swapped" ? "bg-os-accent" : "bg-white/60"}${
                reduced ? "" : " transition-[width] duration-100 ease-linear"
              }`}
              style={{ width: `${shares[side] * 100}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function Result({ state }: { state: RaceState }) {
  if (state.status === "hidden") {
    return <p>Stopped because the page was hidden. Run it again.</p>;
  }
  if (state.status === "failed") {
    return <p>The race could not run in this browser.</p>;
  }
  // Idle and running: what the bars mean.
  if (state.status !== "done") {
    return <p>The longer bar gets more math done in the same time.</p>;
  }
  const { original, swapped, difference } = state.report;
  return (
    <>
      <p className="text-base font-semibold text-os-accent">
        {raceSentence(speedRatio(original, swapped))}
      </p>
      <p>{answerSentence(difference)}</p>
      <p>
        In the C++ program this step gave 4.2x (24.0 s to 5.7 s, on a server).
        Compiler settings, SIMD and threads did the rest.
      </p>
    </>
  );
}

function CodePanel({ title, lines }: { title: string; lines: CodeLine[] }) {
  return (
    <figure className="flex min-w-0 flex-col gap-1">
      <figcaption className="text-xs font-semibold">{title}</figcaption>
      <pre className="flex-1 rounded-os-sm bg-black/30 py-2 pr-1 font-mono text-[11px] whitespace-pre-wrap">
        <code>
          {lines.map((line, i) =>
            // The border as well as the tint: colour is not the only sign.
            line.swapped ? (
              <mark
                key={i}
                className="block border-l-4 border-os-accent bg-os-accent/25 pl-1 text-inherit"
              >
                {line.text}
              </mark>
            ) : (
              <span
                key={i}
                className="block border-l-4 border-transparent pl-1"
              >
                {line.text}
              </span>
            ),
          )}
        </code>
      </pre>
    </figure>
  );
}

export function SpeedCard({ api }: Pick<AppProps<NoArgs>, "api">) {
  const { state, start } = useRace(api);
  const reduced = useReducedMotionConfig() ?? false;
  const running = state.status === "running";
  const resultRef = useRef<HTMLDivElement>(null);
  const race = () => {
    start();
    // On a small phone the bars are below the fold. Only the log scrolls:
    // scrollIntoView would move the whole desktop as well.
    const result = resultRef.current;
    const scroller = result?.closest("[data-scroller]");
    if (!result || !scroller) return;
    const end = result.offsetTop + result.offsetHeight - scroller.clientHeight;
    if (scroller.scrollTop < end) scroller.scrollTop = end;
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-xl font-semibold">
          I made my GPT-2 program about 20x faster.
        </h3>
        <p>
          A 64-token run went from 13.4 s to 0.65 s on my laptop. It took
          several steps. Swapping two loops came first and helped most. Race
          that one step on your device.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {/* aria-disabled, not disabled: the button keeps the keyboard. */}
        <Button
          variant="primary"
          className="px-5 py-2"
          aria-disabled={running}
          onClick={race}
        >
          {running
            ? "Racing..."
            : state.status === "done"
              ? "Race again"
              : "Race them"}
        </Button>
        {/* Its room is kept: on a narrow phone it has a line of its own. */}
        <span
          className={`opacity-70${state.status === "idle" ? "" : " invisible"}`}
        >
          Takes about 5 seconds.
        </span>
      </div>

      <Bars state={state} reduced={reduced} />

      {/* Always there, with its room kept, so a result moves nothing. */}
      <div
        ref={resultRef}
        role="status"
        className="flex min-h-[6rem] flex-col gap-1 max-sm:min-h-[9rem]"
      >
        <Result state={state} />
      </div>

      <div
        data-cache=""
        className="flex flex-col gap-2 border-t border-white/10 pt-3"
      >
        <p>
          A cache then made writing 48 tokens 12x faster: 2.1 to 25.8 tokens a
          second (on a server).
        </p>
        {CACHE.map(([label, speed]) => (
          <div
            key={label}
            className="grid grid-cols-[8rem_1fr_3rem] items-center gap-2 text-xs"
          >
            <span>{label}</span>
            <div aria-hidden="true" className="h-2 bg-white/10">
              <div
                className="h-full bg-white/60"
                style={{ width: `${(speed / CACHE[1][1]) * 100}%` }}
              />
            </div>
            <span className="text-right tabular-nums">{speed}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2 border-t border-white/10 pt-3">
        <h4 className="text-base font-semibold">The swap</h4>
        <details>
          <summary className="cursor-pointer rounded-os-sm text-os-accent outline-offset-2 focus-visible:outline-2 focus-visible:outline-os-accent">
            Show the two loops
          </summary>
          <p className="py-2">
            The two highlighted lines traded places, so the program reads memory
            in order.
          </p>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-2">
            {SIDES.map(([side, label]) => (
              <CodePanel key={side} title={label} lines={[...CODE[side]]} />
            ))}
          </div>
        </details>
      </div>

      <p className="text-xs">
        The race runs a JavaScript version of these two loops on random numbers.
        It does not run GPT-2 itself. One row is one token (a piece of a word)
        through a layer of 768 x 3,072 numbers, a size GPT-2 uses.{" "}
        <a
          href={REPORT}
          target="_blank"
          rel="noopener noreferrer"
          className="text-os-accent underline underline-offset-2 outline-offset-2 hover:brightness-110 focus-visible:outline-2 focus-visible:outline-os-accent"
        >
          Read the optimization report{" "}
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </p>

      <p>
        Odd answers are GPT-2&apos;s own: my program&apos;s top predictions
        matched PyTorch&apos;s at all 20 test positions.
      </p>
      <p>
        Claude generated the server, the tokenizer and the code that picks each
        word.
      </p>
    </div>
  );
}
