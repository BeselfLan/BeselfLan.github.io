// Budgets: a measured median plus 25%, rounded up to 10 ms or to a whole KB.
// Bytes hold on any machine, times only on the processor named here.
import { median, show, valuesOf, type Samples } from "./report.ts";

export interface Budgets {
  processor: string;
  /** By profile and figure. `open.…` holds for every app. */
  limits: Record<string, Record<string, number>>;
}

export const BUDGETS: Budgets = {
  processor: "AMD EPYC-Rome Processor",
  limits: {
    desktop: {
      "load.firstPaintMs": 290,
      "load.readyMs": 1010,
      "link.projects.ms": 1150,
      "link.about.ms": 1150,
      "open.first.drawnMs": 260,
      "open.first.seenMs": 260,
      "open.again.drawnMs": 260,
      "open.again.seenMs": 260,
      "load.bytes.scripts": 233 * 1024,
      "load.bytes.beforeReady": 358 * 1024,
    },
    phone: {
      "load.firstPaintMs": 490,
      "load.readyMs": 3270,
      "link.projects.ms": 3620,
      "link.about.ms": 3600,
      "open.first.drawnMs": 490,
      "open.first.seenMs": 490,
      "open.again.drawnMs": 130,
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
  const lines = [
    "| Budget | Profile | Limit | Highest |",
    "| --- | --- | --- | --- |",
  ];
  const failures: string[] = [];
  for (const [profile, targets] of Object.entries(found)) {
    for (const [name, limit] of Object.entries(budgets.limits[profile])) {
      const bytes = name.includes(".bytes.");
      if (!bytes && !timed) continue;
      const unit = bytes ? "KB" : "ms";
      let highest = 0;
      for (const [i, samples] of targets.entries()) {
        const keys = new Set(samples.flatMap((sample) => Object.keys(sample)));
        for (const key of keys) {
          if (key.replace(/^open\.[^.]+\./, "open.") !== name) continue;
          const value = median(valuesOf(samples, key));
          highest = Math.max(highest, value);
          if (value <= limit) continue;
          failures.push(
            `Over budget: ${profile}, ${key}, ${columns[i]}: ${show(key, value)} ${unit} against ${show(name, limit)} ${unit}`,
          );
        }
      }
      lines.push(
        `| ${name} (${unit}) | ${profile} | ${show(name, limit)} | ${highest ? show(name, highest) : ""} |`,
      );
    }
  }
  if (!timed) {
    lines.push(
      "",
      `Times were left out: their budgets were set on ${budgets.processor}.`,
    );
  }
  return {
    text: [...lines, "", ...failures].join("\n").trimEnd(),
    over: failures.length > 0,
  };
}
