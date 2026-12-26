import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "jsdom",
    // jsdom is loaded once per worker, not once per file, and each file still
    // gets its own window and globals (tests/setup.ts checks that).
    pool: "vmThreads",
    // At most 4, and one core left free: 3 on a 4-core CI runner, as vitest
    // picks there itself. --maxWorkers and VITEST_MAX_WORKERS override it.
    maxWorkers: Math.min(4, Math.max(1, availableParallelism() - 1)),
    // Per worker. A worker whose heap passes it after a file is replaced, so
    // the memory of finished files is given back. Absolute, so it means the
    // same on every machine: unset, it is a share of the machine's memory.
    vmMemoryLimit: "500MB",
    setupFiles: ["./tests/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "tests/unit/**/*.test.{ts,tsx}"],
  },
});
