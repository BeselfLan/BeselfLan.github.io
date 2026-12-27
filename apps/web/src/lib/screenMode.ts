"use client";

// The screen's mode for app code: the fullscreen mode of phones, or a laptop.
// The Terminal, Skills and GPT-2 Chat all ask it.
import { useSyncExternalStore } from "react";

// The fullscreen query of os/screen/Screen.tsx (D4). It is copied because
// Screen's useScreenMode() calls window.matchMedia without a guard, and jsdom
// has none. The test in screenMode.test.ts fails if the two strings differ.
// Once useScreenMode() is guarded, apps can call that instead.
export const FULLSCREEN_QUERY =
  "(max-width: 899.98px), (pointer: coarse) and (orientation: portrait)";

const hasMatchMedia = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function";

/**
 * True only on a laptop screen (D4): matchMedia exists and the fullscreen
 * query does not match. False in the fullscreen mode (phones), on the server
 * and in jsdom. It reads the live value, so call it from an effect or an event
 * handler and never from render (plan 9, hydration).
 */
export function isLaptopMode(): boolean {
  return hasMatchMedia() && !window.matchMedia(FULLSCREEN_QUERY).matches;
}

function subscribe(onChange: () => void): () => void {
  if (!hasMatchMedia()) return () => {};
  const query = window.matchMedia(FULLSCREEN_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const getSnapshot = (): boolean =>
  hasMatchMedia() && window.matchMedia(FULLSCREEN_QUERY).matches;

/** True in the fullscreen mode (D4). False on the server and without matchMedia. */
export function useFullscreen(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
