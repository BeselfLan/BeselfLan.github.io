import { vi } from "vitest";

// Browser APIs that jsdom lacks. The fake observer fires only while something
// is observed, as a real one does.
export class FakeResizeObserver {
  static last: FakeResizeObserver;
  targets = new Set<Element>();
  observe = vi.fn((el: Element) => {
    this.targets.add(el);
  });
  disconnect = vi.fn(() => {
    this.targets.clear();
  });
  constructor(private cb: ResizeObserverCallback) {
    FakeResizeObserver.last = this;
  }
  trigger(width: number, height: number) {
    if (this.targets.size === 0) return;
    this.cb(
      [{ contentRect: { width, height } } as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
  }
}

/**
 * Every query but the reduced-motion one answers `matches`, so a fullscreen
 * screen does not also ask for less motion.
 */
export function stubMedia(matches: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches,
    addEventListener: (_: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
  };
  const still = {
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const matchMedia = vi.fn((q?: string) =>
    q?.includes("prefers-reduced-motion") ? still : query,
  );
  vi.stubGlobal("matchMedia", matchMedia);
  return {
    matchMedia,
    listeners,
    set(next: boolean) {
      query.matches = next;
      listeners.forEach((l) => l());
    },
  };
}

/**
 * Replaces requestAnimationFrame and cancelAnimationFrame with a queue, so a
 * test decides when a frame happens. Undo with `vi.unstubAllGlobals()`.
 */
export function stubFrames() {
  let next = 1;
  const queue = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = next++;
    queue.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    queue.delete(id);
  });
  return {
    pending: () => queue.size,
    /** Runs every queued callback once. */
    run() {
      const batch = [...queue.values()];
      queue.clear();
      for (const cb of batch) cb(0);
    },
  };
}
