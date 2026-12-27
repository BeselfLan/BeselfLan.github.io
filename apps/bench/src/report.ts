// What `load` works out from its samples: no browser, no Docker.
import { PROFILES, type ProfileName } from "./profiles.ts";
import type { AppInfo } from "./registry.ts";

/** The links that are timed. */
export const LINKS = ["projects", "about"];

/** One visit's figures by name. What the site does not have has no entry. */
export type Sample = Record<string, number>;
/** The samples of one target, one per round. */
export type Samples = Sample[];

/**
 * Every number of one visit under its path, such as `open.about.first.drawnMs`.
 * What is null or missing gets no name, so it can never read as 0.
 */
export function flatten(value: unknown, path = "", into: Sample = {}): Sample {
  if (typeof value === "number") into[path] = value;
  else if (value !== null && typeof value === "object") {
    for (const [name, inner] of Object.entries(value)) {
      flatten(inner, path ? `${path}.${name}` : name, into);
    }
  }
  return into;
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2
    ? sorted[half]
    : (sorted[half - 1] + sorted[half]) / 2;
}

export const valuesOf = (samples: Samples, key: string): number[] =>
  samples.flatMap((sample) => (key in sample ? [sample[key]] : []));

/** Lowest to highest is more than a quarter of the median. */
export const noisy = (values: number[]): boolean =>
  Math.max(...values) - Math.min(...values) > median(values) / 4;

export const show = (key: string, value: number): string =>
  key.includes(".bytes.")
    ? (value / 1024).toFixed(1)
    : Math.round(value).toLocaleString("en-US");

/** One figure as a cell; empty when the target does not have it. */
export function figure(samples: Samples, key: string): string {
  const values = valuesOf(samples, key);
  if (values.length === 0) return "";
  const [mid, low, high] = [
    median(values),
    Math.min(...values),
    Math.max(...values),
  ].map((value) => show(key, value));
  return `${mid} (${low}–${high}${noisy(values) ? ", noisy" : ""})`;
}

function cell(samples: Samples, { keys, min }: Row): string {
  const figures = keys.map((key) => figure(samples, key));
  const text = figures.filter(Boolean).join(" / ");
  const floor = min ? valuesOf(samples, min) : [];
  if (floor.length === 0) return text;
  return `${text}, min ${show(keys[0], Math.min(...floor))}`;
}

interface Row {
  label: string;
  /** The figures that share the cell. */
  keys: string[];
  min?: string;
}

function rows(apps: AppInfo[]): Row[] {
  const name = (id: string) => apps.find((app) => app.id === id)?.name ?? id;
  const one = (label: string, key: string, min?: string): Row => ({
    label,
    keys: [key],
    min,
  });
  const open = (app: AppInfo, label: string, when: string): Row => ({
    label: `${app.name}, ${label}`,
    keys: ["drawnMs", "seenMs"].map((at) => `open.${app.id}.${when}.${at}`),
  });
  return [
    one("First paint", "load.firstPaintMs"),
    one("First load, ready", "load.readyMs", "load.minimumMs"),
    one("First load, main thread blocked", "load.blockedMs"),
    ...LINKS.map((id) =>
      one(`Link to ${name(id)}`, `link.${id}.ms`, `link.${id}.minimumMs`),
    ),
    ...apps.flatMap((app) => [
      open(app, "first open", "first"),
      open(app, "opened again", "again"),
    ]),
    one("KB: scripts of the first load", "load.bytes.scripts"),
    one("KB: all until ready", "load.bytes.beforeReady"),
    one("KB: all of the visit", "load.bytes.total"),
  ];
}

export const markdown = (table: string[][]): string =>
  [table[0], table[0].map(() => "---"), ...table.slice(1)]
    .map((row) => `| ${row.join(" | ")} |`)
    .join("\n");

/** One profile's table, with a column for each target. */
export function table(
  profile: ProfileName,
  apps: AppInfo[],
  columns: string[],
  samples: Samples[],
): string {
  const { viewport, rttMs, kbps, cpuSlowdown } = PROFILES[profile];
  const title = `### ${profile}: ${viewport.width} x ${viewport.height}, ${rttMs} ms, ${kbps} kbit/s${cpuSlowdown > 1 ? `, processor ${cpuSlowdown} times slower` : ""}`;
  const body = rows(apps).map((row) => [
    row.label,
    ...samples.map((target) => cell(target, row)),
  ]);
  return `${title}\n\n${markdown([["Figure", ...columns], ...body])}`;
}
