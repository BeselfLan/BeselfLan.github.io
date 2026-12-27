import type { MediaManifestEntry } from "./schema";

// The browser's check of a media manifest entry: the same answer as
// MediaManifestEntrySchema, without shipping Zod. media.test.ts runs both over
// one table. Each table below is typed from the schema, so a field added or
// retyped there is a type error here.

type Guard<T> = (value: unknown) => value is T;
type Shape<T> = { [K in keyof Required<T>]: Guard<T[K]> };

/** A plain object with no key outside `shape`, whose every check passes. */
function objectOf<T>(shape: Shape<T>): Guard<T> {
  const checks = Object.entries(shape as Record<string, Guard<unknown>>);
  return (value): value is T =>
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    // Not `in`, which would accept a key named `constructor`.
    Object.keys(value).every((key) => Object.hasOwn(shape, key)) &&
    checks.every(([key, check]) =>
      check((value as Record<string, unknown>)[key]),
    );
}

const isText = (value: unknown): value is string =>
  typeof value === "string" && value !== "";
/** IdSchema's pattern, repeated: importing it would bring Zod along. */
export const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value);
const isPositive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;
// Safe integers only, as Zod's `.int()`.
const isSize = (value: unknown): value is number =>
  isPositive(value) && Number.isSafeInteger(value);

const isSource = objectOf<MediaManifestEntry["sources"][number]>({
  src: isText,
  type: isText,
});
const isSources = (value: unknown): value is MediaManifestEntry["sources"] =>
  Array.isArray(value) && value.length > 0 && value.every(isSource);

export const isMediaManifestEntry = objectOf<MediaManifestEntry>({
  id: isId,
  sources: isSources,
  poster: isText,
  width: isSize,
  height: isSize,
  durationMs: isPositive,
});
