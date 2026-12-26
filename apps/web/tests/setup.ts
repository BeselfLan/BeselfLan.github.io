import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Every test file must start with clean globals. This file runs before each
// one, so finding the marker means two files share a global object (as under
// `--no-isolate`), and a test could pass or fail on what another file left.
const marker = "__beselfosTestFile";
if (marker in globalThis) {
  throw new Error(
    "test files are not isolated: this one sees another's globals",
  );
}
Object.defineProperty(globalThis, marker, { value: true, configurable: true });

afterEach(() => {
  cleanup();
});
