"use client";

import { staticContent } from "@/content/static";
import { getApp } from "../apps/registry";
import { useOS } from "../store";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { APP_GRID_ID } from "./appGrid";
import {
  hideStartHere,
  openStartHereRow,
  START_HERE_ROWS,
  START_HERE_TITLE,
  startHereLinks,
  useStartHereHidden,
} from "./startHere";

// The "Start here" card (#165): a panel on the wallpaper layer that points a
// visitor to Projects, Skills, Experience and About, and links to GitHub,
// LinkedIn and email (#195), whose addresses come from the content package. It is not a window: it has no title
// bar, no dock icon, nothing in it drags, and Alt+Tab and the App Grid do not
// know it. Desktop renders it before the window layer, so every window and
// every later layer paints over it.
//
// Placement is in screen units. On a laptop it sits top right under the top
// bar (32 units, plus a 16 unit gap, as the toast region starts at 48), clear
// of the dock on the left. In fullscreen it spans the width with the toasts'
// 16 unit gutter and rises 192 units above the bottom: the signature sits 88
// up and is about 89 tall where its tagline wraps, with a gap above that. A
// short screen caps it below the top bar and scrolls. It has no entrance
// animation, so axe never meets it mid-fade and there is no reduced-motion
// branch.
//
// Colours are the toasts' tokens, with no hex, so a theme that redefines the
// tokens repaints the card.

// Whole literal strings, so Tailwind finds every class.
const LAPTOP =
  "absolute right-4 top-12 w-[280px] rounded-os-md bg-os-panel/95 p-3 text-os-panel-fg shadow-os-popover";
const FULLSCREEN =
  "absolute inset-x-4 bottom-[192px] max-h-[calc(100%-240px)] overflow-y-auto rounded-os-md bg-os-panel/95 p-3 text-os-panel-fg shadow-os-popover";
const ROW =
  "flex w-full items-center gap-3 rounded-os-md p-2 text-left outline-offset-2 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-os-accent";
// The panel's own text colour with an underline: the orange accent is close to
// 4.5:1 on this panel.
const LINKS = "mt-1 flex gap-1 border-t border-white/10 pt-1";
const LINK =
  "flex flex-1 items-center justify-center rounded-os-sm px-2 py-1.5 text-sm font-medium underline underline-offset-2 outline-offset-2 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-os-accent";

export function StartHere() {
  const hidden = useStartHereHidden();
  const mode = useOS((s) => s.windows.mode);
  if (hidden) return null;

  return (
    <aside
      data-start-here=""
      data-mode={mode}
      aria-label={START_HERE_TITLE}
      // Like the dock's background: the browser's menu never shows here, and the
      // desktop's own menu does not open over the card. A link keeps the
      // browser's menu, so a visitor can copy the address.
      onContextMenu={(e) => {
        if (!(e.target as Element).closest("a")) e.preventDefault();
      }}
      className={mode === "fullscreen" ? FULLSCREEN : LAPTOP}
    >
      <h2 className="px-2 pb-1 pr-10 text-sm font-semibold">
        {START_HERE_TITLE}
      </h2>
      {START_HERE_ROWS.map((row) => (
        <button
          key={row.id}
          type="button"
          data-start-here-row={row.id}
          onClick={() => openStartHereRow(row)}
          className={ROW}
        >
          <Icon src={getApp(row.appId)!.icon} size={32} />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{row.label}</span>{" "}
            <span className="block text-xs text-os-panel-fg/80">
              {row.line}
            </span>
          </span>
        </button>
      ))}
      <div role="group" aria-label="Links" className={LINKS}>
        {startHereLinks(staticContent.profile()).map((link) => (
          <a
            key={link.id}
            href={link.href}
            target={link.newTab ? "_blank" : undefined}
            rel={link.newTab ? "noopener noreferrer" : undefined}
            className={LINK}
          >
            {link.label}
            {link.newTab && (
              <>
                {" "}
                <span className="sr-only">(opens in a new tab)</span>
              </>
            )}
          </a>
        ))}
      </div>
      <Button
        variant="ghost"
        aria-label={`Hide ${START_HERE_TITLE}`}
        className="absolute right-2 top-2 px-2"
        onClick={(e) => {
          hideStartHere();
          // Enter and Space fire a click with no pointer, and the button is
          // about to leave the DOM. Focus goes to the control just before the
          // card in Tab order. After a press, focus is left alone (#146).
          if (e.detail === 0) {
            document
              .querySelector<HTMLElement>(
                `[data-dock] [aria-controls="${APP_GRID_ID}"]`,
              )
              ?.focus();
          }
        }}
      >
        <Icon>
          <path d="M18 6L6 18M6 6l12 12" />
        </Icon>
      </Button>
    </aside>
  );
}
