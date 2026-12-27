// The race, with no UI and no worker: race.worker.ts runs it with the real
// clock, and race.test.ts with a fake one.
//
// The two loops take turns, so a clock-speed change or a stall hits both, and
// they never run at once. A turn is a plain synchronous function that does
// whole rows until TURN_MS have passed by the clock. A loop's speed is its
// rows over the time it actually ran, both measured, never the planned time.
import { LOOPS } from "./loops";

// The size of GPT-2's largest matmul layer, at 16 tokens.
export const TOKENS = 16;
export const INPUTS = 768;
export const OUTPUTS = 3072;

export const TURN_MS = 50;
/** Each loop runs for at least this long of its own measured time. */
export const RUN_MS = 2000;
export const WARM_UP_MS = 100;

export interface Lap {
  rows: number;
  ms: number;
}

export type RaceReport =
  | { kind: "turn"; original: Lap; swapped: Lap; target: number }
  | {
      kind: "done";
      original: Lap;
      swapped: Lap;
      target: number;
      difference: number;
    };

export interface RaceIo {
  now(): number;
  /** Gives the worker's event loop a turn, so it can be stopped. */
  pause(): Promise<void>;
  report(report: RaceReport): void;
  /** Only tests pass this. */
  loops?: typeof LOOPS;
}

type Row = (typeof LOOPS)["original"];

/** Numbers in -0.5 to 0.5. */
function randoms(length: number): Float32Array {
  const a = new Float32Array(length);
  for (let i = 0; i < length; i++) a[i] = Math.random() - 0.5;
  return a;
}

export async function runRace({
  now,
  pause,
  report,
  loops = LOOPS,
}: RaceIo): Promise<void> {
  const x = randoms(TOKENS * INPUTS);
  const W = randoms(INPUTS * OUTPUTS);
  const b = randoms(OUTPUTS);

  const runner = (row: Row) => {
    const out = new Float32Array(TOKENS * OUTPUTS);
    const lap: Lap = { rows: 0, ms: 0 };
    // Rows until `limit` ms have passed, added to `into`.
    const turn = (limit: number, into: Lap) => {
      const start = now();
      let elapsed = 0;
      do {
        row(out, x, W, b, into.rows % TOKENS, INPUTS, OUTPUTS);
        into.rows++;
        elapsed = now() - start;
      } while (elapsed < limit);
      into.ms += elapsed;
    };
    return { out, lap, turn };
  };
  const original = runner(loops.original);
  const swapped = runner(loops.swapped);

  // The warm-up lets the engine compile both loops. Its rows do not count,
  // but its speed sets the bars' scale: the rows the faster one should finish.
  let target = 1;
  for (const { turn } of [original, swapped]) {
    const warm: Lap = { rows: 0, ms: 0 };
    turn(WARM_UP_MS, warm);
    target = Math.max(
      target,
      Math.round((warm.rows * RUN_MS) / Math.max(warm.ms, 1)),
    );
    await pause();
  }

  const laps = () => ({
    original: { ...original.lap },
    swapped: { ...swapped.lap },
    target,
  });
  for (;;) {
    for (const side of [original, swapped]) {
      side.turn(TURN_MS, side.lap);
      report({ kind: "turn", ...laps() });
      await pause();
    }
    if (original.lap.ms >= RUN_MS && swapped.lap.ms >= RUN_MS) break;
  }

  // The outputs of the timed turns, compared over the rows both finished.
  // Reading them also keeps the engine from optimising the work away.
  const rows = Math.min(original.lap.rows, swapped.lap.rows, TOKENS);
  let difference = 0;
  for (let i = 0; i < rows * OUTPUTS; i++) {
    // Math.max keeps a NaN, which answerSentence then reports.
    difference = Math.max(
      difference,
      Math.abs(original.out[i] - swapped.out[i]),
    );
  }
  report({ kind: "done", ...laps(), difference });
}
