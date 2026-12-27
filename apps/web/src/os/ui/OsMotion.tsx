"use client";

// eslint-disable-next-line no-restricted-imports -- the one place that loads features
import { domMin, LazyMotion } from "motion/react";
import type { ReactNode } from "react";

/**
 * Loads what the site's `m` elements animate with: `animate`, `exit`, variants
 * and transitions (`domMin`). `Screen` and `Laptop` wrap themselves in it, so
 * whatever they hold has it. An `m` element outside it stays at its `initial`
 * and says nothing. It also ignores the props of a feature that is not loaded
 * (layout, drag, gestures, in view): for one of those, change the set here, to
 * `domAnimation` or `domMax`.
 *
 * `LazyMotion` makes a new context value on each render, so this belongs
 * outside a component that re-renders often, not inside its JSX. `strict`
 * throws on a `motion.*` element in development and in tests only.
 */
export function OsMotion({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={domMin} strict>
      {children}
    </LazyMotion>
  );
}
