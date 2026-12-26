"use client";

import { motion, useReducedMotion } from "motion/react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import { flushSync } from "react-dom";
import { shortcuts } from "../input/shortcuts";
import { os, useOS } from "../store";
import { Icon } from "../ui/Icon";
import {
  loadSearch,
  openResult,
  SEARCH_LABEL,
  SEARCH_PLACEHOLDER,
  searchView,
  shortcutHint,
  type SearchEngine,
  type SearchIcon,
  type SearchView,
} from "./topBarSearch";

// The top bar's search field (#171 D1 to D7, #175): a combobox over #174's
// model. This file draws it and runs the keys; `topBarSearch.ts` holds the
// copy, the rows and the call that opens one. The state lives in
// `useSearchBox`, the dropdown's content in `SearchPanel`, the list keys in
// `handleListKey`, the `aria-activedescendant` in `activeDescendant` and the
// global keys in `useSearchShortcuts`. All five are exported so that the phone
// sheet (#177, SearchSheet.tsx) reuses them with its own input and its own
// Escape, blur and close rules, and the two never drift apart.
//
// Nothing here imports `lib/search` or the content as a value: the engine
// arrives through the `load` prop, whose default is #174's `loadSearch`
// (a dynamic `import()` on the first focus or hover, D6).

// Whole literal strings, so Tailwind finds every class.
const INPUT =
  "h-6 w-full rounded-os-sm bg-white/10 pl-7 pr-2 text-sm text-ellipsis text-white placeholder:text-white/60 outline-offset-2 focus-visible:outline-2 focus-visible:outline-os-accent";
const HINT =
  "pointer-events-none absolute top-1/2 right-1.5 -translate-y-1/2 rounded-os-sm border border-white/20 px-1.5 text-xs leading-4 text-white/70";
const PANEL =
  "absolute top-full left-0 mt-1 w-90 rounded-os-md bg-os-panel p-1 text-os-panel-fg shadow-os-popover";
const CHIP =
  "cursor-pointer rounded-full bg-white/10 px-2.5 py-0.5 text-xs aria-selected:bg-os-accent aria-selected:text-os-dark";
const ROW =
  "flex cursor-pointer items-center gap-3 rounded-os-sm px-2 py-1.5 aria-selected:bg-white/10";

// What a queued Enter keeps: the text it ran against, and the caller's close.
interface Queued {
  query: string;
  close?: () => void;
}

/** The state of one search box. The laptop field uses it, and #177's phone sheet reuses it. */
export interface SearchBox {
  query: string;
  /** Sets the text, opens the box, clears the highlight and drops a queued Enter. */
  setQuery(text: string): void;
  open: boolean;
  /** Closing also clears the highlight. */
  setOpen(open: boolean): void;
  /** searchView(query, engine), memoised on both. */
  view: SearchView;
  /** open, and the view is "examples" or "results": the listbox shows options. */
  expanded: boolean;
  /** open, and the view is not "pending": the panel is drawn. */
  shown: boolean;
  /** "results": the picked row, else 0 (S1). "examples": the picked chip or null. Otherwise null. */
  active: number | null;
  /** How many options the listbox shows now: 4 chips, the rows, or 0. */
  count: number;
  setActive(index: number | null): void;
  /** Moves the highlight and wraps. From null, 1 goes to the first option and -1 to the last. */
  move(dir: 1 | -1): void;
  /** Starts the load once. A failed load is forgotten, so the next call tries again. */
  ensureLoaded(): void;
  /** A chip fills the text. A row calls openResult(row.result, …): its close resets the box, then runs `close`. */
  choose(index: number, close?: () => void): void;
  /** Enter: chooses `active`; or, while loading with text, queues the top row. Returns whether it did either. */
  enter(close?: () => void): boolean;
  /** Drops a queued Enter. */
  cancelQueued(): void;
}

/**
 * The state of one search box over a loader. Refs are read and written only in
 * handlers and promise callbacks, never during render.
 */
export function useSearchBox(load: () => Promise<SearchEngine>): SearchBox {
  const [query, setQueryState] = useState("");
  const [open, setOpenState] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [engine, setEngine] = useState<SearchEngine | null>(null);
  const loading = useRef(false);
  const queued = useRef<Queued | null>(null);

  const setQuery = useCallback((text: string) => {
    setQueryState(text);
    setOpenState(true);
    setPicked(null);
    queued.current = null;
  }, []);

  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    if (!next) setPicked(null);
  }, []);

  const cancelQueued = useCallback(() => {
    queued.current = null;
  }, []);

  // What a chosen row's open runs, inside its flushSync: the box starts over.
  const reset = useCallback(() => {
    setQueryState("");
    setOpenState(false);
    setPicked(null);
    queued.current = null;
  }, []);

  const view = useMemo(() => searchView(query, engine), [query, engine]);
  const expanded =
    open && (view.type === "examples" || view.type === "results");
  const shown = open && view.type !== "pending";

  let active: number | null = null;
  let count = 0;
  if (view.type === "results") {
    count = view.rows.length;
    active = Math.min(picked ?? 0, count - 1);
  } else if (view.type === "examples") {
    count = view.queries.length;
    active = picked === null ? null : Math.min(picked, count - 1);
  }
  if (!expanded) count = 0;

  const ensureLoaded = () => {
    if (engine !== null || loading.current) return;
    loading.current = true;
    load().then(
      (loaded) => {
        loading.current = false;
        setEngine(loaded);
        // An Enter that came before the load: open the top row of the text it
        // ran against. A change of text or a blur dropped it already.
        const wait = queued.current;
        queued.current = null;
        const row = wait === null ? undefined : loaded.rows(wait.query)[0];
        if (wait !== null && row !== undefined) {
          openResult(row.result, () => {
            reset();
            wait.close?.();
          });
        }
      },
      () => {
        loading.current = false;
        queued.current = null;
      },
    );
  };

  const choose = (index: number, close?: () => void) => {
    if (view.type === "examples") {
      const text = view.queries[index];
      if (text === undefined) return;
      // A chip only fills the field: the search it runs shows its rows.
      setQuery(text);
      ensureLoaded();
      return;
    }
    const row = view.type === "results" ? view.rows[index] : undefined;
    if (row === undefined) return;
    openResult(row.result, () => {
      reset();
      close?.();
    });
  };

  const enter = (close?: () => void): boolean => {
    if (view.type === "pending") {
      if (query.trim() === "") return false;
      queued.current = { query, close };
      return true;
    }
    if (active === null || !expanded) return false;
    choose(active, close);
    return true;
  };

  const move = (dir: 1 | -1) => {
    if (count === 0) return;
    setPicked(
      active === null
        ? dir === 1
          ? 0
          : count - 1
        : (active + dir + count) % count,
    );
  };

  return {
    query,
    setQuery,
    open,
    setOpen,
    view,
    expanded,
    shown,
    active,
    count,
    setActive: setPicked,
    move,
    ensureLoaded,
    choose,
    enter,
    cancelQueued,
  };
}

/** The id of the option `key` in the listbox `listId`. */
export function optionId(listId: string, key: string): string {
  return `${listId}-${key}`;
}

// The key of the option at `index`: a chip's position, or a row's own key.
function optionKey(view: SearchView, index: number): string | null {
  if (view.type === "examples") return `try-${index}`;
  if (view.type === "results") return view.rows[index]?.key ?? null;
  return null;
}

/**
 * The active option's id for the input's `aria-activedescendant`, or undefined
 * while the listbox is closed or has no active option.
 */
export function activeDescendant(
  box: SearchBox,
  listId: string,
): string | undefined {
  const key = box.active === null ? null : optionKey(box.view, box.active);
  return box.expanded && key !== null ? optionId(listId, key) : undefined;
}

/**
 * The keys that move through a search box's list, shared by the laptop field
 * and the phone sheet. Returns whether it handled the key, and the caller then
 * stops: a key of an IME composition or with Ctrl, Alt or Meta is "handled" by
 * doing nothing, the arrows move or reopen the list (Shift keeps the caret
 * keys), and Enter opens the active option. Escape is not here: what it closes
 * differs between the field and the sheet.
 */
export function handleListKey(
  box: SearchBox,
  e: KeyboardEvent<HTMLInputElement>,
): boolean {
  if (e.nativeEvent.isComposing || e.ctrlKey || e.altKey || e.metaKey) {
    return true;
  }
  switch (e.key) {
    case "ArrowDown":
    case "ArrowUp":
      if (e.shiftKey) return true;
      e.preventDefault();
      if (!box.open) box.setOpen(true);
      else box.move(e.key === "ArrowDown" ? 1 : -1);
      return true;
    case "Enter":
      if (box.enter()) e.preventDefault();
      return true;
    default:
      return false;
  }
}

function RowIcon({ icon }: { icon: SearchIcon | null }): ReactElement {
  if (icon?.type === "image") {
    return <Icon src={icon.src} size={20} className="shrink-0" />;
  }
  if (icon?.type === "ring") {
    // A disc in the panel's light colour, ringed in the skill's own colour.
    return (
      <span
        data-search-ring=""
        aria-hidden="true"
        style={{ borderColor: icon.color }}
        className="size-5 shrink-0 rounded-full border-[3px] bg-os-panel-fg"
      />
    );
  }
  return <span aria-hidden="true" className="size-5 shrink-0" />;
}

/**
 * The panel's content: the `Try:` label with its chips, or the rows, and the
 * no-match status. The caller places and shows it. The listbox is always in
 * the DOM, so `aria-controls` names an element; it is `hidden` and holds no
 * option while the box is closed or has nothing to list. The status sits
 * outside the listbox, because a listbox with no option fails axe's
 * `aria-required-children`.
 *
 * The options have no tabindex and are not buttons: `focusOrder.ts` walks every
 * button and `[tabindex]` in the top bar, so either would add Tab stops.
 */
export function SearchPanel({
  box,
  listId,
  close,
}: {
  box: SearchBox;
  listId: string;
  close?: () => void;
}): ReactElement {
  const { view, active } = box;
  const labelId = `${listId}-label`;
  // Mouse move and not enter: a list that changes under a still pointer must
  // not move the highlight.
  const hover = (i: number) => {
    if (active !== i) box.setActive(i);
  };

  let list: ReactElement;
  if (box.expanded && view.type === "examples") {
    list = (
      <div className="flex items-center gap-2 px-1 py-0.5">
        <span id={labelId} className="text-xs text-os-panel-fg/70">
          {view.label}
        </span>
        <div
          role="listbox"
          id={listId}
          aria-labelledby={labelId}
          className="flex flex-wrap gap-1.5"
        >
          {view.queries.map((text, i) => (
            <div
              key={text}
              role="option"
              id={optionId(listId, `try-${i}`)}
              aria-selected={i === active}
              onMouseMove={() => hover(i)}
              onClick={() => box.choose(i, close)}
              className={CHIP}
            >
              {text}
            </div>
          ))}
        </div>
      </div>
    );
  } else if (box.expanded && view.type === "results") {
    list = (
      <div role="listbox" id={listId} aria-label="Search results">
        {view.rows.map((row, i) => (
          <div
            key={row.key}
            role="option"
            id={optionId(listId, row.key)}
            data-search-key={row.key}
            data-opens-app={row.result.target.appId}
            aria-selected={i === active}
            onMouseMove={() => hover(i)}
            onClick={() => box.choose(i, close)}
            className={ROW}
          >
            <RowIcon icon={row.icon} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm">
                {row.parts.map((part, j) =>
                  part.match ? (
                    <b key={j}>{part.text}</b>
                  ) : (
                    <span key={j}>{part.text}</span>
                  ),
                )}
              </div>
              <div className="truncate text-xs text-os-panel-fg/70">
                {row.detail}
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  } else {
    list = (
      <div role="listbox" id={listId} aria-label="Search results" hidden />
    );
  }

  const status = box.open && view.type === "none" ? view.text : "";
  return (
    <>
      {list}
      <p role="status" className="px-2 py-1.5 text-sm empty:hidden">
        {status || null}
      </p>
    </>
  );
}

/** Registered in the "global" scope while the caller is mounted. */
export const SEARCH_SHORTCUTS = ["Ctrl+K", "Meta+K", "/", "Shift+/"] as const;

/**
 * Ctrl+K, Cmd+K and `/` run `activate` from anywhere. The kernel skips a plain
 * key typed in a text field, which is the rule for `/`, and it prevents the
 * default of a key it handled, which stops the browser's own Ctrl+K and
 * Firefox's quick find. `Shift+/` is for layouts where `/` needs Shift.
 */
export function useSearchShortcuts(activate: () => void): void {
  useEffect(() => {
    const offs = SEARCH_SHORTCUTS.map((combo) =>
      shortcuts.register("global", combo, () => activate()),
    );
    return () => {
      for (const off of offs) off();
    };
  }, [activate]);
}

// The platform is a client-only fact: the server render and the first client
// render say Ctrl K, and the snapshot swaps it in after hydration (plan 9).
const noSubscribe = () => () => {};

/** The laptop field (#171 D1): the input, the hint and the dropdown. */
export function SearchField({
  load = loadSearch,
}: {
  /** The engine's loader. Tests pass one they resolve by hand. */
  load?: () => Promise<SearchEngine>;
}): ReactElement {
  const box = useSearchBox(load);
  const { setOpen } = box;
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // What had focus before the field: the last Escape gives it back.
  const returnTo = useRef<HTMLElement | null>(null);
  const [focused, setFocused] = useState(false);
  const hint = useSyncExternalStore(
    noSubscribe,
    () => shortcutHint(navigator.platform),
    () => "Ctrl K",
  );

  const reducedSetting = useOS((s) => s.settings.reducedMotion);
  const systemReduced = useReducedMotion();
  const reduced =
    reducedSetting === "on" || (reducedSetting === "system" && !!systemReduced);

  // Ctrl+K and `/`: close the App Grid, a popover and the context menu, and
  // only then focus the field. The popovers give focus back to their button in
  // an effect cleanup, every time they close, so the close is flushed first
  // (as openResult and AltTab's commit do) or the clock would take focus back.
  // A repeated Ctrl+K selects the text, and it reopens a closed list.
  const activate = useCallback(() => {
    flushSync(() => os.shell.closeAll());
    const input = inputRef.current;
    if (input === null) return;
    input.focus({ preventScroll: true });
    input.select();
    setOpen(true);
  }, [setOpen]);
  useSearchShortcuts(activate);

  const onFocus = (e: FocusEvent<HTMLInputElement>) => {
    setFocused(true);
    const from = e.relatedTarget;
    returnTo.current =
      from instanceof HTMLElement && !rootRef.current?.contains(from)
        ? from
        : null;
    box.setOpen(true);
    box.ensureLoaded();
    // A click on the field while the App Grid is open closes the grid.
    if (useOS.getState().shell.activitiesOpen)
      os.shell.setActivitiesOpen(false);
  };

  const onBlur = () => {
    setFocused(false);
    box.setOpen(false);
    box.cancelQueued();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (handleListKey(box, e)) return;
    if (e.key !== "Escape") return;
    // Every Escape this handles is prevented: the kernel's default
    // closeAll() runs only for an event nobody prevented.
    e.preventDefault();
    if (box.query !== "") {
      box.setQuery("");
    } else if (box.open) {
      box.setOpen(false);
    } else {
      const back = returnTo.current;
      if (back?.isConnected) back.focus({ preventScroll: true });
      else inputRef.current?.blur();
    }
  };

  return (
    <div
      ref={rootRef}
      data-search=""
      className="relative w-76 min-w-40"
      onPointerEnter={() => box.ensureLoaded()}
    >
      <Icon
        size={14}
        className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-white/70"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m21 21-4.3-4.3" />
      </Icon>
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={SEARCH_LABEL}
        aria-autocomplete="list"
        aria-expanded={box.expanded}
        aria-controls={listId}
        aria-activedescendant={activeDescendant(box, listId)}
        aria-keyshortcuts="Control+K Meta+K /"
        placeholder={SEARCH_PLACEHOLDER}
        autoComplete="off"
        spellCheck={false}
        value={box.query}
        onChange={(e) => {
          box.setQuery(e.target.value);
          box.ensureLoaded();
        }}
        onFocus={onFocus}
        onBlur={onBlur}
        onClick={() => {
          if (!box.open) box.setOpen(true);
        }}
        onKeyDown={onKeyDown}
        className={INPUT}
      />
      {box.query === "" && !focused && (
        <span data-search-hint="" aria-hidden="true" className={HINT}>
          {hint}
        </span>
      )}
      <motion.div
        data-search-panel=""
        hidden={!box.shown}
        // The field keeps focus: a press on the dropdown must not blur it.
        onMouseDown={(e) => e.preventDefault()}
        initial={false}
        animate={{ opacity: box.shown ? 1 : 0 }}
        // MotionConfig's reduced setting stops transforms and not an opacity
        // fade, so the duration is set here.
        transition={{ duration: box.shown && !reduced ? 0.12 : 0 }}
        className={PANEL}
      >
        <SearchPanel box={box} listId={listId} />
      </motion.div>
    </div>
  );
}
