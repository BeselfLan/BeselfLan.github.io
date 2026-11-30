// The fullscreen query of os/screen/Screen.tsx (D4). It is copied because plan
// 3.4 forbids importing another app's folder (apps/skills has the same copy),
// and because Screen's useScreenMode() calls window.matchMedia without a guard
// and jsdom has none. The test in screenMode.test.ts fails if the two strings
// differ.
export const FULLSCREEN_QUERY =
  "(max-width: 899.98px), (pointer: coarse) and (orientation: portrait)";

/**
 * True only on a laptop screen (D4): matchMedia exists and the fullscreen
 * query does not match. False in the fullscreen mode (phones), on the server
 * and in jsdom. It reads the live value, so call it from an effect or an event
 * handler and never from render (plan 9, hydration).
 */
export function isLaptopMode(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    !window.matchMedia(FULLSCREEN_QUERY).matches
  );
}
