// What a source file imports, read from its text, for the tests that keep code
// out of a chunk. Comments are dropped first. `[^;]` crosses a line break, so a
// multi-line import list matches.

export const stripComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");

const FROM =
  /^\s*(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s*["']([^"']+)["']/gm;
const BARE = /^\s*import\s*["']([^"']+)["']/gm;

/**
 * The module of each import or re-export that is not type-only, side-effect
 * imports included.
 */
export function valueImports(text: string): string[] {
  const code = stripComments(text);
  return [FROM, BARE].flatMap((re) => [...code.matchAll(re)].map((m) => m[1]));
}

/**
 * The module of each side-effect import and each value re-export: the two that
 * run or pass on another file whatever the importing file uses.
 */
export function passedOn(text: string): string[] {
  const code = stripComments(text);
  return [...code.matchAll(BARE), ...code.matchAll(FROM)]
    .filter((m) => !/^\s*import\b[\s\S]*\bfrom\b/.test(m[0]))
    .map((m) => m[1]);
}

/** The module of each `import()`, or null for one that is not a literal. */
export function dynamicImports(text: string): (string | null)[] {
  return [
    ...stripComments(text).matchAll(/\bimport\s*\(\s*(?:["']([^"']+)["'])?/g),
  ].map((m) => m[1] ?? null);
}
