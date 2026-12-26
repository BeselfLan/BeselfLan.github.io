"use client";

import { motion, useReducedMotion } from "motion/react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  type FocusEvent,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import { flushSync } from "react-dom";
import { onFramePress } from "../input/frames";
import { os, useOS } from "../store";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import {
  activeDescendant,
  handleListKey,
  SearchPanel,
  useSearchBox,
  useSearchShortcuts,
} from "./SearchField";
import {
  loadSearch,
  SEARCH_LABEL,
  SEARCH_PLACEHOLDER,
  type SearchEngine,
} from "./topBarSearch";

// The top bar's search on a phone (#171 D1 for fullscreen mode, #177): a
// magnifier button labelled "Search" right after Activities, and a full-width
// sheet under the bar that a tap opens. The sheet holds a field and the same
// chips, rows and open call as the laptop field (#175), through its seam:
// `useSearchBox`, `SearchPanel`, `handleListKey`, `activeDescendant` and
// `useSearchShortcuts`. Nothing here imports `lib/search` or the content: the
// engine arrives through `load`, whose default is #174's `loadSearch` (D6).
//
// Why it is not the laptop field:
//  - iOS raises the keyboard only for a focus() that runs inside the tap's own
//    handler. So the click renders the sheet with flushSync and then focuses
//    the field. A focus in an effect, an autoFocus or a frame would leave
//    phones with no keyboard.
//  - iOS Safari zooms the page when a field under 16 px takes focus, so the
//    field is `text-base`. The laptop's stays `text-sm`. It also turns off
//    capitalisation, correction and spellcheck, which mangle a search for
//    "PostgreSQL" (S6).
//
// When the sheet closes. Not on a plain blur: dismissing the phone keyboard
// blurs the field to nothing, and the visitor then wants to read the results.
//  - Escape: the first clears the text, the next closes the sheet and gives
//    focus to the magnifier. The field leaves with the sheet.
//  - Another tap on the magnifier.
//  - A press outside the sheet and the magnifier.
//  - A press in a framed page, which this document never hears: the frame
//    tracker reports it (`onFramePress`).
//  - Focus moving to another element (a blur with a relatedTarget outside).
//  - A change of screen mode: the bar unmounts this component, which also
//    clears the query, its listener and its shortcuts.
//  - Opening a row (the box resets itself).
// The magnifier counts as inside the sheet in both the press rule and the blur
// rule. A pressed button takes focus in Chromium, and if it did not count, the
// press would close the sheet and the click that follows would open it again.
// A close keeps the text, as the laptop field does on blur, and the next open
// selects it.
//
// The sheet is `absolute inset-x-0 top-full` and no element between it and
// `<header data-topbar>` is positioned, so it spans the screen just below the
// bar. It is inside the header, not in the screen's portal, so the Tab walk
// (`focusOrder.ts`) covers it, and fullscreen mode has scale 1, so plan 9's
// scaled popovers do not apply. Its height is capped at the work area's, which
// ends at the dock; a longer list scrolls inside it.

// Whole literal strings, so Tailwind finds every class.
const SHEET =
  "absolute inset-x-0 top-full flex flex-col gap-2 bg-os-panel p-2 text-os-panel-fg shadow-os-popover";
const INPUT =
  "h-10 w-full rounded-os-sm bg-white/10 pl-9 pr-3 text-base text-ellipsis text-white placeholder:text-white/60 outline-offset-2 focus-visible:outline-2 focus-visible:outline-os-accent";
const GLYPH =
  "pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-white/70";

/** The phone's Search button and its results sheet. Mounted in fullscreen mode only. */
export function SearchSheet({
  load = loadSearch,
}: {
  /** The engine's loader. Tests pass one they resolve by hand. */
  load?: () => Promise<SearchEngine>;
}): ReactElement {
  const box = useSearchBox(load);
  const { setOpen, cancelQueued } = box;
  const sheetId = useId();
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const workH = useOS((s) => s.windows.workArea.h);

  const reducedSetting = useOS((s) => s.settings.reducedMotion);
  const systemReduced = useReducedMotion();
  const reduced =
    reducedSetting === "on" || (reducedSetting === "system" && !!systemReduced);

  // Closing drops a queued Enter: an Enter that waited for the engine must not
  // open a row after the sheet is gone. The text stays.
  const close = useCallback(() => {
    setOpen(false);
    cancelQueued();
  }, [setOpen, cancelQueued]);

  // The tap, the shortcuts: close the App Grid, a popover and the context menu,
  // render the sheet, and focus its field, all before this returns. The close
  // is flushed with the open for the reason SearchField's `activate` gives (a
  // popover gives focus back to its button in a cleanup). This must not depend
  // on `box.ensureLoaded`, which is new on every render and would make the
  // shortcuts register again each time: the field's onFocus starts the load.
  const openSheet = useCallback(() => {
    flushSync(() => {
      os.shell.closeAll();
      setOpen(true);
    });
    const input = inputRef.current;
    if (input === null) return;
    input.focus({ preventScroll: true });
    input.select();
  }, [setOpen]);
  useSearchShortcuts(openSheet);

  const toggle = () => {
    if (box.open) {
      close();
      buttonRef.current?.focus({ preventScroll: true });
    } else {
      openSheet();
    }
  };

  // As the System menu does when focus is on its button.
  const onButtonKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "Escape" || !box.open) return;
    e.preventDefault();
    close();
  };

  // A blur to nothing (relatedTarget null, as when the keyboard is dismissed)
  // keeps the sheet. Focus moving to the magnifier is inside.
  const onRootBlur = (e: FocusEvent<HTMLDivElement>) => {
    const to = e.relatedTarget;
    if (to instanceof Node && !e.currentTarget.contains(to)) close();
  };

  // A press outside the sheet and the magnifier, in the capture phase as
  // Popover does, so nothing that stops the event can keep the sheet open.
  useEffect(() => {
    if (!box.open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target;
      if (target instanceof Node && rootRef.current?.contains(target)) return;
      close();
    };
    document.addEventListener("pointerdown", onDown, true);
    const stopFrames = onFramePress(close);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      stopFrames();
    };
  }, [box.open, close]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (handleListKey(box, e)) return;
    if (e.key !== "Escape") return;
    // Every Escape this handles is prevented: the kernel's default
    // closeAll() runs only for an event nobody prevented.
    e.preventDefault();
    if (box.query !== "") {
      box.setQuery("");
    } else {
      close();
      buttonRef.current?.focus({ preventScroll: true });
    }
  };

  return (
    <div
      ref={rootRef}
      data-search-phone=""
      className="flex shrink-0 items-center"
      onBlur={onRootBlur}
    >
      <Button
        ref={buttonRef}
        variant="ghost"
        className="h-8 shrink-0"
        aria-label={SEARCH_LABEL}
        aria-expanded={box.open}
        aria-controls={sheetId}
        aria-keyshortcuts="Control+K Meta+K /"
        onClick={toggle}
        onKeyDown={onButtonKey}
      >
        <Icon size={16}>
          <circle cx="11" cy="11" r="7" />
          <path d="m21 21-4.3-4.3" />
        </Icon>
      </Button>
      <motion.div
        id={sheetId}
        data-search-sheet=""
        hidden={!box.open}
        style={{ maxHeight: workH }}
        initial={false}
        animate={{ opacity: box.open ? 1 : 0 }}
        // MotionConfig's reduced setting stops transforms and not an opacity
        // fade, so the duration is set here.
        transition={{ duration: box.open && !reduced ? 0.12 : 0 }}
        className={SHEET}
      >
        {box.open && (
          <>
            <div className="relative shrink-0">
              <Icon size={16} className={GLYPH}>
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
                placeholder={SEARCH_PLACEHOLDER}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                value={box.query}
                onChange={(e) => {
                  box.setQuery(e.target.value);
                  box.ensureLoaded();
                }}
                onFocus={() => box.ensureLoaded()}
                onKeyDown={onKeyDown}
                className={INPUT}
              />
            </div>
            <div
              // A press on a chip or a row must not blur the field: the chip
              // fills it, and the visitor goes on typing.
              onMouseDown={(e) => e.preventDefault()}
              className="min-h-0 overflow-y-auto"
            >
              <SearchPanel box={box} listId={listId} />
            </div>
          </>
        )}
      </motion.div>
    </div>
  );
}
