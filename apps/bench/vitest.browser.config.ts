import { defineConfig } from "vitest/config";

// Needs a browser, so it is not part of `npm run check`.
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/browser/*.test.ts"],
    testTimeout: 120_000,
  },
});
