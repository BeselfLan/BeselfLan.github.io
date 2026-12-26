import { expect, openDesktop, test, type Page } from "./fixtures";

// How an app's code arrives (#217, ADR-0032). Only a build has a chunk per app,
// and only a browser has React's own timing. Nothing here is tagged @dev:
// dev.spec.ts already opens every app on `next dev`.

const APPS = ["projects", "skills", "about", "terminal"] as const;

const appWindow = (page: Page, id: string) =>
  page.locator(`[data-window-id="${id}"]`);
const dockIcon = (page: Page, id: string) =>
  page.locator(`[data-dock-app="${id}"]`);

/** The app is in its window: no skeleton, and some text of its own. */
async function shows(page: Page, id: string) {
  const content = appWindow(page, id).locator("[data-window-content]");
  await expect(content).toContainText(/\S{3}/);
  await expect(content.locator("[data-app-skeleton]")).toHaveCount(0);
}

const scriptCount = (page: Page) =>
  page.evaluate(
    () =>
      performance
        .getEntriesByType("resource")
        .filter((entry) => entry.name.endsWith(".js")).length,
  );

/**
 * Waits for the scripts that the HTML does not name, the early fetches, and
 * then for 2 s with no other. It gives up quietly, so that a build with no
 * early fetch fails on what the test is about and not on this wait.
 */
async function earlyFetchesDone(page: Page) {
  const html = await (await page.request.get("/")).text();
  const named: string[] =
    html.match(/\/_next\/static\/chunks\/[^"\\]+\.js/g) ?? [];
  await page
    .waitForFunction(
      (inHtml) => {
        const extra = performance
          .getEntriesByType("resource")
          .map((entry) => entry as PerformanceResourceTiming)
          .filter(
            (entry) =>
              entry.name.endsWith(".js") &&
              !inHtml.includes(new URL(entry.name).pathname),
          );
        // The installer and at least three apps.
        return (
          extra.length >= 4 &&
          performance.now() - Math.max(...extra.map((e) => e.responseEnd)) >
            2000
        );
      },
      named,
      { timeout: 10_000 },
    )
    .catch(() => {});
}

/**
 * Opens the desktop as a visitor who asks for less data, so that no app is
 * fetched before it is opened.
 */
async function openWithSaveData(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "connection", {
      value: { saveData: true },
      configurable: true,
    });
  });
  await openDesktop(page);
  // The installer of the early fetches is a chunk too, and comes first.
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
}

/**
 * Clicks the dock icon and gives the ms from the later of the click and the
 * last script's arrival to the app in its window, measured inside the page.
 */
const msFromCodeToApp = (page: Page, id: string) =>
  page.evaluate(
    (app) =>
      new Promise<number>((resolve) => {
        const clicked = performance.now();
        const observer = new MutationObserver(() => {
          const content = document.querySelector(
            `[data-window-id="${app}"] [data-window-content]`,
          );
          if (
            !content ||
            content.querySelector("[data-app-skeleton]") ||
            (content.textContent ?? "").trim().length < 3
          ) {
            return;
          }
          observer.disconnect();
          const ends = performance
            .getEntriesByType("resource")
            .filter((entry) => entry.name.endsWith(".js"))
            .map((e) => (e as PerformanceResourceTiming).responseEnd);
          resolve(performance.now() - Math.max(clicked, ...ends));
        });
        observer.observe(document.body, { childList: true, subtree: true });
        document
          .querySelector<HTMLElement>(`[data-dock-app="${app}"]`)!
          .click();
      }),
    id,
  );

test.describe("on a build", () => {
  test.skip(
    process.env.E2E_SERVER === "dev",
    "next dev compiles on request and names its chunks otherwise",
  );

  test("no skeleton once the early fetches are done", async ({ page }) => {
    await openDesktop(page);
    await earlyFetchesDone(page);
    // Every node that is ever added, so a skeleton of one frame counts.
    await page.evaluate(() => {
      const seen: string[] = [];
      Object.assign(window, { skeletons: seen });
      new MutationObserver((records) => {
        for (const node of records.flatMap((r) => [...r.addedNodes])) {
          if (
            node instanceof Element &&
            (node.matches("[data-app-skeleton]") ||
              node.querySelector("[data-app-skeleton]"))
          ) {
            seen.push(
              node
                .closest("[data-window-id]")
                ?.getAttribute("data-window-id") ?? "a window",
            );
          }
        }
      }).observe(document.body, { childList: true, subtree: true });
    });

    for (const id of APPS) {
      await dockIcon(page, id).click();
      await shows(page, id);
    }
    expect(
      await page.evaluate(
        () => (window as unknown as { skeletons: string[] }).skeletons,
      ),
    ).toEqual([]);
  });

  // A starved browser can be slow to draw, as in boot.spec.ts's timing tests.
  // React's hold repeats exactly and a stall rarely does, so a build that has
  // the hold fails both attempts.
  test.describe("the time from code to app", { tag: "@timing" }, () => {
    test.describe.configure({ retries: 1 });

    test("an app shows within 100 ms of its code", async ({ page }) => {
      await openWithSaveData(page);
      const times: number[] = [];
      for (const id of APPS) {
        const before = await scriptCount(page);
        times.push(await msFromCodeToApp(page, id));
        // The code was not there before the click.
        expect(await scriptCount(page), id).toBeGreaterThan(before);
        // The next app opens on an empty desktop, well clear of this swap.
        // With other windows open, their updates can reveal a held app early,
        // and `React.lazy` would pass.
        await appWindow(page, id)
          .getByRole("button", { name: "Close", exact: true })
          .click();
        await expect(appWindow(page, id)).toHaveCount(0);
        await page.waitForTimeout(500);
      }
      const all = `ms from code to app: ${times.map(Math.round).join(", ")}`;
      console.log(all);
      // The smallest of four: a busy host only adds time to one, and React's
      // hold puts all four near 300.
      expect(Math.min(...times), all).toBeLessThan(100);
    });
  });
});

test("Reload downloads again", async ({ page, errors }) => {
  await openWithSaveData(page);

  const chunks = "**/_next/static/chunks/**";
  await page.route(chunks, (route) => route.abort());
  await dockIcon(page, "about").click();
  const about = appWindow(page, "about");
  await expect(about.getByText("This app crashed.")).toBeVisible();
  // Only what a failed download says.
  expect(errors.length).toBeGreaterThan(0);
  for (const error of errors) {
    expect(error).toMatch(/Failed to load|ChunkLoadError/);
  }
  errors.length = 0;

  await page.unroute(chunks);
  await about.getByRole("button", { name: "Reload" }).click();
  // A heading of the app: the title bar has one too.
  await expect(
    about.locator("[data-window-content]").getByRole("heading").first(),
  ).toBeVisible();
  await expect(about.getByText("This app crashed.")).toHaveCount(0);
});
