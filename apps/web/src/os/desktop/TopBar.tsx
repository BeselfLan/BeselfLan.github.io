"use client";

import { MotionConfig, motion, useReducedMotion } from "motion/react";
import { useRef, useState, useSyncExternalStore } from "react";
import { topBar } from "../apps/extensions";
import { getApp } from "../apps/registry";
import { focusedWindow, os, useOS } from "../store";
import { Button } from "../ui/Button";
import type { AnchorRect } from "../ui/placement";
import { REDUCED_MOTION } from "../window/windowMotion";
import { APP_GRID_ID } from "./appGrid";
import { CalendarPopover } from "./CalendarPopover";
import { formatClock, useClock } from "./clock";
import { useMediaStatus } from "./mediaStatus";
import { PowerMenu } from "./PowerMenu";
import { SearchField } from "./SearchField";
import { SearchSheet } from "./SearchSheet";
import {
  BATTERY_PERCENT,
  BatteryIcon,
  NetworkIcon,
  VolumeIcon,
} from "./TrayIcons";

// The bar is `--top-bar-h` (32) screen units tall; it slides in from above.
const SLIDE_FROM = -32;

// Before the first click. Every open goes through a click that sets the anchor.
const NO_ANCHOR: AnchorRect = { left: 0, top: 0, width: 0, height: 0 };

// The left group holds Activities, the search (the field in laptop mode, the
// Search button in fullscreen) and the focused app's name (laptop mode only).
// In laptop mode it is capped, so that nothing on the left can reach the
// centred clock: the bar's content box is 1424 units, half of it is 712, and
// less 90 that is 622, so the group ends at 630, 16 units before the clock's
// leftmost edge (646, for the widest date). Inside the cap Activities never
// shrinks, the field shrinks to its 160-unit minimum, and the name truncates.
// Fullscreen has no name, and its button is a fixed 40 units, so it needs no
// cap; its gap is smaller to fit 320 px (see the comment on TopBar). Whole
// literal strings, so Tailwind finds every class.
const LEFT_LAPTOP = "flex min-w-0 max-w-[calc(50%_-_90px)] items-center gap-2";
const LEFT_FULLSCREEN = "flex items-center gap-1";

// Client px, read from the button that was pressed.
function anchorOf(el: HTMLElement): AnchorRect {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { left, top, width, height };
}

/**
 * The 32-unit top bar (plan 4.2): Activities, the search field (laptop mode,
 * #175) or the Search button and its sheet (fullscreen, #177) and the focused
 * app's name (laptop mode) on the left, the clock in the middle, and on the
 * right the registered tray items and one "System menu" button holding the
 * network, volume and battery.
 *
 * A phone's bar is compact (S5), so that nothing in it overlaps down to 320 px:
 * the clock draws the time only (the date stays in its accessible name and in
 * the calendar), and Activities, the clock and the System menu have 8 px of
 * side padding where `Button` gives 12. Measured in the page, in client px:
 *
 *   width  Activities  Search   clock (time)   System menu
 *   390    8-86        90-130   169.5-220.5    269-382
 *   360    8-86        90-130   154.5-205.5    239-352
 *   320    8-86        90-130   134.5-185.5    199-312
 *
 * At 320 px the gaps are 4.5 from Search to the clock and 13.5 from the clock
 * to the menu. With 12 px of padding Search could not be 40 wide there: a
 * centred 59 px clock starts at 130.5, and Activities, a gap and 40 end later.
 * The padding is `px-2!` and not `px-2`: `Button` puts `px-3` in its own
 * classes, Tailwind emits `.px-3` after `.px-2`, and a plain `px-2` in
 * `className` is silently ignored. The important flag wins.
 *
 * The clock and the system menu set `shell.openPopover`, and the popovers
 * render here, after the header: each gets its button as `triggerRef`, so the
 * button's own press toggles it, and the button's rect as the anchor. At rest
 * the bar has no transform, so an anchor is plain client coordinates.
 */
export function TopBar() {
  const reducedSetting = useOS((s) => s.settings.reducedMotion);
  const systemReduced = useReducedMotion();
  const reduced =
    reducedSetting === "on" || (reducedSetting === "system" && !!systemReduced);

  const activitiesOpen = useOS((s) => s.shell.activitiesOpen);
  // From the store and not `useScreenMode()`, which needs matchMedia.
  const mode = useOS((s) => s.windows.mode);
  const fullscreen = mode === "fullscreen";
  const openPopover = useOS((s) => s.shell.openPopover);
  // A string, so the selector is stable; the window object is not.
  const appId = useOS((s) => focusedWindow(s)?.appId ?? null);
  const appName = appId === null ? undefined : getApp(appId)?.name;

  const now = useClock();
  const clock = formatClock(now);
  const trayItems = useSyncExternalStore(
    topBar.subscribe,
    topBar.listTrayItems,
    topBar.listTrayItems,
  );
  const mediaStatus = useMediaStatus();

  const clockRef = useRef<HTMLButtonElement>(null);
  const powerRef = useRef<HTMLButtonElement>(null);
  // One anchor per popover, so switching from one to the other cannot move it.
  const [calendarAnchor, setCalendarAnchor] = useState(NO_ANCHOR);
  const [powerAnchor, setPowerAnchor] = useState(NO_ANCHOR);

  return (
    <MotionConfig reducedMotion={REDUCED_MOTION[reducedSetting]}>
      <motion.header
        data-topbar=""
        initial={reduced ? false : { y: SLIDE_FROM }}
        animate={{ y: 0 }}
        transition={{ duration: 0.3, ease: "easeOut" }}
        className="absolute inset-x-0 top-0 flex h-top-bar items-center bg-black/90 px-2 text-sm text-white"
      >
        <div
          data-topbar-left=""
          className={fullscreen ? LEFT_FULLSCREEN : LEFT_LAPTOP}
        >
          <Button
            variant="ghost"
            className={fullscreen ? "shrink-0 px-2!" : "shrink-0"}
            aria-expanded={activitiesOpen}
            aria-controls={APP_GRID_ID}
            onClick={() => os.shell.toggleActivities()}
          >
            Activities
          </Button>
          {/* Never both: each registers the same global shortcuts, and the
              newest registration wins. */}
          {fullscreen ? <SearchSheet /> : <SearchField />}
          {/* Fullscreen maximises every window and its title bar names the app,
              and the name would run under the clock on a narrow screen. */}
          {!fullscreen && (
            <span data-focused-app="" className="min-w-0 truncate font-medium">
              {appName}
            </span>
          )}
        </div>

        <Button
          ref={clockRef}
          variant="ghost"
          data-clock=""
          aria-haspopup="dialog"
          aria-expanded={openPopover === "calendar"}
          className={
            fullscreen
              ? "absolute left-1/2 -translate-x-1/2 px-2!"
              : "absolute left-1/2 -translate-x-1/2"
          }
          onClick={(e) => {
            if (openPopover !== "calendar")
              setCalendarAnchor(anchorOf(e.currentTarget));
            os.shell.setPopover(openPopover === "calendar" ? null : "calendar");
          }}
        >
          {/* The space is not drawn in a flex row; it keeps the name readable.
              On a phone the date is `sr-only`: the button is still named
              "Mon May 11 00:00", and the name holds the visible text (WCAG
              2.5.3). */}
          <span className={fullscreen ? "sr-only" : undefined}>
            {clock.date}
          </span>{" "}
          <span>{clock.time}</span>
        </Button>

        <div className="ml-auto flex items-center gap-1">
          {trayItems.map((item) => (
            <span key={item.id} data-tray-item={item.id}>
              {item.render()}
            </span>
          ))}
          <Button
            ref={powerRef}
            variant="ghost"
            // The visible text, "87%", must be part of the name (axe's
            // label-content-name-mismatch, WCAG 2.5.3): a visitor who says what
            // they see can then press it. The name still starts with the menu's.
            aria-label={`System menu, battery ${BATTERY_PERCENT}%`}
            aria-haspopup="dialog"
            aria-expanded={openPopover === "power"}
            className={fullscreen ? "px-2!" : undefined}
            onClick={(e) => {
              if (openPopover !== "power")
                setPowerAnchor(anchorOf(e.currentTarget));
              os.shell.setPopover(openPopover === "power" ? null : "power");
            }}
          >
            <NetworkIcon status={mediaStatus} />
            <VolumeIcon />
            <BatteryIcon />
          </Button>
        </div>
      </motion.header>
      <CalendarPopover
        open={openPopover === "calendar"}
        anchor={calendarAnchor}
        triggerRef={clockRef}
        today={now}
      />
      <PowerMenu
        open={openPopover === "power"}
        anchor={powerAnchor}
        triggerRef={powerRef}
        status={mediaStatus}
      />
    </MotionConfig>
  );
}
