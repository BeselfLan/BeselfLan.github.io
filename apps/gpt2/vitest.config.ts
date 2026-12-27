import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // Compiles the C++ program once, before any test file.
    globalSetup: "test/build.ts",
    // npm run check runs this beside the web tests on a host with a 3 GB limit.
    maxWorkers: 2,
  },
});
