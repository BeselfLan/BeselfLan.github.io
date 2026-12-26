import { os } from "../store";

// A press inside a framed page counts as a press on its window (#196). A press
// in a cross-origin <iframe> never reaches this page. All that shows is this
// window's `blur`, with the frame as the active element. A blur because the
// visitor left the tab looks the same, except that document.hasFocus() is
// false. Nothing here reads window or document until installFramePresses()
// runs, so the server build can import this file.
//
//  - Chromium has both facts one task after the blur. Firefox clears the
//    focused element before the event and sets the frame after it, and for a
//    frame in another process those are two messages. So the check runs again
//    later, and only a success ends it.
//  - A touch press on this page leaves the keyboard in the frame, and a press
//    in a frame that already has the keyboard says nothing. So a press here
//    takes the keyboard back, and the next press in the frame is heard again.
//  - Not noticed: a move from one frame straight to another.

/** When to look, in ms after the blur. */
const CHECKS_MS = [0, 50, 200];

/** The id of the window of a framed page, or null when `el` is not one. */
function framedWindow(el: Element | null): string | null {
  if (!(el instanceof HTMLIFrameElement)) return null;
  return el.closest("[data-window-id]")?.getAttribute("data-window-id") ?? null;
}

const listeners = new Set<() => void>();

/**
 * Calls `cb` for each press noticed in a framed window, after the store has
 * changed. For state the store does not hold. Returns the unsubscribe.
 */
export function onFramePress(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/**
 * Raises a window and closes the popover, menu and App Grid when the visitor
 * presses in its frame. A script in the framed page that takes focus looks the
 * same. Returns the uninstall.
 */
export function installFramePresses(target: Window = window): () => void {
  const doc = target.document;
  let timers: number[] = [];

  const cancel = () => {
    for (const timer of timers) target.clearTimeout(timer);
    timers = [];
  };

  const check = () => {
    const id = framedWindow(doc.activeElement);
    if (id === null || !doc.hasFocus()) return;
    cancel();
    os.windows.focusWindow(id);
    os.shell.closeAll();
    for (const listener of [...listeners]) listener();
  };

  // Bubble phase: a capture listener would hear every element's blur.
  const onBlur = () => {
    cancel();
    timers = CHECKS_MS.map((ms) => target.setTimeout(check, ms));
  };

  const onPointerDown = () => {
    cancel();
    const active = doc.activeElement;
    if (framedWindow(active) !== null) (active as HTMLIFrameElement).blur();
  };

  target.addEventListener("blur", onBlur);
  target.addEventListener("focus", cancel);
  doc.addEventListener("pointerdown", onPointerDown, true);
  return () => {
    cancel();
    target.removeEventListener("blur", onBlur);
    target.removeEventListener("focus", cancel);
    doc.removeEventListener("pointerdown", onPointerDown, true);
  };
}
