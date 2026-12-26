// One press, however many events it sends (ADR-0029). The boot's first press
// speeds it up and the second skips it, so counting one click twice would skip
// at once. A mouse click is pointerdown, pointerup and click; Enter on a button
// sends a click with every repeat, and Space sends its click on release.

/** A press this soon after the last one that counted is ignored. */
export const PRESS_GAP_MS = 400;

export interface PressEvent {
  type: string;
  timeStamp: number;
  repeat?: boolean;
}

/**
 * Tells a new press from the other events of the same one. It takes keydown,
 * keyup, pointerdown, pointerup and click. It reads the event's own
 * `timeStamp`, so a busy page cannot stretch or shrink the gap.
 */
export function createPressFilter(): (e: PressEvent) => boolean {
  let pressedAt = -Infinity; // the last press that counted
  let heardAt = -Infinity; // the last key or pointer event of any kind
  return ({ type, timeStamp, repeat }) => {
    // A click counts only on its own, as some assistive technology sends it:
    // with a key or a pointer just before, it is that press again.
    const click = type === "click";
    const since = click ? Math.max(pressedAt, heardAt) : pressedAt;
    if (!click) heardAt = timeStamp;
    const starts =
      click || type === "pointerdown" || (type === "keydown" && !repeat);
    if (!starts || timeStamp - since < PRESS_GAP_MS) return false;
    pressedAt = timeStamp;
    return true;
  };
}
