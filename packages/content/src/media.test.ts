import { describe, expect, it } from "vitest";
import { isId, isMediaManifestEntry } from "./media";
import { IdSchema, MediaManifestEntrySchema } from "./schema";

const source = { src: "clip.mp4", type: "video/mp4" };
const good = {
  id: "gpt2-cpp",
  sources: [source],
  poster: "clip.webp",
  width: 1280,
  height: 720,
  durationMs: 1500.5,
};
const without = (key: keyof typeof good): object =>
  Object.fromEntries(Object.entries(good).filter(([k]) => k !== key));
const withField = (over: object): object => ({ ...good, ...over });

const keys = Object.keys(good) as (keyof typeof good)[];
const wrongType: Record<keyof typeof good, unknown> = {
  id: 1,
  sources: source,
  poster: 1,
  width: "1280",
  height: "720",
  durationMs: "1500",
};

const rows: [string, unknown, boolean][] = [
  ["one source", good, true],
  [
    "two sources",
    withField({ sources: [source, { src: "c.webm", type: "video/webm" }] }),
    true,
  ],
  ["the largest safe width", withField({ width: 2 ** 53 - 1 }), true],
  ...keys.map((k): [string, unknown, boolean] => [
    `no ${k}`,
    without(k),
    false,
  ]),
  ...keys.map((k): [string, unknown, boolean] => [
    `${k} of the wrong type`,
    withField({ [k]: wrongType[k] }),
    false,
  ]),
  ["an extra key", withField({ extra: 1 }), false],
  ["an extra key named constructor", withField({ constructor: "x" }), false],
  [
    "an own __proto__ key",
    JSON.parse(`{"__proto__":{},${JSON.stringify(good).slice(1)}`),
    false,
  ],
  ["empty sources", withField({ sources: [] }), false],
  ["a null source", withField({ sources: [null] }), false],
  [
    "a second source that is bad",
    withField({ sources: [source, { src: "x" }] }),
    false,
  ],
  [
    "an extra key in a source",
    withField({ sources: [{ ...source, extra: 1 }] }),
    false,
  ],
  [
    "an empty source name",
    withField({ sources: [{ ...source, src: "" }] }),
    false,
  ],
  [
    "an empty source type",
    withField({ sources: [{ ...source, type: "" }] }),
    false,
  ],
  ["an empty poster", withField({ poster: "" }), false],
  ["an empty id", withField({ id: "" }), false],
  ["a capital in the id", withField({ id: "Gpt2" }), false],
  ["width 0", withField({ width: 0 }), false],
  ["width -1", withField({ width: -1 }), false],
  ["width 1.5", withField({ width: 1.5 }), false],
  ["width 2^53", withField({ width: 2 ** 53 }), false],
  ["height 2^53", withField({ height: 2 ** 53 }), false],
  ["duration 0", withField({ durationMs: 0 }), false],
  ["duration Infinity", withField({ durationMs: Infinity }), false],
  ["null", null, false],
  ["an array", [good], false],
  ["a string", "gpt2-cpp", false],
];

describe("the browser's guard and the schema", () => {
  it.each(rows)("%s", (_name, value, expected) => {
    expect(MediaManifestEntrySchema.safeParse(value).success).toBe(expected);
    expect(isMediaManifestEntry(value)).toBe(expected);
  });
});

// The id pattern is written twice: here for the browser, and in schema.ts,
// which the API compiles on its own.
describe("isId", () => {
  it.each<[unknown, boolean]>([
    ["a", true],
    ["gpt2-cpp", true],
    ["0-1", true],
    ["a".repeat(10_000), true],
    ["", false],
    ["A", false],
    ["-a", false],
    ["a-", false],
    ["a--b", false],
    ["a b", false],
    ["a_b", false],
    ["a.b", false],
    ["../x", false],
    ["a\n", false],
    ["a\0", false],
    ["__proto__", false],
    ["\u00e9", false],
    [1, false],
    [null, false],
    [undefined, false],
    [["a"], false],
  ])("answers as IdSchema does for %j", (value, ok) => {
    expect(isId(value)).toBe(ok);
    expect(IdSchema.safeParse(value).success).toBe(ok);
  });
});
