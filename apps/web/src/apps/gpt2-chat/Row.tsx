// One row of the log. Who is speaking is marked twice, by a caption and by
// shape (D3): the visitor's bubble on the right, GPT-2's on the left, and a
// card as wide as the log for what comes from Beself.
import type { ReactNode, Ref } from "react";
import type { Row as LogRow } from "./chat/conversation";
import { CAPTION, CUT_SHORT, dayOf, figuresText } from "./sentences";

function Caption({ children }: { children: ReactNode }) {
  return <p className="text-xs font-semibold opacity-70">{children}</p>;
}

/** What Beself wrote: the first card and "How I made it fast". */
export function Card({
  children,
  ref,
}: {
  children: ReactNode;
  ref?: Ref<HTMLLIElement>;
}) {
  return (
    <li
      ref={ref}
      // Takes the focus of the button that added it.
      tabIndex={ref ? -1 : undefined}
      data-row="beself"
      className="flex flex-col gap-2 rounded-os-lg border border-white/15 p-3 outline-offset-2 focus-visible:outline-2 focus-visible:outline-os-accent"
    >
      <Caption>{CAPTION.beself}</Caption>
      {children}
    </li>
  );
}

const BUBBLE = "max-w-[85%] rounded-os-lg px-3 py-2 break-words";

function captionOf(row: LogRow): string {
  if (row.from === "visitor") return CAPTION.visitor;
  if (row.from === "recorded") return `${CAPTION.recorded} ${dayOf(row.date)}`;
  return row.mark === "cut" || row.mark === "stopped"
    ? `${CAPTION.live} · ${CUT_SHORT[row.mark]}`
    : CAPTION.live;
}

export function Row({
  row,
  reduced,
  children,
}: {
  row: LogRow;
  /** With reduced motion the caret does not blink. */
  reduced: boolean;
  /** What goes under the newest reply. */
  children?: ReactNode;
}) {
  const visitor = row.from === "visitor";
  return (
    <li
      data-row={row.from}
      className={`flex flex-col gap-1 ${visitor ? "items-end" : "items-start"}`}
    >
      <Caption>{captionOf(row)}</Caption>
      <p
        data-row-text=""
        className={`${BUBBLE} ${
          visitor
            ? "rounded-br-none bg-os-accent text-os-dark"
            : "rounded-bl-none bg-white/10"
        }`}
      >
        {row.text}
        {row.from === "gpt2" && row.mark === "writing" && (
          <span
            data-caret=""
            aria-hidden="true"
            className={reduced ? "" : "animate-pulse"}
          >
            ▍
          </span>
        )}
      </p>
      {row.from !== "visitor" && row.figures && (
        <p className="text-xs tabular-nums opacity-70">
          {figuresText(row.figures)}
        </p>
      )}
      {children}
    </li>
  );
}
