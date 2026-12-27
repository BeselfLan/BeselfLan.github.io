import { defineConfig, devices } from "@playwright/test";

// What the specs run against (ADR-0031), by E2E_SERVER:
//
//   not set   the gate: the test export (and the real out/, each built if out of
//             date), then the tests tagged @dev on `next dev`
//   export    the test export only, built if out of date: quick, for one spec
//   dev       every spec on `next dev`, with no build
//
// The test export is on PORT and the `dev` project's server on PORT+1; with
// E2E_SERVER=dev, `next dev` takes PORT. One run at a time on a host.
const mode = process.env.E2E_SERVER;
if (mode !== undefined && mode !== "export" && mode !== "dev") {
  throw new Error(`E2E_SERVER is "export", "dev" or not set, not "${mode}"`);
}
const port = Number(process.env.PORT ?? 3000);
const devPort = mode === "dev" ? port : port + 1;
const exportUrl = `http://127.0.0.1:${port}`;
// Next answers its dev resources for `localhost` only.
const devUrl = `http://localhost:${devPort}`;

// A test on the export is quick. On `next dev` the first request compiles.
const EXPORT_TIMEOUT = 30_000;
const DEV_TIMEOUT = 90_000;

const exportServer = {
  command:
    "node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/e2e/exportServer.ts",
  url: exportUrl,
  // A server left running would test an old build without saying so.
  reuseExistingServer: false,
  timeout: 120_000,
  stdout: "pipe" as const,
  env: { PORT: String(port) },
};
const devServer = {
  command: "npm run dev",
  // Not `url`: asking for a page would compile it during start-up.
  port: devPort,
  reuseExistingServer: mode === "dev" && !process.env.CI,
  timeout: 120_000,
  env: { PORT: String(devPort) },
};

const chrome = devices["Desktop Chrome"];
const onExport = {
  name: "chromium",
  // It loads pages that only React's development build can fail.
  testIgnore: "dev.spec.ts",
  timeout: EXPORT_TIMEOUT,
  use: { ...chrome, baseURL: exportUrl },
};
// Only the development build reports React's warnings (a shared `key`, an unknown
// DOM prop) and Strict Mode faults. So one test or more for each surface of the
// site is tagged @dev and runs on it too, as do smoke.spec.ts and dev.spec.ts. A
// new panel needs one tagged test. One project, to keep memory down, and last, so
// its compiles do not run beside the boot's timing tests.
const onDev = {
  name: "dev",
  grep: /@dev/,
  // `next dev` alone takes up to 1.2 GB as it compiles. With three browsers
  // beside it the run passed 2.85 GB, once 3 GB, where the host stops a job.
  // `E2E_WORKERS` changes this number only when it is 1.
  workers: 2,
  timeout: DEV_TIMEOUT,
  use: { ...chrome, baseURL: devUrl },
};
const allOnDev = {
  name: "chromium",
  timeout: DEV_TIMEOUT,
  use: { ...chrome, baseURL: devUrl },
};

export default defineConfig({
  testDir: "tests/e2e",
  reporter: "list",
  // On GitHub a `test.only` left in a spec would pass by running it alone.
  forbidOnly: !!process.env.CI,
  // A picture of each failed test, in test-results/.
  use: { screenshot: "only-on-failure" },
  // The export is small to serve, so tests run side by side. `next dev` needs
  // the memory of several browsers, so it gets one.
  fullyParallel: true,
  workers: Number(process.env.E2E_WORKERS ?? (mode === "dev" ? 1 : 4)),
  projects:
    mode === "dev"
      ? [allOnDev]
      : mode === "export"
        ? [onExport]
        : [onExport, onDev],
  webServer:
    mode === "dev"
      ? [devServer]
      : mode === "export"
        ? [exportServer]
        : [exportServer, devServer],
});
