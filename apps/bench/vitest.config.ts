import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The web app's alias, so a test can load its registry.
  resolve: { alias: { "@": resolve(import.meta.dirname, "../web/src") } },
  test: { environment: "node", include: ["test/*.test.ts"] },
});
