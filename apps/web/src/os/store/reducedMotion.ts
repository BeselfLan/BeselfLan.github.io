"use client";

import { useSyncExternalStore } from "react";
import { useOS } from "./index";
import type { Settings } from "./settings";

// Should motion be reduced? (plan 3.4, #14) One answer from the setting and the
// system query: "on" and "off" win, and "system" follows the browser. The mode
// choice (boot/mode.ts), the boot screens, the laptop and the desktop read it
// here. Apps and WindowFrame use motion's `useReducedMotionConfig` instead: an
// app may not read the store, and the window layer passes the setting on. Nothing
// runs at import, and the hook's server snapshot is false, so the server HTML and
// the first client render agree.

export const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

/** The setting decides; only "system" asks the browser. */
export function isReducedMotion(
  setting: Settings["reducedMotion"],
  systemReduces: boolean,
): boolean {
  if (setting === "on") return true;
  if (setting === "off") return false;
  return systemReduces;
}

const hasMatchMedia = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function";

/** True when the browser asks for less motion. False where it cannot be asked. */
export function systemReducesMotion(): boolean {
  return hasMatchMedia() && window.matchMedia(REDUCED_QUERY).matches;
}

function subscribe(onChange: () => void): () => void {
  if (!hasMatchMedia()) return () => {};
  const query = window.matchMedia(REDUCED_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** True to reduce motion. Follows both as they change. False on the server. */
export function useOsReducedMotion(): boolean {
  const setting = useOS((s) => s.settings.reducedMotion);
  const system = useSyncExternalStore(
    subscribe,
    systemReducesMotion,
    () => false,
  );
  return isReducedMotion(setting, system);
}
