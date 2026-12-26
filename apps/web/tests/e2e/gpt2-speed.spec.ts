import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoSeriousAxe } from "./axe";

// GPT-2 Speed Test in Chromium (#198), opened by its deep link. The race is
// real, so nothing here checks which loop won: this server is shared.
test.setTimeout(90_000); // The first request compiles the route and a worker.
test.use({ viewport: { width: 1440, height: 900 } });

const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

const HEADING = "I made my GPT-2 program about 20x faster.";
const INTRO =
  "A 64-token run went from 13.4 s to 0.65 s on my laptop. It took several steps. Swapping two loops came first and helped most. Race that one step on your device.";
const HINT = "The longer bar gets more math done in the same time.";
const RESULT =
  /^(Swapped loops: \d+\.\dx the work in the same time, on this device\.|About the same on this device\.|Swapped loops: \d+\.\dx slower on this device\.)$/;
const ANSWER = /^Same answer, to within 0\.0000\d$/;
const D5 =
  "In the C++ program this step gave 4.2x (24.0 s to 5.7 s, on a server). Compiler settings, SIMD and threads did the rest.";
const HIDDEN = "Stopped because the page was hidden. Run it again.";

const appWindow = (page: Page) => page.locator('[data-window-id="gpt2-speed"]');
const raceButton = (page: Page) =>
  appWindow(page).getByRole("button", {
    name: /^(Race them|Racing\.\.\.|Race again)$/,
  });
const statusOf = (page: Page) => appWindow(page).getByRole("status");
const barOf = (page: Page, side: "original" | "swapped") =>
  appWindow(page).locator(`[data-bar="${side}"]`);
const workers = (page: Page) => expect.poll(() => page.workers().length);

async function open(page: Page) {
  await page.goto("/?app=gpt2-speed");
  // The app loads lazily: the window shows first, with a skeleton.
  await expect(raceButton(page)).toBeVisible({ timeout: 30_000 });
  await expect(appWindow(page).locator(":scope > div")).toHaveCSS(
    "opacity",
    "1",
  );
}

/** What a visitor must see without scrolling, before pressing anything. */
async function expectTopInView(page: Page) {
  const win = appWindow(page);
  const items: Locator[] = [
    win.getByRole("heading", { name: HEADING }),
    win.getByText(INTRO),
    raceButton(page),
    barOf(page, "original").getByText("Original loops"),
    barOf(page, "swapped").getByText("Swapped loops"),
  ];
  for (const item of items) await expect(item).toBeInViewport({ ratio: 0.99 });
}

async function expectResult(page: Page) {
  const lines = statusOf(page).locator("p");
  await expect(lines).toHaveCount(3, { timeout: 20_000 });
  await expect(lines.nth(0)).toHaveText(RESULT);
  await expect(lines.nth(1)).toHaveText(ANSWER);
  await expect(lines.nth(2)).toHaveText(D5);
  for (const line of await lines.all()) {
    await expect(line).toBeInViewport({ ratio: 0.99 });
  }
}

/** Says the page is hidden or shown, as a browser does when a tab changes. */
const setVisibility = (page: Page, state: "hidden" | "visible") =>
  page.evaluate((state) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);

test("shows what was done and the button before anything runs", async ({
  page,
}) => {
  await open(page);
  await expectTopInView(page);
  const win = appWindow(page);
  await expect(win.getByRole("button", { name: "Close" })).toBeVisible();
  await expect(win.getByRole("button", { name: "Minimise" })).toHaveCount(0);
  await expect(page.locator("[data-dock-app]")).toHaveCount(4);
  expect(page.workers()).toHaveLength(0);
});

test("races in a worker, and the page stays responsive", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const seen = window as unknown as { longTasks: number };
    seen.longTasks = 0;
    new PerformanceObserver((list) => {
      for (const task of list.getEntries()) seen.longTasks += task.duration;
    }).observe({ type: "longtask" });
  });
  await raceButton(page).click();
  await workers(page).toBe(1);
  await expectResult(page);
  // On the page's own thread the race would add about 4,000 ms.
  const blocked = await page.evaluate(
    () => (window as unknown as { longTasks: number }).longTasks,
  );
  expect(blocked).toBeLessThan(1000);

  // The bars' widths have the ratio of their rows.
  const measure = async (side: "original" | "swapped") => {
    const count = await barOf(page, side)
      .locator("[data-bar-count]")
      .innerText();
    const box = await barOf(page, side)
      .locator("[data-bar-fill]")
      .boundingBox();
    return { rows: Number(count.replace(/\D/g, "")), width: box!.width };
  };
  await expect
    .poll(async () => {
      const [a, b] = [await measure("original"), await measure("swapped")];
      return Math.abs(b.width / a.width / (b.rows / a.rows) - 1);
    })
    .toBeLessThan(0.02);

  await workers(page).toBe(0);
  await expect(raceButton(page)).toHaveText("Race again");
  await expectNoSeriousAxe(page, "after a race", {
    include: ['[data-window-id="gpt2-speed"]'],
  });
});

test("closing the window stops the worker", async ({ page }) => {
  await open(page);
  await raceButton(page).click();
  await workers(page).toBe(1);
  // The window fades out after the press. Note whether it ever says the page
  // was hidden while it does.
  await page.evaluate((sentence) => {
    const seen = window as unknown as { saidHidden: boolean };
    seen.saidHidden = false;
    new MutationObserver(() => {
      if (document.body.textContent.includes(sentence)) seen.saidHidden = true;
    }).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, HIDDEN);
  await appWindow(page).getByRole("button", { name: "Close" }).click();
  await expect.poll(() => page.workers().length, { timeout: 2000 }).toBe(0);
  await expect(appWindow(page)).toHaveCount(0);
  expect(
    await page.evaluate(
      () => (window as unknown as { saidHidden: boolean }).saidHidden,
    ),
  ).toBe(false);
});

test("hiding the page throws the run away", async ({ page }) => {
  await open(page);
  await raceButton(page).click();
  await workers(page).toBe(1);
  await setVisibility(page, "hidden");
  await expect(statusOf(page)).toHaveText(HIDDEN);
  await workers(page).toBe(0);
  await setVisibility(page, "visible");
  await raceButton(page).click();
  await workers(page).toBe(1);
  await expectResult(page);
});

test.describe("with reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("runs from the keyboard alone", async ({ page }) => {
    await open(page);
    await appWindow(page).getByRole("button", { name: "Close" }).focus();
    await page.keyboard.press("Tab");
    await expect(raceButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(raceButton(page)).toHaveText("Racing...");
    await page.keyboard.press("Enter");
    await workers(page).toBe(1);
    // The second press made no second worker, even after a while.
    await page.waitForTimeout(500);
    expect(page.workers()).toHaveLength(1);
    await expect(raceButton(page)).toBeFocused();
    for (const side of ["original", "swapped"] as const) {
      await expect(barOf(page, side).locator("[data-bar-fill]")).toHaveCSS(
        "transition-duration",
        "0s",
      );
    }
    await expectResult(page);
    await expect(raceButton(page)).toBeFocused();
  });
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("shows the top and then the result, and nothing is too wide", async ({
    page,
  }) => {
    await open(page);
    await expectTopInView(page);
    await raceButton(page).tap();
    await expectResult(page);

    const tooWide = await appWindow(page).evaluate((win) =>
      [...win.querySelectorAll<HTMLElement>("*")]
        .filter(
          (el) =>
            !el.classList.contains("sr-only") &&
            (el.getBoundingClientRect().right >
              win.getBoundingClientRect().right + 0.5 ||
              (el.clientWidth > 0 && el.scrollWidth > el.clientWidth)),
        )
        .map((el) => el.outerHTML.slice(0, 80)),
    );
    expect(tooWide).toEqual([]);

    const [first, second] = await appWindow(page).locator("figure").all();
    const above = (await first.boundingBox())!;
    const below = (await second.boundingBox())!;
    expect(below.y).toBeGreaterThanOrEqual(above.y + above.height);
  });
});

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test.describe(`at ${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test("a race moves nothing under the result", async ({ page }) => {
      await open(page);
      const top = async () =>
        (await appWindow(page).locator("[data-cache]").boundingBox())!.y;
      await expect(statusOf(page)).toHaveText(HINT);
      const before = await top();

      await raceButton(page).click();
      await expect(
        barOf(page, "swapped").locator("[data-bar-count]"),
      ).not.toHaveText("0 rows");
      await expect(statusOf(page)).toHaveText(HINT);
      await expect(raceButton(page)).toHaveText("Racing...");
      expect(await top()).toBeCloseTo(before, 0);

      await expectResult(page);
      expect(await top()).toBeCloseTo(before, 0);
    });

    // axe skips what is scrolled out of sight, so the bottom is scanned too.
    test("has no serious axe finding, top or bottom", async ({ page }) => {
      await open(page);
      const scope = { include: ['[data-window-id="gpt2-speed"]'] };
      await expectNoSeriousAxe(page, "the top, before a race", scope);
      const link = appWindow(page).getByRole("link", {
        name: /optimization report/,
      });
      await link.scrollIntoViewIfNeeded();
      await expect(link).toBeInViewport({ ratio: 0.99 });
      await expectNoSeriousAxe(page, "the bottom, before a race", scope);
    });
  });
}
