// What the window says about a race, and how long its bars are.
import type { Lap } from "./race";

/** Within this factor either way, neither loop won. */
const SAME = 1.15;
/** The step "Same answer" is rounded up to. */
const STEP = 0.00001;
/** A larger difference than this is not the same answer. */
const MOST = 0.001;

/** How many times the original's rows per ms the swapped loop did. */
export function speedRatio(original: Lap, swapped: Lap): number {
  return swapped.rows / swapped.ms / (original.rows / original.ms);
}

export function raceSentence(ratio: number): string {
  if (ratio > SAME) {
    return `Swapped loops: ${ratio.toFixed(1)}x the work in the same time, on this device.`;
  }
  if (ratio >= 1 / SAME) return "About the same on this device.";
  return `Swapped loops: ${(1 / ratio).toFixed(1)}x slower on this device.`;
}

export function answerSentence(difference: number): string {
  // Written this way round so that a NaN fails too.
  if (!(difference <= MOST))
    return "The two answers differ by more than 0.001.";
  // The small subtraction keeps an exact step from rounding up to the next.
  const steps = Math.max(1, Math.ceil(difference / STEP - 1e-6));
  return `Same answer, to within ${(steps * STEP).toFixed(5)}`;
}

/** Each bar's length from 0 to 1. One scale, which grows if a loop passes it. */
export function barShares(original: number, swapped: number, target: number) {
  const scale = Math.max(target, original, swapped);
  return { original: original / scale, swapped: swapped / scale };
}
