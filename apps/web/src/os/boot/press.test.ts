// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createPressFilter, PRESS_GAP_MS, type PressEvent } from "./press";

const ev = (type: string, timeStamp: number, repeat = false): PressEvent => ({
  type,
  timeStamp,
  repeat,
});

/** The indexes of the events that counted as a press. */
function counted(events: readonly PressEvent[]): number[] {
  const isPress = createPressFilter();
  return events.flatMap((e, i) => (isPress(e) ? [i] : []));
}

/** A held key: keydown, its repeats, then keyup. */
const held = (repeats: readonly number[]) =>
  repeats.map((t) => ev("keydown", t, true));

describe("createPressFilter (ADR-0029)", () => {
  it("uses a 400 ms gap", () => {
    expect(PRESS_GAP_MS).toBe(400);
  });

  it.each([
    [
      "a click",
      [ev("pointerdown", 0), ev("pointerup", 80), ev("click", 80)],
      [0],
    ],
    [
      "a slow click",
      [ev("pointerdown", 0), ev("pointerup", 600), ev("click", 600)],
      [0],
    ],
    [
      "Enter held on the button",
      [
        ev("keydown", 0),
        ev("click", 0),
        ev("keydown", 500, true),
        ev("click", 500),
        ev("keydown", 530, true),
        ev("click", 530),
        ev("keydown", 560, true),
        ev("click", 560),
        ev("keyup", 2000),
      ],
      [0],
    ],
    [
      "Space held on the button",
      [
        ev("keydown", 0),
        ...held([500, 900, 1300, 1700, 1990]),
        ev("keyup", 2000),
        ev("click", 2000),
      ],
      [0],
    ],
    ["two clicks on their own", [ev("click", 0), ev("click", 400)], [0, 1]],
    [
      "a second press 399 ms on",
      [ev("pointerdown", 0), ev("pointerdown", 399)],
      [0],
    ],
    [
      "a second press 400 ms on",
      [ev("pointerdown", 0), ev("pointerdown", 400)],
      [0, 1],
    ],
    [
      "quick tapping: an ignored press restarts no gap",
      [ev("pointerdown", 0), ev("pointerdown", 300), ev("pointerdown", 600)],
      [0, 2],
    ],
  ])("%s", (_, events, expected) => {
    expect(counted(events)).toEqual(expected);
  });
});
