// Who writes next. GPT-2 writes one reply at a time; a few visitors wait for
// it, first come first served.

/** Gives the turn to the next one waiting. */
export type Release = () => void;

export class Line {
  private taken = false;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly places: number) {}

  /** Someone has the turn, so whoever joins now waits. */
  get busy(): boolean {
    return this.taken;
  }

  get full(): boolean {
    return this.taken && this.waiting.length >= this.places;
  }

  /**
   * Resolves when it is the caller's turn. The signal leaves the line and
   * rejects. Ask `full` first: this does not.
   */
  join(signal: AbortSignal): Promise<Release> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason as Error);
      const start = () => {
        signal.removeEventListener("abort", leave);
        this.taken = true;
        resolve(() => {
          this.taken = false;
          this.waiting.shift()?.();
        });
      };
      const leave = () => {
        this.waiting.splice(this.waiting.indexOf(start), 1);
        reject(signal.reason as Error);
      };
      if (!this.taken) return start();
      this.waiting.push(start);
      signal.addEventListener("abort", leave, { once: true });
    });
  }
}
