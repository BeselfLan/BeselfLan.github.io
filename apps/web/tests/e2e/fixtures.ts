import {
  expect,
  test as base,
  type Locator,
  type Page,
} from "@playwright/test";

// What the specs share: the error guard, a session that has already booted, and
// a few helpers. A spec imports `test` from here and gets the guard without
// asking. Page-specific helpers stay in their own spec.

/**
 * Playwright's `test` with `errors`: every console error and uncaught page error
 * of `page`, which must be empty when the test ends. Chromium logs a failed load
 * as a console error, so a missing file lands here too. A test that expects an
 * error empties the list itself.
 */
export const test = base.extend<{ errors: string[] }>({
  errors: [
    // Not `use`: ESLint reads that name as React's hook.
    async ({ page }, provide) => {
      const errors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") errors.push(msg.text());
      });
      page.on("pageerror", (err) => errors.push(err.message));
      await provide(errors);
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
export type { Locator, Page };

export async function rect(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no bounding box");
  return box;
}

/**
 * A window is open and its enter fade is over: a press lands where it is aimed,
 * and axe, which reads a fading element at its current opacity, can scan it.
 */
export async function fadedIn(win: Locator) {
  await expect(win).toBeVisible();
  await expect(win.locator(":scope > div")).toHaveCSS("opacity", "1");
}

/**
 * Marks the session before any script of the page runs, and again after a
 * reload. `booted` makes `/` fast-boot, as a reload in the same tab does: a full
 * boot takes about 16 s (ADR-0027) and boot.spec.ts plays it. `welcomed` holds
 * back the welcome toast (#101), which would cover what a test clicks at the top
 * of the first empty desktop.
 */
export async function startSession(
  page: Page,
  { booted = true, welcomed = true } = {},
) {
  const keys = [
    ...(booted ? ["beselfos:booted"] : []),
    ...(welcomed ? ["beselfos:welcomed"] : []),
  ];
  await page.addInitScript((names) => {
    for (const name of names) sessionStorage.setItem(name, "1");
  }, keys);
}

/**
 * Opens the desktop without the boot's fade (`?boot=skip`), unless `path` names
 * a boot itself. Then it waits for the desktop to show, and for the boot to
 * finish. In a fading boot the desktop is mounted during desktop-enter while
 * the boot overlay fades for 400 ms, and the stage table accepts Restart and
 * Power Off only from desktop, the one stage where BootSequence renders nothing.
 */
export async function openDesktop(
  page: Page,
  { path = "/", allowWelcome = false } = {},
) {
  await startSession(page, { welcomed: !allowWelcome });
  const skip = `${path}${path.includes("?") ? "&" : "?"}boot=skip`;
  await page.goto(path.includes("boot=") ? path : skip);
  await expect(page.locator("[data-desktop]")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("[data-boot-stage]")).toHaveCount(0, {
    timeout: 5_000,
  });
}

/**
 * Gets past a full boot's log with presses, as a visitor can (ADR-0029): Space
 * until that stage is gone. The app ignores a press within 400 ms of the last,
 * so this needs no sleep. For a test whose subject is not the boot's length.
 */
export async function endBoot(page: Page) {
  const log = page.locator('[data-boot-stage="boot-log"]');
  // Long enough for `next dev` to compile the page.
  await expect(log).toBeAttached({ timeout: 30_000 });
  // Well under the 13 s or so an untouched log takes to end by itself, so a
  // press that did nothing fails here.
  await expect(async () => {
    await page.keyboard.press("Space");
    await expect(log).toHaveCount(0, { timeout: 150 });
  }).toPass({ intervals: [0], timeout: 5_000 });
}

/** Playwright's touchscreen only taps, so send the touch events directly. */
export async function touchDrag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  const cdp = await page.context().newCDPSession(page);
  const send = (
    type: "touchStart" | "touchMove" | "touchEnd",
    x: number,
    y: number,
  ) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
  await send("touchStart", from.x, from.y);
  for (let i = 1; i <= 6; i++) {
    await send(
      "touchMove",
      from.x + ((to.x - from.x) * i) / 6,
      from.y + ((to.y - from.y) * i) / 6,
    );
  }
  await send("touchEnd", to.x, to.y);
  await cdp.detach();
}
