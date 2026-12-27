"use client";

// A scroller that stays at its bottom while its content grows, as long as the
// visitor is there. The Terminal's log and GPT-2 Chat's both use it.
import { useCallback, useLayoutEffect, useRef, type UIEvent } from "react";

// How far from the bottom still counts as at the bottom, in pixels.
const STICK_SLOP = 8;

/**
 * Put `ref` and `onScroll` on the scroller. `changed` is what the content is
 * drawn from: after each new value the scroller is at its bottom again, unless
 * the visitor had scrolled away at the last scroll. Null is content that stays
 * at its top, as GPT-2 Chat's first view does. `scrollTo` is not used,
 * because jsdom has none.
 */
export function useStickToBottom<T extends HTMLElement>(changed: unknown) {
  const ref = useRef<T>(null);
  // Whether the visitor was at the bottom at the last scroll.
  const stick = useRef(true);
  const onScroll = (e: UIEvent<T>) => {
    const el = e.currentTarget;
    stick.current =
      el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_SLOP;
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (changed !== null && el && stick.current) el.scrollTop = el.scrollHeight;
  }, [changed]);
  /** What comes next is followed, wherever the visitor had scrolled to. */
  const follow = useCallback(() => void (stick.current = true), []);
  return { ref, onScroll, follow };
}
