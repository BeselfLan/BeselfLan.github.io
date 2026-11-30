// The rows of the Terminal's log (#172): what the engine in commands.ts printed
// for one run, drawn as markup. It holds no state and reads nothing outside its
// props, so TerminalOutput.test.tsx can draw fixtures without the engine.
//
// It uses raw elements and not @/os/ui/Button: a button's padding would break
// the monospace columns the engine pads with spaces. Whitespace is kept
// (pre-wrap) for the same reason, and a long line wraps. An empty row keeps one
// line of height (`min-h-6` is the panel's `leading-6`), so the blank rows that
// separate the parts of `cat` stay.
import {
  PROMPT,
  type Block,
  type Line,
  type Segment,
  type Tone,
} from "./commands";

/** One run in the log: the echoed line and what it printed. */
export interface LogEntry {
  id: number;
  /** The line as typed, or null for the banner, which has no echo. */
  echo: string | null;
  blocks: readonly Block[];
}

// Whole literal strings, so Tailwind finds each class.
const ROW = "min-h-6 whitespace-pre-wrap wrap-break-word";
const RUN =
  "cursor-pointer text-sky-300 underline decoration-dotted underline-offset-2 focus-visible:outline-2 focus-visible:outline-os-accent";
const LINK =
  "text-sky-300 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-os-accent";
const TONE: Readonly<Record<Tone, string>> = {
  bold: "font-bold",
  prompt: "text-green-400",
};

interface Interaction {
  /** False for a run that is not the newest: its controls leave the Tab order (T4). */
  tabbable: boolean;
  onRun: (command: string) => void;
}

function SegmentView({
  segment,
  tabbable,
  onRun,
}: { segment: Segment } & Interaction) {
  // No attribute at all when tabbable, so the control keeps its natural order.
  const tabIndex = tabbable ? undefined : -1;
  switch (segment.type) {
    case "text":
      return (
        <span className={segment.tone && TONE[segment.tone]}>
          {segment.text}
        </span>
      );
    case "run":
      return (
        <button
          type="button"
          tabIndex={tabIndex}
          className={RUN}
          onClick={() => onRun(segment.command)}
        >
          {segment.label}
        </button>
      );
    case "link":
      return (
        <a
          href={segment.href}
          target="_blank"
          rel="noopener noreferrer"
          tabIndex={tabIndex}
          className={LINK}
        >
          {segment.label}
        </a>
      );
  }
}

function RowView({ line, ...interaction }: { line: Line } & Interaction) {
  return (
    <div data-terminal-line="" className={ROW}>
      {/* A row never reorders, so the index is a stable key. */}
      {line.map((segment, i) => (
        <SegmentView key={i} segment={segment} {...interaction} />
      ))}
    </div>
  );
}

function BlockView({ block, ...interaction }: { block: Block } & Interaction) {
  if (block.type === "lines") {
    return (
      <>
        {block.lines.map((line, i) => (
          <RowView key={i} line={line} {...interaction} />
        ))}
      </>
    );
  }
  // The logo stacks above the info when the panel is narrow: a container query
  // on the panel, in screen units, so only a phone stacks (a laptop window is
  // 760 wide).
  return (
    <div data-terminal-neofetch="" className="flex gap-4 @max-[480px]:flex-col">
      <pre aria-hidden="true" className="font-mono text-green-400">
        {block.logo.join("\n")}
      </pre>
      <div>
        {block.info.map((line, i) => (
          <RowView key={i} line={line} {...interaction} />
        ))}
      </div>
    </div>
  );
}

export function EntryView({
  entry,
  tabbable,
  onRun,
}: {
  entry: LogEntry;
  tabbable: boolean;
  onRun: (command: string) => void;
}) {
  return (
    <div data-terminal-entry="">
      {entry.echo !== null && (
        <div data-terminal-echo="" className={ROW}>
          <span className="text-green-400">{PROMPT}</span>
          {entry.echo}
        </div>
      )}
      {entry.blocks.map((block, i) => (
        <BlockView key={i} block={block} tabbable={tabbable} onRun={onRun} />
      ))}
    </div>
  );
}
