/**
 * Runs `load` once and shares its promise with every caller. A failure, a
 * rejection or a synchronous throw, is forgotten, so the next call tries again.
 * A caller may ignore the promise: the reset handler below already counts a
 * rejection as handled.
 */
export function loadOnce<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    if (pending === null) {
      // The wrapper turns a synchronous throw of `load` into a rejection.
      const attempt = new Promise<T>((resolve) => resolve(load()));
      pending = attempt;
      // Registered before the caller's own handlers, so a caller that retries
      // from its catch finds the slot empty.
      attempt.catch(() => {
        pending = null;
      });
    }
    return pending;
  };
}
