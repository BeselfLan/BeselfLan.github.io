import { expect, it } from "vitest";

// tests/setup.ts refuses a test file whose globals another file has used, and
// marks them for the next one. Without the mark that check proves nothing.
it("tests/setup.ts marks the globals of this file", () => {
  expect("__beselfosTestFile" in globalThis).toBe(true);
});
