// Budgets: a measured median plus 25%, rounded up to 10 ms or to a whole KB.
// Bytes hold on any machine, times only on the processor named here.
import { median, show, valuesOf, type Samples } from "./report.ts";

export interface Budgets {
  processor: string;
  /** By profile and figure. One holds for every app, one for every link. */
  limits: Record<string, Record<string, number>>;
}

export const BUDGETS: Budgets = {
  processor: "AMD EPYC-Rome Processor",
  limits: {
    desktop: {
      "load.firstPaintMs": 290,
      "load.readyMs": 1010,
      "link.ms": 1150,
      "open.first.seenMs": 260,
      "open.again.seenMs": 260,
      "load.bytes.scripts": 233 * 1024,
      "load.bytes.beforeReady": 358 * 1024,
    },
    phone: {
      "load.firstPaintMs": 490,
      "load.readyMs": 3270,
      "link.ms": 3620,
      "open.first.seenMs": 490,
      "open.again.seenMs": 230,
      "load.bytes.scripts": 233 * 1024,
      "load.bytes.beforeReady": 336 * 1024,
    },
  },
};

export function check(
  found: Record<string, Samples[]>,
  columns: string[],
  processor: string,
  budgets: Budgets = BUDGETS,
): { text: string; over: boolean } {
  const timed = processor === budgets.processor;
  const failures: string[] = [];
  let compared = 0;
  for (const [profile, targets] of Object.entries(found)) {
    for (const [i, samples] of targets.entries()) {
      for (const key of new Set(samples.flatMap((s) => Object.keys(s)))) {
        const name = key.replace(/^(open|link)\.[^.]+\./, "$1.");
        const limit = budgets.limits[profile][name];
        const bytes = name.includes(".bytes.");
        if (limit === undefined || (!bytes && !timed)) continue;
        compared++;
        const value = median(valuesOf(samples, key));
        if (value <= limit) continue;
        const unit = bytes ? "KB" : "ms";
        failures.push(
          `Over budget: ${profile}, ${key}, ${columns[i]}: ${show(key, value)} ${unit} against ${show(name, limit)} ${unit}`,
        );
      }
    }
  }
  const lines =
    failures.length > 0
      ? [...failures]
      : [`All ${compared} figures compared are within their budgets.`];
  if (!timed) {
    lines.push(
      `Times were left out: their budgets were set on ${budgets.processor}.`,
    );
  }
  return { text: lines.join("\n"), over: failures.length > 0 };
}
