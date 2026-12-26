"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { gridApps } from "../apps/registry";
import { os, useOS } from "../store";
import { Icon } from "../ui/Icon";
import { APP_GRID_ID } from "./appGrid";

export type AppGridMode = "apps" | "windows";

// Launching closes the grid too, so the window that opens is not hidden.
function launch(id: string): void {
  os.windows.openApp(id);
  os.shell.setActivitiesOpen(false);
}

// Whole literal selector: the grid's tiles, in registry (and DOM) order.
const TILE = "[data-app-grid-tile]";

// A press that lands on a tile is not a press on the backdrop. The gaps between
// the tiles are backdrop.
const isBackdrop = (target: EventTarget): boolean =>
  target instanceof Element && target.closest(TILE) === null;

const tilesIn = (dialog: HTMLElement): HTMLElement[] => [
  ...dialog.querySelectorAll<HTMLElement>(TILE),
];

const isBody = (el: Element | null): boolean =>
  el === null || el === document.body || el === document.documentElement;

// Mounted only while the grid is open, so every open starts on the first tile.
function GridBody() {
  const reducedSetting = useOS((s) => s.settings.reducedMotion);
  const systemReduced = useReducedMotion();
  const reduced =
    reducedSetting === "on" || (reducedSetting === "system" && !!systemReduced);

  const dialogRef = useRef<HTMLDivElement>(null);

  // Focus the first tile on open (S4), and give focus back on close, but only
  // when focus was lost with the grid: it sat on the body, or inside the dialog
  // that is going away. Something outside that took focus first, such as the
  // top bar's search field (a click on it closes the grid), keeps it. It reads
  // the active element here and not during render, and the cleanup makes Strict
  // Mode's second mount end the same way.
  useEffect(() => {
    const previous = document.activeElement;
    const dialog = dialogRef.current;
    if (dialog) tilesIn(dialog)[0]?.focus();
    return () => {
      const active = document.activeElement;
      const lost =
        isBody(active) ||
        !active?.isConnected ||
        (dialog !== null && active !== null && dialog.contains(active));
      if (lost && previous instanceof HTMLElement && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  // The tiles are one line in the DOM, so the keys move along it: Right and
  // Down go to the next tile, Left and Up to the previous one, and both wrap.
  // Enter and Space stay the button's own click. Esc and Super are not handled
  // here: the global shortcuts already close the grid from a tile.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing) return;
    const target = e.target;
    if (!(target instanceof Element) || target.closest(TILE) === null) return;
    const tiles = tilesIn(e.currentTarget);
    const at = tiles.findIndex((t) => t === target.closest(TILE));
    let next: number;
    switch (e.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = (at + 1) % tiles.length;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = (at - 1 + tiles.length) % tiles.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = tiles.length - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    tiles[next]?.focus();
  };

  const onBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    if (isBackdrop(e.target)) os.shell.setActivitiesOpen(false);
  };

  return (
    <motion.div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Applications"
      initial={reduced ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15, ease: "easeOut" }}
      onClick={onBackdropClick}
      onKeyDown={onKeyDown}
      className="absolute inset-0 flex flex-col items-center bg-black/55 px-8 pt-16 backdrop-blur-md"
    >
      <div className="flex flex-wrap justify-center gap-6">
        {gridApps.map((app) => (
          <button
            key={app.id}
            type="button"
            data-app-grid-tile={app.id}
            data-opens-app={app.id}
            onClick={() => launch(app.id)}
            className="flex w-28 flex-col items-center gap-2 rounded-os-md p-2 text-sm text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-os-accent"
          >
            <Icon src={app.icon} size={72} />
            <span>{app.name}</span>
          </button>
        ))}
      </div>
    </motion.div>
  );
}

/**
 * The App Grid (plan 4.4): a blurred overlay over everything below the top
 * bar, with one tile per app. It opens on `shell.activitiesOpen`, which
 * Activities, Show Applications and Super toggle, with focus on its first
 * tile. The arrow keys, Home and End move between the tiles and Enter launches
 * one. It has no search field of its own: the top bar's search finds apps too
 * (#175, which replaced plan 4.4's field).
 *
 * The root is always in the DOM, because Activities and Show Applications name
 * it in `aria-controls`; only its content mounts while it is open. `mode`
 * "windows" will show window thumbnails once they exist; until then it draws
 * the apps grid, as "apps" does.
 */
export function AppGrid({ mode = "apps" }: { mode?: AppGridMode }) {
  const open = useOS((s) => s.shell.activitiesOpen);
  return (
    <div
      id={APP_GRID_ID}
      data-app-grid=""
      data-mode={mode}
      hidden={!open}
      className="absolute inset-x-0 top-top-bar bottom-0"
    >
      {open && <GridBody />}
    </div>
  );
}
