import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ensureExport,
  isFresh,
  REAL_EXPORT,
  startExportServer,
  TEST_EXPORT,
} from "./exportServer";
import { expect, test } from "./fixtures";

// The tools the specs stand on: the export server and the shared fixtures. A
// fault in one would let every other spec pass for the wrong reason.

/** Writes files, by path from `root`, making their folders. */
async function write(root: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  }
}

test("an export is out of date exactly when something it is made from is newer", async () => {
  const repo = await mkdtemp(path.join(tmpdir(), "beselfos-fresh-"));
  const web = path.join(repo, "apps", "web");
  const OLD = new Date("2020-01-01T00:00:00Z");
  const BUILT = new Date("2021-01-01T00:00:00Z");
  const NEW = new Date("2022-01-01T00:00:00Z");
  const files = [
    "package-lock.json",
    "apps/web/next.config.ts",
    "apps/web/src/app/page.tsx",
    "apps/web/src/app/probe/page.dev.tsx",
    "apps/web/src/os/thing.test.tsx",
    "apps/web/public/icon.svg",
    "packages/content/src/index.ts",
  ];
  const folders = [
    "apps/web/src",
    "apps/web/src/app",
    "apps/web/src/app/probe",
    "apps/web/src/os",
    "apps/web/public",
    "packages/content/src",
  ];
  const age = (name: string, at: Date) => utimes(path.join(repo, name), at, at);
  /** Every source is old and both exports were built after them. */
  const reset = async () => {
    await write(repo, Object.fromEntries(files.map((f) => [f, "x"])));
    await write(web, {
      [`${REAL_EXPORT}/index.html`]: "x",
      [`${TEST_EXPORT}/index.html`]: "x",
    });
    for (const name of [...files, ...folders]) await age(name, OLD);
    for (const folder of [REAL_EXPORT, TEST_EXPORT]) {
      await age(`apps/web/${folder}/index.html`, BUILT);
    }
  };
  const state = async () => ({
    real: await isFresh(web, REAL_EXPORT),
    test: await isFresh(web, TEST_EXPORT),
  });
  const stale = { real: false, test: false };

  try {
    await reset();
    expect(await state(), "all older").toEqual({ real: true, test: true });

    await age("apps/web/src/app/page.tsx", NEW);
    expect(await state(), "a changed source").toEqual(stale);

    await reset();
    // Deleting it changes its folder's time and no file's.
    await rm(path.join(web, "public", "icon.svg"));
    expect(await state(), "a deleted source").toEqual(stale);

    await reset();
    await age("package-lock.json", NEW);
    expect(await state(), "a changed lockfile").toEqual(stale);

    await reset();
    await age("apps/web/src/os/thing.test.tsx", NEW);
    expect(await state(), "a changed test").toEqual({
      real: true,
      test: true,
    });

    await reset();
    await age("apps/web/src/app/probe/page.dev.tsx", NEW);
    expect(await state(), "a changed dev-only page").toEqual({
      real: true,
      test: false,
    });

    await reset();
    await rm(path.join(web, REAL_EXPORT, "index.html"));
    expect(await state(), "no index.html").toEqual({
      real: false,
      test: true,
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("an export is rebuilt after a changed build input, or an edit made while it was built", async () => {
  const repo = await mkdtemp(path.join(tmpdir(), "beselfos-inputs-"));
  const web = path.join(repo, "apps", "web");
  const OLD = new Date("2020-01-01T00:00:00Z");
  const files = [
    "package-lock.json",
    "apps/web/next.config.ts",
    "apps/web/src/page.tsx",
    "apps/web/public/icon.svg",
    "packages/content/src/index.ts",
  ];
  await write(repo, Object.fromEntries(files.map((f) => [f, "x"])));
  for (const name of [
    ...files,
    "apps/web/src",
    "apps/web/public",
    "packages/content/src",
  ]) {
    await utimes(path.join(repo, name), OLD, OLD);
  }

  /** Stands in for `npm run build`; `during` happens while it runs. */
  const build = (during?: () => Promise<void>) => async () => {
    await during?.();
    await write(web, { [`${TEST_EXPORT}/index.html`]: "built" });
  };
  const ensure = (during?: () => Promise<void>) =>
    ensureExport(web, TEST_EXPORT, build(during));
  const local = path.join(web, ".env.local");
  const variable = "NEXT_PUBLIC_TOOLS_PROBE";

  try {
    expect(await ensure(), "nothing built yet").toBe("built");
    expect(await ensure(), "nothing changed").toBe("fresh");

    process.env[variable] = "one";
    expect(await ensure(), "a new build variable").toBe("built");
    expect(await ensure()).toBe("fresh");
    delete process.env[variable];
    expect(await ensure(), "a build variable taken away").toBe("built");

    await writeFile(local, "x");
    expect(await ensure(), "a new .env.local").toBe("built");
    await utimes(local, OLD, OLD);
    expect(await ensure(), "a changed .env.local").toBe("built");
    expect(await ensure()).toBe("fresh");
    await rm(local);
    expect(await ensure(), "no more .env.local").toBe("built");

    // As `cp -p` of a saved copy does: the same size, and the old time back.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await writeFile(path.join(web, "public", "icon.svg"), "y");
    await utimes(path.join(web, "public", "icon.svg"), OLD, OLD);
    expect(await ensure(), "a file put back with its old time").toBe("built");
    expect(await ensure()).toBe("fresh");

    // As after `npm run build` by hand, with who knows what set.
    await write(web, { [`${TEST_EXPORT}/index.html`]: "by hand" });
    expect(await ensure(), "an export built elsewhere").toBe("built");

    process.env[variable] = "two";
    const edit = async () => {
      // Past the file system's coarse clock.
      await new Promise((resolve) => setTimeout(resolve, 50));
      await writeFile(path.join(web, "src", "page.tsx"), "edited");
    };
    expect(await ensure(edit)).toBe("built");
    expect(await ensure(), "a source edited during the build").toBe("built");
    expect(await ensure()).toBe("fresh");
  } finally {
    delete process.env[variable];
    await rm(repo, { recursive: true, force: true });
  }
});

test("the export server answers like a static host", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "beselfos-serve-"));
  const root = path.join(folder, "site");
  await write(folder, {
    "secret.txt": "outside",
    "site/index.html": "home",
    "site/dir/index.html": "inner",
    "site/404.html": "lost",
    "site/clip.webm": "0123456789",
  });
  const { server, origin } = await startExportServer(root);

  /** Sends the path as written: `fetch` would tidy away a `..`. */
  const get = (target: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; body: string; range?: string }>(
      (resolve, reject) => {
        const { hostname, port } = new URL(origin);
        http
          .get({ hostname, port, path: target, headers }, (res) => {
            let body = "";
            res.setEncoding("utf8");
            res.on("data", (chunk: string) => (body += chunk));
            res.on("end", () =>
              resolve({
                status: res.statusCode!,
                body,
                range: res.headers["content-range"],
              }),
            );
          })
          .on("error", reject);
      },
    );

  try {
    expect(await get("/")).toMatchObject({ status: 200, body: "home" });
    expect(await get("/dir/")).toMatchObject({ status: 200, body: "inner" });
    expect(await get("/nothing/")).toMatchObject({ status: 404, body: "lost" });
    expect(await get("/clip.webm", { Range: "bytes=2-4" })).toEqual({
      status: 206,
      body: "234",
      range: "bytes 2-4/10",
    });
    expect(await get("/clip.webm", { Range: "bytes=20-" })).toEqual({
      status: 416,
      body: "",
      range: "bytes */10",
    });
    for (const target of [
      "/../secret.txt",
      "/%2e%2e/secret.txt",
      "/..%2fsecret.txt",
    ]) {
      expect(await get(target), target).toMatchObject({
        status: 404,
        body: "lost",
      });
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(folder, { recursive: true, force: true });
  }
});

test("the guard hears a console error, an uncaught error and a failed load", async ({
  page,
  errors,
}) => {
  await page.goto("/e2e-css/");
  await expect(page.locator("[data-css-module-probe]")).toBeVisible();
  expect(errors).toEqual([]);

  await page.evaluate(() => {
    console.error("probe: console");
    setTimeout(() => {
      throw new Error("probe: uncaught");
    });
    const image = document.createElement("img");
    image.src = "/no-such-image.png";
    document.body.append(image);
  });
  await expect
    .poll(() => [...errors].sort())
    .toEqual([
      expect.stringContaining("404"),
      "probe: console",
      "probe: uncaught",
    ]);
  errors.length = 0;
});

test("an error left in the list fails its test", async ({ page, errors }) => {
  // Expected to fail: with the guard's last check gone it passes, and
  // Playwright reports that as the failure.
  test.fail();
  await page.evaluate(() => console.error("probe: left behind"));
  await expect.poll(() => errors.length).toBe(1);
});
