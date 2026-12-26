import { content } from "@beself/content";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoSeriousAxe } from "./axe";

// The desktop: top bar, wallpaper, clock, popovers, the dock, the App Grid, the
// desktop's right-click menu, the toasts and the welcome. Every test starts
// from openDesktop, which
// returns only once the boot is over. The dock's tests open apps by clicking
// their icons.
//
// The name and tagline come from the content package, so the test reads them
// from there too.
const { profile } = content;

test.setTimeout(60_000); // The first request compiles the route.

const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));
});
test.afterEach(() => {
  // A missing wallpaper file logs a failed request, so it fails the test here.
  expect(errors).toEqual([]);
});

async function rect(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no bounding box");
  return box;
}

const dock = (page: Page) => page.locator("[data-dock]");
const dockIcon = (page: Page, id: string) =>
  page.locator(`[data-dock-app="${id}"]`);

/**
 * Waits for the desktop to show, and then for the boot to finish. The desktop
 * is mounted during desktop-enter while the boot overlay fades for 400 ms, and
 * the stage table accepts Restart and Power Off only from desktop, the one
 * stage where BootSequence renders nothing.
 *
 * The session starts out booted, so `/` fast-boots, as a reload in the same tab
 * does: a full boot takes about 16 s (ADR-0027) and boot.spec.ts plays it. The
 * welcome flag below is a separate key (#101).
 *
 * The welcome toast (#101) shows for 4 s at the top centre of the first empty
 * desktop of a session, and would cover what a test clicks there. So unless
 * `allowWelcome` is set, the session starts out welcomed, through an init
 * script that runs before the page's own scripts (and again on a reload).
 */
async function openDesktop(
  page: Page,
  { path = "/", allowWelcome = false } = {},
) {
  await page.addInitScript(() =>
    sessionStorage.setItem("beselfos:booted", "1"),
  );
  if (!allowWelcome) {
    await page.addInitScript(() =>
      sessionStorage.setItem("beselfos:welcomed", "1"),
    );
  }
  await page.goto(path);
  await expect(page.locator("[data-desktop]")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("[data-boot-stage]")).toHaveCount(0, {
    timeout: 5_000,
  });
}

test("the top bar spans the top of the screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDesktop(page);

  const bar = page.locator("[data-topbar]");
  await expect(bar).toBeVisible();
  // The bar slides in over 300 ms, so wait until it has settled.
  await expect(async () => {
    const box = await rect(page.locator("[data-screen-box]"));
    const b = await rect(bar);
    const scale = box.width / 1440;
    expect(Math.abs(b.y - box.y)).toBeLessThanOrEqual(1);
    // 32 screen units, whatever the scale: a bar in client px would not be.
    expect(Math.abs(b.height / scale - 32)).toBeLessThanOrEqual(1);
    expect(Math.abs(b.width - box.width)).toBeLessThanOrEqual(1);
  }).toPass();

  await expect(bar.getByRole("button", { name: "Activities" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "System menu" })).toBeVisible();
  await expect(bar.locator("[data-clock]")).toBeVisible();
});

test.describe("the wallpaper", () => {
  test("loads by default", async ({ page }) => {
    const response = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/wallpapers/aubergine.svg",
      { timeout: 15_000 },
    );
    await openDesktop(page);
    expect((await response).status()).toBe(200);
    await expect(page.locator('[data-wallpaper="aubergine"]')).toBeVisible();
  });

  test("follows a stored setting", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        "beselfos:settings",
        JSON.stringify({
          state: { settings: { wallpaper: "mono" } },
          version: 0,
        }),
      );
    });
    await openDesktop(page);
    await expect(page.locator('[data-wallpaper="mono"]')).toBeVisible();
    await expect(page.locator('[data-wallpaper="aubergine"]')).toHaveCount(0);
  });
});

test.describe("the clock", () => {
  test.use({ timezoneId: "America/Toronto" });

  test("shows local time", async ({ page }) => {
    // Fixes only Date, so the boot timers keep running.
    await page.clock.setFixedTime(new Date("2026-11-04T14:05:00-05:00"));
    await openDesktop(page);
    const clock = page.locator("[data-clock]");
    await expect(clock).toContainText("Wed Nov 4");
    await expect(clock).toContainText("14:05");
  });
});

test("the network icon is honest", async ({ page }) => {
  await openDesktop(page);
  // v2's placeholder provider says "unknown" until #18.
  await expect(page.locator('[data-network-status="unknown"]')).toBeVisible();
  await expect(page.locator('[data-network-status="online"]')).toHaveCount(0);
});

test("the signature is visible in the bottom right", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDesktop(page);

  const signature = page.locator("[data-signature]");
  await expect(signature).toBeVisible();
  await expect(signature).toContainText(profile.name);
  await expect(signature).toContainText(profile.tagline);

  const box = await rect(page.locator("[data-screen-box]"));
  const s = await rect(signature);
  expect(s.x).toBeGreaterThanOrEqual(box.x + box.width / 2);
  expect(s.y).toBeGreaterThanOrEqual(box.y + box.height / 2);
  expect(s.x + s.width).toBeLessThanOrEqual(box.x + box.width + 1);
  expect(s.y + s.height).toBeLessThanOrEqual(box.y + box.height + 1);
});

test.describe("the popovers", () => {
  const systemMenu = (page: Page) =>
    page.getByRole("dialog", { name: "System menu" });
  const calendar = (page: Page) =>
    page.getByRole("dialog", { name: "Calendar and notifications" });

  /** Opens the System menu and chooses one of its items. */
  async function choose(page: Page, item: string) {
    await page.getByRole("button", { name: "System menu" }).click();
    await systemMenu(page).getByRole("menuitem", { name: item }).click();
  }

  test("the calendar opens under the clock, inside the screen", async ({
    page,
  }) => {
    // The scale is about 0.889 here and the box is about 60 px from the left,
    // so a popover portalled to the body would land visibly off.
    await page.setViewportSize({ width: 1400, height: 800 });
    await openDesktop(page);

    const clock = page.locator("[data-clock]");
    await clock.click();
    await expect(calendar(page)).toBeVisible();

    // The bar slides in over 300 ms and the popover is placed from the rect
    // the click read, so check the settled boxes.
    await expect(async () => {
      const box = await rect(page.locator("[data-screen-box]"));
      const bar = await rect(page.locator("[data-topbar]"));
      const c = await rect(clock);
      const d = await rect(calendar(page));
      expect(d.x).toBeGreaterThanOrEqual(box.x - 1);
      expect(d.y).toBeGreaterThanOrEqual(bar.y + bar.height - 0.5);
      expect(d.x + d.width).toBeLessThanOrEqual(box.x + box.width + 1);
      expect(d.y + d.height).toBeLessThanOrEqual(box.y + box.height + 1);
      // Centred under the clock, whatever the scale.
      expect(Math.abs(d.x + d.width / 2 - (c.x + c.width / 2))).toBeLessThan(2);
    }).toPass();

    await page.keyboard.press("Escape");
    await expect(calendar(page)).toHaveCount(0);
    await expect(clock).toBeFocused();

    // A press on the wallpaper, well away from the calendar, closes it too.
    await clock.click();
    await expect(calendar(page)).toBeVisible();
    const box = await rect(page.locator("[data-screen-box]"));
    const s = box.width / 1440;
    await page.mouse.click(box.x + 300 * s, box.y + 600 * s);
    await expect(calendar(page)).toHaveCount(0);
  });

  test("Settings lands in the calendar list", async ({ page }) => {
    await openDesktop(page);
    await page.getByRole("button", { name: "System menu" }).click();
    // A pattern, so #18 does not have to edit this test.
    await expect(systemMenu(page)).toContainText(
      /Media server: (unknown|online|offline)/,
    );
    await systemMenu(page).getByRole("menuitem", { name: "Settings" }).click();
    await expect(systemMenu(page)).toHaveCount(0);

    await page.locator("[data-clock]").click();
    const list = page.getByRole("list", { name: "Notifications" });
    await expect(list).toContainText("Settings");
    await expect(list).toContainText("The Settings app is coming soon.");
  });

  test("Restart replays the boot", async ({ page }) => {
    await openDesktop(page);
    await choose(page, "Restart");
    await expect(page.locator("[data-desktop]")).toHaveCount(0);
    await expect(page.locator('[data-boot-stage="boot-log"]')).toBeAttached({
      timeout: 10_000,
    });
    // Restart is always a full boot, about 16 s (ADR-0027).
    await expect(page.locator("[data-desktop]")).toBeVisible({
      timeout: 30_000,
    });
  });

  test("Power Off shuts down", async ({ page }) => {
    await openDesktop(page);
    await choose(page, "Power Off");
    await expect(page.locator("[data-desktop]")).toHaveCount(0, {
      timeout: 2_000,
    });
    await expect(page.locator('[data-boot-stage="off"]')).toBeAttached({
      timeout: 2_000,
    });
    // The screen stays black here. The power button that boots again is
    // tested in boot.spec.ts ("the power cycle"), so the test ends here.
  });
});

test.describe("the dock", () => {
  const frame = (page: Page, id: string) =>
    page.locator(`[data-window-id="${id}"]`);
  const menu = (page: Page) => page.getByRole("menu");

  async function centre(locator: Locator) {
    const box = await rect(locator);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  test("replaces the launcher", async ({ page }) => {
    await openDesktop(page);
    await expect(page.locator('nav[aria-label="Apps"]')).toHaveCount(0);
    await expect(dock(page)).toBeVisible();

    const ids = await page
      .locator("[data-dock-app]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-dock-app")));
    expect(ids).toEqual(["projects", "skills", "about", "terminal"]);

    // A missing file would fail the test through its console error as well.
    for (const id of ids) {
      const img = dockIcon(page, id!).locator("img");
      await expect
        .poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
        .toBeGreaterThan(0);
    }
    await expect(
      dock(page).getByRole("button", { name: "Show Applications" }),
    ).toBeVisible();
  });

  test("runs down the left under the top bar on a laptop", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openDesktop(page);
    await expect(dock(page)).toHaveAttribute("data-dock-side", "left");

    // The dock slides in over 300 ms, so wait until it has settled.
    await expect(async () => {
      const box = await rect(page.locator("[data-screen-box]"));
      const bar = await rect(page.locator("[data-topbar]"));
      const d = await rect(dock(page));
      const scale = box.width / 1440;
      expect(Math.abs(d.x - box.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(d.y - (bar.y + bar.height))).toBeLessThanOrEqual(1);
      expect(
        Math.abs(d.y + d.height - (box.y + box.height)),
      ).toBeLessThanOrEqual(1);
      // 64 screen units, whatever the scale.
      expect(Math.abs(d.width / scale - 64)).toBeLessThanOrEqual(1);
    }).toPass();
  });

  test("sits at the bottom in fullscreen mode, and its menu opens upwards", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDesktop(page);
    await expect(dock(page)).toHaveAttribute("data-dock-side", "bottom");

    await expect(async () => {
      const d = await rect(dock(page));
      expect(Math.abs(d.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(d.width - 390)).toBeLessThanOrEqual(1);
      expect(Math.abs(d.y + d.height - 844)).toBeLessThanOrEqual(1);
      expect(Math.abs(d.height - 64)).toBeLessThanOrEqual(1);
    }).toPass();

    const projects = dockIcon(page, "projects");
    await projects.click({ button: "right" });
    await expect(menu(page)).toBeVisible();
    // A menu that never flipped would be clamped over its own icon.
    await expect(async () => {
      const m = await rect(menu(page));
      const i = await rect(projects);
      expect(m.y + m.height).toBeLessThanOrEqual(i.y + 1);
    }).toPass();
  });

  test("a click toggles minimise and restore", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openDesktop(page);
    const projects = dockIcon(page, "projects");
    const win = frame(page, "projects");

    await projects.click();
    await expect(win).toBeVisible();
    await expect(win).toHaveAttribute("data-focused", "");
    await expect(projects).toHaveAttribute("data-running", "");

    await projects.click();
    await expect(win).toBeHidden();
    // It ended on the dock icon, not where it was.
    await expect(async () => {
      const icon = await centre(projects);
      const ended = await centre(win.locator(":scope > div"));
      expect(Math.abs(ended.x - icon.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(ended.y - icon.y)).toBeLessThanOrEqual(2);
    }).toPass();
    await expect(projects).toHaveAttribute("data-running", "");

    await projects.click();
    await expect(win).toBeVisible();
    await expect(win).toHaveAttribute("data-focused", "");
  });

  test("a click on an unfocused app focuses it", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openDesktop(page);
    await dockIcon(page, "projects").click();
    await dockIcon(page, "skills").click();
    await expect(frame(page, "skills")).toHaveAttribute("data-focused", "");
    await expect(frame(page, "projects")).not.toHaveAttribute("data-focused");

    await dockIcon(page, "projects").click();
    await expect(frame(page, "projects")).toHaveAttribute("data-focused", "");
    // One click raised it, and nothing was minimised.
    await expect(frame(page, "projects")).toBeVisible();
    await expect(frame(page, "skills")).toBeVisible();
    await expect(frame(page, "skills")).not.toHaveAttribute("data-focused");
  });

  test("the tooltip names the app", async ({ page }) => {
    await openDesktop(page);
    await dockIcon(page, "projects").hover();
    await expect(page.getByRole("tooltip")).toHaveText("Projects");
  });

  test("right-click shows the dock menu, and Esc closes it", async ({
    page,
  }) => {
    await openDesktop(page);
    const projects = dockIcon(page, "projects");

    await projects.click({ button: "right" });
    await expect(menu(page)).toBeVisible();
    await expect(
      menu(page).getByRole("menuitem", { name: "Unpin" }),
    ).toBeVisible();
    await expect(
      menu(page).getByRole("menuitem", { name: "Quit" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(menu(page)).toHaveCount(0);

    // Quit closes the app's window, and the running dot goes.
    await projects.click();
    await expect(frame(page, "projects")).toBeVisible();
    await expect(projects).toHaveAttribute("data-running", "");
    await projects.click({ button: "right" });
    await menu(page).getByRole("menuitem", { name: "Quit" }).click();
    await expect(frame(page, "projects")).toHaveCount(0);
    await expect(projects).not.toHaveAttribute("data-running");
    await expect(menu(page)).toHaveCount(0);

    // Unpin says it is coming soon, in the calendar's list for now.
    await projects.click({ button: "right" });
    await menu(page).getByRole("menuitem", { name: "Unpin" }).click();
    await expect(menu(page)).toHaveCount(0);
    await page.locator("[data-clock]").click();
    await expect(
      page.getByRole("list", { name: "Notifications" }),
    ).toContainText("Unpinning apps is coming soon.");
  });
});

test.describe("the App Grid", () => {
  const grid = (page: Page) =>
    page.getByRole("dialog", { name: "Applications" });
  const activities = (page: Page) =>
    page.getByRole("button", { name: "Activities" });
  const showApplications = (page: Page) =>
    page.getByRole("button", { name: "Show Applications" });

  test("opens on its first tile, and the arrow keys and Enter launch Skills", async ({
    page,
  }) => {
    await openDesktop(page);
    await activities(page).click();
    await expect(grid(page)).toBeVisible();
    // The grid has no field of its own: the top bar's search finds apps (#175).
    await expect(grid(page).getByRole("searchbox")).toHaveCount(0);
    await expect(
      grid(page).getByRole("button", { name: "Projects" }),
    ).toBeFocused();

    // Pressed with the keyboard, so a tile without focus fails.
    await page.keyboard.press("ArrowRight");
    await expect(
      grid(page).getByRole("button", { name: "Skills" }),
    ).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(grid(page)).toBeHidden();
    // By its id only: the Skills app draws its own content.
    const win = page.locator('[data-window-id="skills"]');
    await expect(win).toBeVisible();
    await expect(win).toHaveAttribute("data-focused", "");
  });

  test("Show Applications opens the grid below the top bar; Esc and Super close it", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openDesktop(page);
    await showApplications(page).click();
    await expect(grid(page)).toBeVisible();
    await expect(activities(page)).toHaveAttribute("aria-expanded", "true");

    // The bar slides in over 300 ms and the grid fades in over 150 ms, so
    // check the settled boxes.
    await expect(async () => {
      const box = await rect(page.locator("[data-screen-box]"));
      const bar = await rect(page.locator("[data-topbar]"));
      const g = await rect(grid(page));
      expect(Math.abs(g.y - (bar.y + bar.height))).toBeLessThanOrEqual(1);
      expect(
        Math.abs(g.y + g.height - (box.y + box.height)),
      ).toBeLessThanOrEqual(1);
      // Plan 9: a blur above 12 px is too heavy for Safari.
      const blur = await grid(page).evaluate(
        (el) => getComputedStyle(el).backdropFilter,
      );
      expect(blur).toBe("blur(12px)");
    }).toPass();

    await page.keyboard.press("Escape");
    await expect(grid(page)).toBeHidden();
    await expect(activities(page)).toHaveAttribute("aria-expanded", "false");

    // The grid covers the dock while it is open, so this is only possible
    // once Esc has closed it.
    await showApplications(page).click();
    await expect(grid(page)).toBeVisible();
    await page.keyboard.press("Meta");
    await expect(grid(page)).toBeHidden();
    await expect(activities(page)).toHaveAttribute("aria-expanded", "false");
  });
});

test("right-click on the desktop shows its menu, opens upwards low down, and Esc closes it", async ({
  page,
}) => {
  // The scale is about 0.889 here and the box is about 60 px from the left,
  // so a point converted twice, or not at all, would land visibly off.
  await page.setViewportSize({ width: 1400, height: 800 });
  await openDesktop(page);
  const box = await rect(page.locator("[data-screen-box]"));
  const s = box.width / 1440;
  const menu = page.getByRole("menu");
  const item = (name: string) => menu.getByRole("menuitem", { name });
  // A point on the bare wallpaper, in screen units from the box's corner.
  const at = (x: number, y: number) => ({
    x: box.x + x * s,
    y: box.y + y * s,
  });

  const high = at(700, 300);
  await page.mouse.click(high.x, high.y, { button: "right" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Change Background...",
    "Display Settings",
    "Open in Terminal",
  ]);
  await expect(item("Open in Terminal")).toBeEnabled();
  await expect(item("Change Background...")).toBeEnabled();
  // At the pointer, with the popover's 4 unit gap below it.
  await expect(async () => {
    const m = await rect(menu);
    expect(Math.abs(m.x - high.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(m.y - (high.y + 4 * s))).toBeLessThanOrEqual(2);
  }).toPass();

  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  // Low on the screen it opens upwards, as the dock's menu does.
  const low = at(700, 820);
  await page.mouse.click(low.x, low.y, { button: "right" });
  await expect(menu).toBeVisible();
  await expect(async () => {
    const m = await rect(menu);
    expect(m.y + m.height).toBeLessThanOrEqual(low.y + 1);
  }).toPass();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  await page.mouse.click(high.x, high.y, { button: "right" });
  await item("Change Background...").click();
  await expect(menu).toHaveCount(0);
  await expect(page.locator('[data-wallpaper="orange"]')).toBeVisible();

  await page.mouse.click(high.x, high.y, { button: "right" });
  await item("Display Settings").click();
  await expect(menu).toHaveCount(0);
  await page.locator("[data-clock]").click();
  await expect(page.getByRole("list", { name: "Notifications" })).toContainText(
    "Display settings are coming soon.",
  );
});

test("the focused app's name stays clear of the clock at 390 px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDesktop(page);
  await dockIcon(page, "about").click();
  await expect(page.locator('[data-window-id="about"]')).toBeVisible();

  // The bar draws no name in fullscreen mode, where the window's title bar
  // names the app. Either that, or a name that clears the clock: #77's name
  // spanned x 102 to 157 under a clock from x 129.5 to 260.5.
  await expect(async () => {
    const name = page.locator("[data-focused-app]");
    if ((await name.count()) === 0) return;
    const n = await rect(name);
    const c = await rect(page.locator("[data-clock]"));
    const apart = n.x + n.width <= c.x || c.x + c.width <= n.x;
    expect(apart).toBe(true);
  }).toPass();
});

// The toasts and the welcome (#101). A toast shows for 4 s, so a test that
// reads its text asserts it at once, and the calendar's list (the store, which
// outlives the toast) is where a notification is checked afterwards.

const toasts = (page: Page) => page.locator("[data-toast]");
const calendar = (page: Page) =>
  page.getByRole("dialog", { name: "Calendar and notifications" });
const notifyButton = (page: Page) =>
  page
    .locator('[data-window-id="hello"]')
    .getByRole("button", { name: "api.notify()", exact: true });
const listRows = (page: Page) =>
  page.getByRole("list", { name: "Notifications" }).getByRole("listitem");

test("a toast appears, leaves after about 4 s, and lands in the calendar list", async ({
  page,
}) => {
  // A deep link: the visitor already has an app in front of them, so the
  // desktop must not welcome them. allowWelcome checks that.
  await openDesktop(page, { path: "/?app=hello", allowWelcome: true });
  await expect(notifyButton(page)).toBeVisible({ timeout: 15_000 });

  // One evaluate: a MutationObserver on the region notes when the toast is
  // first there and when none is, in ms since the click. A slow frame skews
  // nothing, and a Playwright round trip does not enter the times.
  const t = await page.evaluate(
    () =>
      new Promise<{ shown: number; gone: number }>((resolve, reject) => {
        const region = document.querySelector("[data-toasts]");
        const button = [...document.querySelectorAll("button")].find(
          (b) => b.textContent === "api.notify()",
        );
        if (!region || !button) {
          reject(new Error("the toast region or the button is missing"));
          return;
        }
        const has = () =>
          [...document.querySelectorAll("[data-toast]")].some((el) =>
            el.textContent?.includes("Hello from Hello"),
          );
        const t0 = performance.now();
        let shown = -1;
        const observer = new MutationObserver(() => {
          const now = performance.now() - t0;
          if (shown < 0) {
            if (has()) shown = now;
          } else if (!has()) {
            observer.disconnect();
            clearTimeout(guard);
            resolve({ shown, gone: now });
          }
        });
        observer.observe(region, {
          childList: true,
          subtree: true,
          characterData: true,
        });
        const guard = setTimeout(() => {
          observer.disconnect();
          reject(new Error(`the toast came at ${shown} ms and never left`));
        }, 15_000);
        button.click();
      }),
  );
  expect(t.shown).toBeGreaterThanOrEqual(0);
  expect(t.shown).toBeLessThan(1000);
  // The click pushes at once and a timer never fires early, so the lower bound
  // holds on any host. The upper one leaves 2 s for a loaded host.
  expect(t.gone).toBeGreaterThanOrEqual(3990);
  expect(t.gone).toBeLessThan(6000);

  // It stayed in the list, and there was no welcome.
  await page.locator("[data-clock]").click();
  await expect(calendar(page)).toBeVisible();
  await expect(listRows(page)).toHaveCount(1);
  await expect(listRows(page).first()).toContainText("Hello from Hello");
  await expect(calendar(page)).not.toContainText("Welcome to BeselfOS");
});

test("toasts stack to at most three", async ({ page }) => {
  await openDesktop(page, { path: "/?app=hello" });
  await expect(notifyButton(page)).toBeVisible({ timeout: 15_000 });

  await page.evaluate(() => {
    const button = [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "api.notify()",
    );
    if (!button) throw new Error("the button is missing");
    for (let i = 0; i < 4; i++) button.click();
  });
  await expect(toasts(page)).toHaveCount(3);

  // All four are in the list: the fourth only pushed the first toast out.
  await page.locator("[data-clock]").click();
  await expect(calendar(page)).toBeVisible();
  await expect(listRows(page)).toHaveCount(4);
  await expect(
    listRows(page).filter({ hasText: "Hello from Hello" }),
  ).toHaveCount(4);
});

test("the welcome greets the first empty desktop, once per session", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDesktop(page, { allowWelcome: true });

  // It lives 4 s, so it is asserted at once.
  const welcome = toasts(page).filter({ hasText: "Welcome to BeselfOS" });
  await expect(welcome).toContainText(
    "Open Projects, Skills or About from the dock on the left.",
  );
  // And it is in the list, with the same words.
  await page.locator("[data-clock]").click();
  await expect(calendar(page)).toBeVisible();
  await expect(calendar(page)).toContainText("Welcome to BeselfOS");
  await expect(calendar(page)).toContainText(
    "Open Projects, Skills or About from the dock on the left.",
  );
  await page.keyboard.press("Escape");
  await expect(calendar(page)).toHaveCount(0);

  // A reload is a fast boot in the same session. The store starts empty, so a
  // second welcome would show in the list.
  await page.reload();
  await expect(page.locator("[data-desktop]")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("[data-boot-stage]")).toHaveCount(0, {
    timeout: 5_000,
  });
  await page.locator("[data-clock]").click();
  await expect(calendar(page)).toBeVisible();
  await expect(calendar(page)).not.toContainText("Welcome to BeselfOS");
  await expect(toasts(page)).toHaveCount(0);
});

test("on a phone the welcome points at the bottom dock", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDesktop(page, { allowWelcome: true });

  const welcome = toasts(page).filter({ hasText: "Welcome to BeselfOS" });
  await expect(welcome).toContainText(
    "Open Projects, Skills or About from the dock at the bottom.",
  );
  await expect(dock(page)).toHaveAttribute("data-dock-side", "bottom");

  // It fits the 390 wide screen, with the region's 16 unit padding on each
  // side (the scale is 1 in fullscreen mode). It slides in over 150 ms, so
  // check the settled box.
  await expect(async () => {
    const box = await rect(page.locator("[data-screen-box]"));
    const w = await rect(welcome);
    expect(w.x).toBeGreaterThanOrEqual(box.x - 1);
    expect(w.x + w.width).toBeLessThanOrEqual(box.x + box.width + 1);
    expect(Math.abs(w.x - box.x - 16)).toBeLessThanOrEqual(1);
    expect(Math.abs(w.width - (box.width - 32))).toBeLessThanOrEqual(1);
  }).toPass();
});

// The keyboard (#102): Alt+Tab, and Tab through the desktop in plan 4.8's
// order. Playwright sends keys straight to the page, so the OS that would take
// Alt+Tab never sees them. openDesktop starts every session welcomed, so no
// welcome toast joins the walk.

test.describe("the keyboard", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  const frame = (page: Page, id: string) =>
    page.locator(`[data-window-id="${id}"]`);
  const strip = (page: Page) => page.locator("[data-alt-tab]");
  const selected = (page: Page) =>
    strip(page).getByRole("option", { selected: true });
  // The window that holds keyboard focus, or null.
  const focusedWindowId = (page: Page) =>
    page.evaluate(
      () =>
        document.activeElement
          ?.closest("[data-window-id]")
          ?.getAttribute("data-window-id") ?? null,
    );
  const blurActive = (page: Page) =>
    page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  // Which part of the desktop holds focus: the bar, the dock, the Start here
  // card, a window's id.
  const groupOfActive = (page: Page) =>
    page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return "none";
      if (el.closest("[data-topbar]")) return "topbar";
      if (el.closest("[data-dock]")) return "dock";
      if (el.closest("[data-toasts]")) return "toasts";
      if (el.closest("[data-start-here]")) return "starthere";
      return (
        el.closest("[data-window-id]")?.getAttribute("data-window-id") ?? "?"
      );
    });
  const isFocused = (locator: Locator) =>
    locator.evaluate((el) => el === document.activeElement);

  // Hello from the deep link, then Projects and About from the dock.
  async function openThree(page: Page) {
    await openDesktop(page, { path: "/?app=hello" });
    await expect(frame(page, "hello")).toBeVisible({ timeout: 15_000 });
    await dockIcon(page, "projects").click();
    await expect(frame(page, "projects")).toBeVisible({ timeout: 15_000 });
    await dockIcon(page, "about").click();
    await expect(frame(page, "about")).toBeVisible({ timeout: 15_000 });
    await expect(frame(page, "about")).toHaveAttribute("data-focused", "");
  }

  test("Alt+Tab cycles windows, and Esc cancels", async ({ page }) => {
    await openThree(page);

    // Alt held, Tab pressed: the strip shows, and the window before the front
    // one is selected. Nothing is switched yet.
    await page.keyboard.down("Alt");
    await page.keyboard.press("Tab");
    await expect(strip(page)).toBeVisible();
    await expect(selected(page)).toContainText("Projects");
    await expect(frame(page, "about")).toHaveAttribute("data-focused", "");

    await page.keyboard.up("Alt");
    await expect(frame(page, "projects")).toHaveAttribute("data-focused", "");
    await expect(strip(page)).toHaveCount(0);
    // Keyboard focus moved into the window too.
    await expect.poll(() => focusedWindowId(page)).toBe("projects");

    // A quick press and release goes back to About.
    await page.keyboard.press("Alt+Tab");
    await expect(frame(page, "about")).toHaveAttribute("data-focused", "");
    await expect.poll(() => focusedWindowId(page)).toBe("about");

    // Two presses reach the third window, Hello.
    await page.keyboard.down("Alt");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(selected(page)).toContainText("Hello");
    await page.keyboard.up("Alt");
    await expect(frame(page, "hello")).toHaveAttribute("data-focused", "");
    await expect.poll(() => focusedWindowId(page)).toBe("hello");

    // Escape closes the strip and changes nothing.
    await page.keyboard.down("Alt");
    await page.keyboard.press("Tab");
    await expect(strip(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(strip(page)).toHaveCount(0);
    await page.keyboard.up("Alt");
    await expect(frame(page, "hello")).toHaveAttribute("data-focused", "");
    await expect(strip(page)).toHaveCount(0);
  });

  test("Alt+Tab brings back a minimised window", async ({ page }) => {
    await openDesktop(page, { path: "/?app=hello" });
    await expect(frame(page, "hello")).toBeVisible({ timeout: 15_000 });
    await dockIcon(page, "about").click();
    await expect(frame(page, "about")).toHaveAttribute("data-focused", "");

    await frame(page, "hello")
      .getByRole("button", { name: "Minimise", exact: true })
      .click();
    await expect(frame(page, "hello")).toBeHidden();
    await blurActive(page);

    // Hello is listed though it is minimised. Hold Alt and press Tab until it
    // is the selected option, then let go. The built-in cycleFocus would skip
    // it, with no strip at all.
    await page.keyboard.down("Alt");
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Tab");
      await expect(strip(page)).toBeVisible();
      if ((await selected(page).textContent())?.includes("Hello")) break;
    }
    await expect(selected(page)).toContainText("Hello");
    await page.keyboard.up("Alt");

    await expect(frame(page, "hello")).toBeVisible();
    await expect(frame(page, "hello")).toHaveAttribute("data-focused", "");
    // The frame is drawn before the focus moves into it (flushSync): focus on
    // a box that is still hidden would stay on the body.
    await expect.poll(() => focusedWindowId(page)).toBe("hello");
  });

  test("Tab goes top bar, dock, the Start here card, then windows by z, and the dock opens an app", async ({
    page,
  }) => {
    await openDesktop(page, { path: "/?app=hello" });
    await expect(frame(page, "hello")).toBeVisible({ timeout: 15_000 });
    await dockIcon(page, "about").click();
    await expect(frame(page, "about")).toHaveAttribute("data-focused", "");
    await blurActive(page);

    // From nothing, the first Tab is the top bar's first control.
    await page.keyboard.press("Tab");
    const activities = page.getByRole("button", {
      name: "Activities",
      exact: true,
    });
    await expect(activities).toBeFocused();

    // On to the end of the walk and round again. About is in front, so its
    // controls come before Hello's. The DOM has the windows before the bar
    // (#77); the walk does not follow it.
    const groups = ["topbar"];
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press("Tab");
      groups.push(await groupOfActive(page));
      if (await isFocused(activities)) break;
    }
    await expect(activities).toBeFocused();
    expect(groups.filter((g, i) => i === 0 || g !== groups[i - 1])).toEqual([
      "topbar",
      "dock",
      "starthere",
      "about",
      "hello",
      "topbar",
    ]);

    // Keyboard only: Tab to Projects in the dock, and Enter opens it.
    const projects = dockIcon(page, "projects");
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press("Tab");
      if (await isFocused(projects)) break;
    }
    await expect(projects).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(frame(page, "projects")).toBeVisible({ timeout: 15_000 });
  });

  test("Hide from the keyboard hands focus to Show Applications", async ({
    page,
  }) => {
    await openDesktop(page);
    const card = page.locator("[data-start-here]");
    await expect(card).toBeVisible();
    await blurActive(page);

    // Tab from nothing until Hide Start here has focus: the bar, the dock, then
    // the card's rows and links come first.
    const hide = card.getByRole("button", { name: "Hide Start here" });
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press("Tab");
      if (await isFocused(hide)) break;
    }
    await expect(hide).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(card).toHaveCount(0);
    await expect(
      dock(page).getByRole("button", { name: "Show Applications" }),
    ).toBeFocused();
  });

  test("Tab walks a video's native controls, then goes on to the next window", async ({
    page,
  }) => {
    // The controls sit in the browser's closed shadow root: the page sees only
    // the <video> as the active element while focus is among them, and a
    // focusin only when it leaves. So this needs a real browser and a real
    // video: jsdom focuses neither.
    await openDesktop(page, { path: "/?app=projects&item=deadknight" });
    const play = frame(page, "projects")
      .locator("[data-detail-panel]")
      .getByRole("button", { name: "Play demo", exact: true });
    await expect(play).toHaveAttribute("data-media", "ready", {
      timeout: 15_000,
    });
    await play.click();
    const demo = frame(page, "video-player:deadknight");
    await expect(demo.locator('[data-video-state="ready"]')).toBeVisible({
      timeout: 15_000,
    });
    const video = demo.locator("video");
    const onVideo = () => isFocused(video);

    await video.focus();
    expect(await onVideo()).toBe(true);

    // The first Tab goes into the native controls (the play button), so the
    // video is still the active element. A desktop that moved on at once would
    // skip them all.
    await page.keyboard.press("Tab");
    expect(await onVideo()).toBe(true);

    // On through the rest of the controls. Leaving them is the browser's Tab,
    // which would land on Activities, after the windows in the DOM; the
    // desktop takes it on to the next window by z: Projects, behind the player.
    for (let i = 0; i < 10 && (await onVideo()); i++) {
      await page.keyboard.press("Tab");
    }
    expect(await onVideo()).toBe(false);
    await expect.poll(() => focusedWindowId(page)).toBe("projects");
    await expect(frame(page, "projects")).toHaveAttribute("data-focused", "");

    // One video at a time: the host is short on memory. Projects is in front of
    // the player now, so Close is pressed from the keyboard, not clicked.
    await demo.getByRole("button", { name: "Close", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(demo).toHaveCount(0);
  });

  // Focus follows the window (#146): opening, restoring or choosing a window
  // puts keyboard focus inside it, and closing the one that has it hands focus
  // on.

  test("Enter on a dock icon puts focus in the new window", async ({
    page,
  }) => {
    await openDesktop(page);
    await blurActive(page);

    const projects = dockIcon(page, "projects");
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press("Tab");
      if (await isFocused(projects)) break;
    }
    await expect(projects).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(frame(page, "projects")).toBeVisible({ timeout: 15_000 });
    // Not left on the dock icon, which a desktop without the hook would do.
    await expect.poll(() => focusedWindowId(page)).toBe("projects");
  });

  test("a launch from the App Grid focuses the window", async ({ page }) => {
    await openDesktop(page);
    await page.getByRole("button", { name: "Activities" }).click();
    await expect(page.locator('[data-app-grid-tile="projects"]')).toBeFocused();
    // Projects, Skills, About: two arrows reach About.
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(page.locator('[data-app-grid-tile="about"]')).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(frame(page, "about")).toBeVisible({ timeout: 15_000 });
    // The grid gives focus back to Activities as it closes; the window wins.
    await expect.poll(() => focusedWindowId(page)).toBe("about");
  });

  test("a deep link starts with focus in its window", async ({ page }) => {
    await openDesktop(page, { path: "/?app=about" });
    await expect(frame(page, "about")).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => focusedWindowId(page)).toBe("about");
  });

  test("Close hands focus to the window below", async ({ page }) => {
    await openDesktop(page, { path: "/?app=hello" });
    await expect(frame(page, "hello")).toBeVisible({ timeout: 15_000 });
    await dockIcon(page, "about").click();
    await expect(frame(page, "about")).toHaveAttribute("data-focused", "");

    await frame(page, "about")
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await expect(frame(page, "about")).toHaveCount(0);
    await expect.poll(() => focusedWindowId(page)).toBe("hello");
  });
});

// The desktop's surfaces under axe (#146). Each scan is limited to one
// surface, so a finding names the surface, and every scan waits for its
// surface first. Reduced motion, so no surface is caught mid-fade: axe reads a
// fading element at its current opacity, and the colours are the same either
// way. 1440x900 is scale 1, so the laptop's CSS scale shrinks nothing.
test.describe("axe on the desktop", () => {
  test.use({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  test.setTimeout(90_000);

  const PORTAL = ["[data-screen-portal]"];

  test("the desktop passes axe", async ({ page }) => {
    await openDesktop(page, { allowWelcome: true });

    await test.step("the top bar, the dock, a toast, the signature and the Start here card", async () => {
      await expect(page.locator("[data-toast]")).toBeVisible();
      await expect(page.locator("[data-start-here]")).toBeVisible();
      await expectNoSeriousAxe(
        page,
        "the top bar, dock, toasts, signature, Start here card",
        {
          include: [
            "[data-topbar]",
            "[data-dock]",
            "[data-toasts]",
            "[data-signature]",
            "[data-start-here]",
          ],
        },
      );
      // The scan covered a toast: it has not left yet.
      await expect(page.locator("[data-toast]")).toHaveCount(1);
    });

    await test.step("the App Grid", async () => {
      await page.getByRole("button", { name: "Activities" }).click();
      await expect(
        page.locator('[data-app-grid-tile="projects"]'),
      ).toBeFocused();
      await expectNoSeriousAxe(page, "the App Grid", {
        include: ["[data-app-grid]"],
      });
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-app-grid]")).toBeHidden();
    });

    await test.step("the calendar", async () => {
      await page.locator("[data-clock]").click();
      const calendar = page.getByRole("dialog", {
        name: "Calendar and notifications",
      });
      await expect(calendar).toBeVisible();
      await expectNoSeriousAxe(page, "the calendar", { include: PORTAL });
      await page.keyboard.press("Escape");
      await expect(calendar).toHaveCount(0);
    });

    await test.step("the System menu", async () => {
      await page.getByRole("button", { name: "System menu" }).click();
      const menu = page.getByRole("dialog", { name: "System menu" });
      await expect(menu).toBeVisible();
      await expectNoSeriousAxe(page, "the System menu", { include: PORTAL });
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    });

    await test.step("the dock menu", async () => {
      await dockIcon(page, "projects").focus();
      await page.keyboard.press("Shift+F10");
      const portal = page.locator("[data-screen-portal]");
      await expect(portal.getByRole("menu")).toBeVisible();
      await expectNoSeriousAxe(page, "the dock menu", { include: PORTAL });
      await page.keyboard.press("Escape");
      await expect(portal.getByRole("menu")).toHaveCount(0);
    });

    await test.step("Alt+Tab", async () => {
      await dockIcon(page, "about").click();
      await expect(page.locator('[data-window-id="about"]')).toBeVisible({
        timeout: 15_000,
      });
      // Hello comes from the App Grid, the second way in.
      await page.getByRole("button", { name: "Activities" }).click();
      await page.locator('[data-app-grid-tile="hello"]').click();
      await expect(page.locator('[data-window-id="hello"]')).toBeVisible({
        timeout: 15_000,
      });

      await page.keyboard.down("Alt");
      await page.keyboard.press("Tab");
      await expect(page.locator("[data-alt-tab]")).toBeVisible();
      await expectNoSeriousAxe(page, "the Alt+Tab strip", {
        include: ["[data-alt-tab]"],
      });
      await page.keyboard.up("Alt");
    });
  });
});

// The Start here card (#165): a panel on the wallpaper layer that points to
// Projects, Skills, Experience and About, with links to GitHub, LinkedIn and
// email under them (#195). It sits behind every window. Projects, opened
// first, is 1040 units wide from x 96, so it ends at 1136, clear of the card's
// left edge at 1144; Skills, opened second, ends at 1128. The tests open the
// windows in that order, and never click the card through a window.
test.describe("the Start here card", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.setTimeout(90_000);

  const ROW_NAMES = [
    "Projects What I've built, with demos and code",
    "Skills Languages, frameworks and tools I use",
    "Experience The roles I've held",
    "About Who I am, my education and how to reach me",
  ];
  const card = (page: Page) =>
    page.getByRole("complementary", { name: "Start here" });
  const row = (page: Page, id: string) =>
    page.locator(`[data-start-here-row="${id}"]`);
  const frame = (page: Page, id: string) =>
    page.locator(`[data-window-id="${id}"]`);
  // `exact`: a name is otherwise a case-insensitive substring.
  const chip = (page: Page, name: string) =>
    frame(page, "projects")
      .getByRole("group", { name: "Filter" })
      .getByRole("button", { name, exact: true });

  const experienceIds = content.entries
    .filter((e) => e.kind === "experience")
    .map((e) => e.id);
  const allIds = content.entries.map((e) => e.id);

  // Projects on one chip: that chip pressed, the others named not, the count,
  // and exactly the chip's entries.
  async function expectOnChip(
    page: Page,
    name: "All" | "Experience",
    ids: string[],
  ) {
    const projects = frame(page, "projects");
    await expect(projects).toBeVisible({ timeout: 15_000 });
    await expect(projects).toHaveAttribute("data-focused", "");
    for (const other of ["All", "Experience", "Featured"]) {
      await expect(chip(page, other)).toHaveAttribute(
        "aria-pressed",
        String(other === name),
      );
    }
    await expect(projects.locator("[data-count]")).toHaveText(
      ids.length === 1 ? "1 item" : `${ids.length} items`,
    );
    await expect
      .poll(async () =>
        (
          await projects
            .locator("[data-entry-id]")
            .evaluateAll((els) =>
              els.map((el) => el.getAttribute("data-entry-id")),
            )
        ).sort(),
      )
      .toEqual([...ids].sort());
  }
  const expectOnExperience = (page: Page) =>
    expectOnChip(page, "Experience", experienceIds);
  const expectOnAll = (page: Page) => expectOnChip(page, "All", allIds);

  test("shows on a fresh session with its copy", async ({ page }) => {
    await openDesktop(page);
    const aside = card(page);
    await expect(aside).toBeVisible();
    await expect(
      aside.getByRole("heading", { name: "Start here" }),
    ).toBeVisible();

    // Four rows, then Hide, in this order, with these names.
    const buttons = aside.getByRole("button");
    await expect(buttons).toHaveCount(5);
    const names = [...ROW_NAMES, "Hide Start here"];
    for (const [i, name] of names.entries()) {
      await expect(buttons.nth(i)).toHaveAccessibleName(name);
    }

    // The dock's icons, drawn: a missing file would also be a console error.
    const images = aside.locator("img");
    await expect(images).toHaveCount(4);
    for (let i = 0; i < 4; i++) {
      const img = images.nth(i);
      await expect
        .poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
        .toBeGreaterThan(0);
    }

    // The three links, with the content package's addresses.
    expect(profile.linkedin).toBeTruthy();
    const group = aside.getByRole("group", { name: "Links" });
    const links = group.getByRole("link");
    const expected = [
      { name: "GitHub (opens in a new tab)", href: profile.github },
      { name: "LinkedIn (opens in a new tab)", href: profile.linkedin! },
      { name: "Email", href: `mailto:${profile.email}` },
    ];
    await expect(links).toHaveCount(expected.length);
    for (const [i, { name, href }] of expected.entries()) {
      const link = links.nth(i);
      await expect(link).toHaveAccessibleName(name);
      await expect(link).toHaveAttribute("href", href);
      if (name === "Email") {
        expect(await link.getAttribute("target")).toBeNull();
        expect(await link.getAttribute("rel")).toBeNull();
      } else {
        await expect(link).toHaveAttribute("target", "_blank");
        await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      }
    }
  });

  test("Projects opens on All, from any state", async ({ page }) => {
    await openDesktop(page);
    await expect(card(page)).toBeVisible();

    // 1. No window yet. With no args it would stay on Featured.
    await row(page, "projects").click();
    await expectOnAll(page);
    await expect(page).toHaveURL(/filter=all/);

    // 2. The Experience row, then the Projects row.
    await row(page, "experience").click();
    await expectOnExperience(page);
    await row(page, "projects").click();
    await expectOnAll(page);

    // 3. Minimised, on another chip: the click restores it on All.
    await chip(page, "Featured").click();
    await expect(chip(page, "Featured")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await frame(page, "projects")
      .getByRole("button", { name: "Minimise", exact: true })
      .click();
    await expect(frame(page, "projects")).toBeHidden();
    await row(page, "projects").click();
    await expectOnAll(page);
  });

  test("Experience opens Projects on the Experience chip, from any state", async ({
    page,
  }) => {
    await openDesktop(page);
    await expect(card(page)).toBeVisible();

    // 1. No window yet. With no args it would stay on Featured.
    await row(page, "experience").click();
    await expectOnExperience(page);
    await expect(page).toHaveURL(/filter=experience/);

    // 2. Another chip, then Experience: a shared args object would be stored
    // once, and Projects would stay on All.
    await chip(page, "All").click();
    await expect(chip(page, "All")).toHaveAttribute("aria-pressed", "true");
    await row(page, "experience").click();
    await expectOnExperience(page);

    // 3. Covered by Skills, on another chip: the click brings it forward on
    // Experience.
    await chip(page, "All").click();
    await expect(chip(page, "All")).toHaveAttribute("aria-pressed", "true");
    await row(page, "skills").click();
    await expect(frame(page, "skills")).toHaveAttribute("data-focused", "", {
      timeout: 15_000,
    });
    await expect(frame(page, "projects")).not.toHaveAttribute(
      "data-focused",
      "",
    );
    await row(page, "experience").click();
    await expectOnExperience(page);

    // 4. Minimised, on another chip: the click restores it. The dock's toggle
    // would minimise it, and a plain focus would leave it hidden.
    await chip(page, "Featured").click();
    await expect(chip(page, "Featured")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await frame(page, "projects")
      .getByRole("button", { name: "Minimise", exact: true })
      .click();
    await expect(frame(page, "projects")).toBeHidden();
    await row(page, "experience").click();
    await expectOnExperience(page);
  });

  test("Skills and About open their windows", async ({ page }) => {
    await openDesktop(page);
    for (const id of ["skills", "about"]) {
      await row(page, id).click();
      await expect(frame(page, id)).toBeVisible({ timeout: 15_000 });
      await expect(frame(page, id)).toHaveAttribute("data-focused", "");
      await expect(dockIcon(page, id)).toHaveAttribute("data-running", "");
    }

    // About is in front. Skills comes back to the front, and is not toggled away.
    await row(page, "skills").click();
    await expect(frame(page, "skills")).toHaveAttribute("data-focused", "");
    await expect(frame(page, "skills")).toBeVisible();
  });

  test("Hide holds for the session", async ({ page, browser, baseURL }) => {
    // No window is opened, so the URL stays "/" and a reload does not reopen one.
    await openDesktop(page);
    await expect(card(page)).toBeVisible();

    await card(page).getByRole("button", { name: "Hide Start here" }).click();
    await expect(card(page)).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        sessionStorage.getItem("beselfos:starthere-hidden"),
      ),
    ).toBe("1");

    // A reload in the same tab keeps it hidden. A card kept in React state
    // alone would be back.
    await page.reload();
    await expect(page.locator("[data-desktop]")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.locator("[data-boot-stage]")).toHaveCount(0, {
      timeout: 5_000,
    });
    await expect(dock(page)).toBeVisible();
    await expect(card(page)).toHaveCount(0);

    // A new session shows it again. localStorage would carry the flag over.
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1280, height: 800 },
    });
    try {
      const fresh = await context.newPage();
      await openDesktop(fresh);
      await expect(card(fresh)).toBeVisible();
    } finally {
      await context.close();
    }
  });

  for (const view of [
    { width: 1280, height: 800, mode: "laptop", gap: 0 },
    { width: 1440, height: 900, mode: "laptop", gap: 0 },
    { width: 390, height: 844, mode: "fullscreen", gap: 192 },
    { width: 320, height: 568, mode: "fullscreen", gap: 184 },
  ]) {
    test(`fits, clear of the bar, the dock, the toasts and the signature, at ${view.width}x${view.height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: view.width, height: view.height });
      await openDesktop(page, { allowWelcome: true });
      const welcome = toasts(page).filter({ hasText: "Welcome to BeselfOS" });
      await expect(welcome).toBeVisible();
      await expect(card(page)).toBeVisible();

      const overlaps = (
        a: Awaited<ReturnType<typeof rect>>,
        b: Awaited<ReturnType<typeof rect>>,
      ) =>
        a.x < b.x + b.width - 0.5 &&
        b.x < a.x + a.width - 0.5 &&
        a.y < b.y + b.height - 0.5 &&
        b.y < a.y + a.height - 0.5;
      const inside = (
        a: Awaited<ReturnType<typeof rect>>,
        b: Awaited<ReturnType<typeof rect>>,
      ) =>
        a.x >= b.x - 0.5 &&
        a.y >= b.y - 0.5 &&
        a.x + a.width <= b.x + b.width + 0.5 &&
        a.y + a.height <= b.y + b.height + 0.5;

      // The dock slides in for 300 ms and the toast for 150, so read the boxes
      // until they settle.
      await expect(async () => {
        const screen = await rect(page.locator("[data-screen-box]"));
        const box = await rect(card(page));
        const s = screen.width / 1440;

        for (const other of [
          page.locator("[data-topbar]"),
          dock(page),
          page.locator("[data-signature]"),
          welcome,
        ]) {
          const o = await rect(other);
          expect(
            overlaps(box, o),
            `the card ${JSON.stringify(box)} overlaps ${JSON.stringify(o)}`,
          ).toBe(false);
        }
        expect(inside(box, screen), JSON.stringify(box)).toBe(true);

        // Everything shows without scrolling.
        const { scroll, client } = await card(page).evaluate((el) => ({
          scroll: el.scrollHeight,
          client: el.clientHeight,
        }));
        expect(scroll, "the card scrolls").toBeLessThanOrEqual(client);

        const rows = card(page).locator("[data-start-here-row]");
        const links = card(page).getByRole("link");
        const hide = card(page).getByRole("button", {
          name: "Hide Start here",
        });
        await expect(rows).toHaveCount(4);
        await expect(links).toHaveCount(3);
        for (const [i, name] of ROW_NAMES.entries()) {
          // A line hidden with CSS would drop out of the name.
          await expect(rows.nth(i)).toHaveAccessibleName(name);
          const r = await rect(rows.nth(i));
          expect(inside(r, box), name).toBe(true);
          if (view.mode === "fullscreen") {
            expect(r.height).toBeGreaterThanOrEqual(36);
          }
        }
        const linkBoxes = [];
        for (let i = 0; i < 3; i++) {
          const l = await rect(links.nth(i));
          expect(inside(l, box), `link ${i}`).toBe(true);
          if (view.mode === "fullscreen") {
            expect(l.height).toBeGreaterThanOrEqual(24);
          }
          linkBoxes.push(l);
        }
        for (const l of linkBoxes) {
          expect(Math.abs(l.y - linkBoxes[0].y)).toBeLessThanOrEqual(0.5);
        }
        const h = await rect(hide);
        expect(inside(h, box), "Hide").toBe(true);
        expect(overlaps(h, await rect(rows.first())), "Hide and a row").toBe(
          false,
        );

        if (view.mode === "laptop") {
          // Top right, 16 units from the edge, 48 under the top, 280 wide.
          expect(
            Math.abs(box.x + box.width - (screen.x + screen.width - 16 * s)),
          ).toBeLessThanOrEqual(1);
          expect(Math.abs(box.y - (screen.y + 48 * s))).toBeLessThanOrEqual(1);
          expect(Math.abs(box.width - 280 * s)).toBeLessThanOrEqual(1);
        } else {
          // Full width with the 16 unit gutters, `gap` above the bottom.
          expect(Math.abs(box.x - (screen.x + 16))).toBeLessThanOrEqual(1);
          expect(Math.abs(box.width - (screen.width - 32))).toBeLessThanOrEqual(
            1,
          );
          expect(
            Math.abs(
              box.y + box.height - (screen.y + screen.height - view.gap),
            ),
          ).toBeLessThanOrEqual(1);
          const bar = await rect(page.locator("[data-topbar]"));
          expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
        }
      }).toPass({ timeout: 3_000 });
    });
  }
});

// The top-bar search (#175): a combobox in the bar, right after Activities, that
// finds projects, skills, experience, apps and About. Ctrl+K and / focus it
// from anywhere. The engine loads on the first focus or hover, so each test
// that types waits for the option it expects.

test.describe("the top-bar search", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.setTimeout(90_000);

  const bar = (page: Page) => page.locator("[data-topbar]");
  const field = (page: Page) =>
    bar(page).getByRole("combobox", { name: "Search" });
  const frame = (page: Page, id: string) =>
    page.locator(`[data-window-id="${id}"]`);
  const focusedName = (page: Page) => page.locator("[data-focused-app]");
  const panel = (page: Page) => page.locator("[data-search-panel]");
  const isFocused = (locator: Locator) =>
    locator.evaluate((el) => el === document.activeElement);
  // Whether keyboard focus is inside a window's frame.
  const focusIsIn = (page: Page, id: string) =>
    page.evaluate(
      (windowId) =>
        document.activeElement?.closest(`[data-window-id="${windowId}"]`) !==
        null,
      id,
    );
  // The screen's scale: client px per screen unit.
  const scaleOf = async (page: Page) =>
    (await rect(page.locator("[data-screen-box]"))).width / 1440;
  const titleOf = (id: string) => {
    const entry = content.entries.find((e) => e.id === id);
    if (!entry) throw new Error(`no entry ${id}`);
    return entry.title;
  };
  // An option whose name starts with `text`, which may hold regex characters.
  const optionStarting = (page: Page, text: string, selected?: boolean) =>
    page.getByRole("option", {
      name: new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
      selected,
    });

  test("is in the bar from the start, right after Activities", async ({
    page,
  }) => {
    await openDesktop(page);
    await expect(field(page)).toBeVisible();
    await expect(field(page)).toHaveAttribute(
      "placeholder",
      "Search projects, skills, experience",
    );
    await expect(bar(page).locator("[data-search-hint]")).toHaveText("Ctrl K");
    await expect(field(page)).toHaveAttribute("aria-expanded", "false");

    // The bar slides in over 300 ms, so read the boxes until they settle.
    await expect(async () => {
      const activities = await rect(
        bar(page).getByRole("button", { name: "Activities" }),
      );
      const search = await rect(field(page));
      expect(search.x).toBeGreaterThanOrEqual(
        activities.x + activities.width - 0.5,
      );
    }).toPass();

    await dockIcon(page, "projects").click();
    await expect(frame(page, "projects")).toBeVisible({ timeout: 15_000 });
    await expect(focusedName(page)).toHaveText("Projects");
    await expect(async () => {
      const search = await rect(field(page));
      const name = await rect(focusedName(page));
      expect(name.x).toBeGreaterThanOrEqual(search.x + search.width - 0.5);
    }).toPass();
  });

  test.describe("on the narrowest laptop", () => {
    test.use({ viewport: { width: 900, height: 600 } });

    test("fits between Activities and the clock with the app's name", async ({
      page,
    }) => {
      await openDesktop(page);
      await dockIcon(page, "projects").click();
      await expect(frame(page, "projects")).toBeVisible({ timeout: 15_000 });
      await expect(focusedName(page)).toHaveText("Projects");

      await expect(async () => {
        const s = await scaleOf(page);
        const search = await rect(field(page));
        const name = await rect(focusedName(page));
        const clock = await rect(bar(page).locator("[data-clock]"));
        // 304 units wide (w-76): the placeholder and the hint need it.
        expect(Math.abs(search.width / s - 304)).toBeLessThanOrEqual(1);
        expect(search.x + search.width).toBeLessThanOrEqual(name.x + 0.5);
        expect(name.x + name.width).toBeLessThanOrEqual(clock.x + 0.5);
      }).toPass();
    });

    test("shrinks before anything reaches the clock", async ({ page }) => {
      await openDesktop(page);
      await dockIcon(page, "projects").click();
      await expect(focusedName(page)).toHaveText("Projects");
      // An absurdly long name: the left group's cap makes the field give way
      // to its 160-unit minimum and the name truncate.
      await focusedName(page).evaluate((el) => {
        el.textContent = "A very long application name ".repeat(6);
      });

      await expect(async () => {
        const s = await scaleOf(page);
        const search = await rect(field(page));
        const name = await rect(focusedName(page));
        const clock = await rect(bar(page).locator("[data-clock]"));
        expect(search.width / s).toBeGreaterThanOrEqual(159);
        expect(search.width / s).toBeLessThan(304);
        expect(search.x + search.width).toBeLessThanOrEqual(name.x + 0.5);
        expect(name.x + name.width).toBeLessThanOrEqual(clock.x + 0.5);
      }).toPass();
    });
  });

  test('"python" and Enter opens Skills on Python, with focus in it', async ({
    page,
  }) => {
    await openDesktop(page);
    await field(page).click();
    // Typed with the keyboard, so a field without focus fails.
    await field(page).pressSequentially("python");
    await expect(optionStarting(page, "Python").first()).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.keyboard.press("Enter");

    await expect(frame(page, "skills")).toHaveAttribute("data-focused", "", {
      timeout: 15_000,
    });
    await expect(
      frame(page, "skills")
        .locator("[data-skill-panel]")
        .getByRole("heading", { level: 3, name: "Python" }),
    ).toBeVisible();
    await expect(field(page)).toHaveValue("");
    await expect(field(page)).toHaveAttribute("aria-expanded", "false");
    // S3: the focus moved into the window, and not back to the emptied field.
    await expect.poll(() => focusIsIn(page, "skills")).toBe(true);
  });

  test('"trivia" and a click opens it over a window, and Ctrl+K searches again from inside', async ({
    page,
  }) => {
    await openDesktop(page);
    // Skills first, so its frame lies under the dropdown.
    await dockIcon(page, "skills").click();
    await expect(frame(page, "skills")).toBeVisible({ timeout: 15_000 });

    await field(page).click();
    await field(page).pressSequentially("trivia");
    const trivia = optionStarting(page, titleOf("trivia-knockouts"));
    await expect(trivia).toBeVisible();
    // The premise: the window is under the dropdown, so the click below would
    // fail if the dropdown painted under it.
    const list = await rect(panel(page));
    const skills = await rect(frame(page, "skills"));
    expect(skills.x).toBeLessThan(list.x + list.width);
    expect(skills.x + skills.width).toBeGreaterThan(list.x);
    expect(skills.y + skills.height).toBeGreaterThan(list.y);

    await trivia.click();
    const detail = frame(page, "projects").locator("[data-detail-panel]");
    await expect(
      detail.getByRole("heading", {
        level: 3,
        name: titleOf("trivia-knockouts"),
      }),
    ).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => focusIsIn(page, "projects")).toBe(true);

    // The same-window case: Projects is already the focused window, so nothing
    // moves focus for the open except the explicit call.
    await page.keyboard.press("Control+k");
    await expect(field(page)).toBeFocused();
    await page.keyboard.type("kortright");
    await expect(
      optionStarting(page, titleOf("kortright-volunteer"), true),
    ).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(
      detail.getByRole("heading", {
        level: 3,
        name: titleOf("kortright-volunteer"),
      }),
    ).toBeVisible();
    await expect.poll(() => focusIsIn(page, "projects")).toBe(true);
  });

  test("shows the example chips on focus, and a chip runs its search", async ({
    page,
  }) => {
    await openDesktop(page);
    await field(page).click();
    await expect(page.getByText("Try:", { exact: true })).toBeVisible();
    const chips = page.getByRole("listbox", { name: "Try:" });
    await expect(chips.getByRole("option")).toHaveText([
      "Python",
      "React",
      "C",
      "PostgreSQL",
    ]);

    await chips.getByRole("option", { name: "React" }).click();
    await expect(field(page)).toHaveValue("React");
    await expect(optionStarting(page, "React", true).first()).toBeVisible();
    // A chip opens nothing.
    await expect(page.locator("[data-window-id]")).toHaveCount(0);
  });

  test("Ctrl+K, Cmd+K and / focus it; Escape steps back", async ({ page }) => {
    await openDesktop(page);
    await expect(field(page)).not.toBeFocused();

    await page.keyboard.press("Control+k");
    await expect(field(page)).toBeFocused();
    // Escape closes the list, and then gives focus back (to the body here).
    for (let i = 0; i < 3 && (await isFocused(field(page))); i++) {
      await page.keyboard.press("Escape");
    }
    await expect(field(page)).not.toBeFocused();

    await page.keyboard.press("Meta+k");
    await expect(field(page)).toBeFocused();
    for (let i = 0; i < 3 && (await isFocused(field(page))); i++) {
      await page.keyboard.press("Escape");
    }
    await expect(field(page)).not.toBeFocused();

    await page.keyboard.press("/");
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue("");
  });

  test("/ closes the App Grid and focuses the field", async ({ page }) => {
    await openDesktop(page);
    await page.getByRole("button", { name: "Activities" }).click();
    const grid = page.getByRole("dialog", { name: "Applications" });
    await expect(grid).toBeVisible();
    await expect(page.locator('[data-app-grid-tile="projects"]')).toBeFocused();

    await page.keyboard.press("/");
    await expect(grid).toBeHidden();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue("");
  });

  test("a click on it closes the App Grid and keeps the focus", async ({
    page,
  }) => {
    await openDesktop(page);
    await page.getByRole("button", { name: "Activities" }).click();
    const grid = page.getByRole("dialog", { name: "Applications" });
    await expect(grid).toBeVisible();

    await field(page).click();
    await expect(grid).toBeHidden();
    await expect(field(page)).toBeFocused();
  });

  test("Ctrl+K closes the calendar and focuses the field", async ({ page }) => {
    await openDesktop(page);
    await bar(page).locator("[data-clock]").click();
    const calendar = page.getByRole("dialog", {
      name: "Calendar and notifications",
    });
    await expect(calendar).toBeVisible();

    await page.keyboard.press("Control+k");
    await expect(calendar).toHaveCount(0);
    await expect(field(page)).toBeFocused();
  });

  test.describe("at 1440x900 with reduced motion", () => {
    test.use({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });

    test("the placeholder ends before the hint", async ({ page }) => {
      await openDesktop(page);
      await expect(field(page)).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      // In screen units. The screen is scaled to fit the page (a box is in
      // client px, so it is divided by the scale), while a computed style and a
      // canvas measure are in units already. The text is measured with the
      // input's own font.
      const scale = await scaleOf(page);
      const fit = await page.evaluate((scale) => {
        const input = document.querySelector<HTMLInputElement>(
          '[data-topbar] [role="combobox"]',
        )!;
        const hint = document.querySelector("[data-search-hint]")!;
        const style = getComputedStyle(input);
        const context = document.createElement("canvas").getContext("2d")!;
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const text = context.measureText(input.placeholder).width;
        const textEnd = parseFloat(style.paddingLeft) + text;
        const hintLeft =
          (hint.getBoundingClientRect().left -
            input.getBoundingClientRect().left) /
          scale;
        return {
          gap: hintLeft - textEnd,
          text,
          font: context.font,
          scale,
          width: input.getBoundingClientRect().width / scale,
          hintWidth: hint.getBoundingClientRect().width / scale,
        };
      }, scale);
      // Fails at 240 units, where the placeholder runs under the hint. The
      // measurements are in the message, for a font that changes.
      expect(fit.gap, JSON.stringify(fit)).toBeGreaterThanOrEqual(4);
    });

    test("passes axe with the chips, the results and no match", async ({
      page,
    }) => {
      await openDesktop(page);
      const scope = { include: ["[data-topbar]"] };

      await test.step("the chips", async () => {
        await field(page).click();
        await expect(page.getByRole("listbox", { name: "Try:" })).toBeVisible();
        await expectNoSeriousAxe(page, "the chips", scope);
      });

      await test.step('the results of "trivia"', async () => {
        await field(page).pressSequentially("trivia");
        await expect(
          page.getByRole("option", { selected: true }).first(),
        ).toBeVisible();
        await expectNoSeriousAxe(page, "the results", scope);
      });

      await test.step("no match", async () => {
        await field(page).fill("zzzz");
        await expect(bar(page).getByRole("status")).toHaveText(
          'No matches for "zzzz". Try a project name or a language like Python.',
        );
        await expectNoSeriousAxe(page, "no match", scope);
      });
    });
  });
});

// The top-bar search on a phone (#177). Fullscreen mode has no field in the
// bar: a Search button takes its place, and a tap opens a sheet under the bar.
// The phone clock draws the time only (S5), so a 40 px button fits at 390, 360
// and 320 px. The clock is pinned to its widest text, a Monday in May at
// midnight, so a wider date than today's cannot break the fit later.
test.describe("the top-bar search on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    timezoneId: "UTC",
    // The sheet fades in over 120 ms, and axe reads low contrast mid-fade.
    reducedMotion: "reduce",
  });
  test.setTimeout(90_000);

  test.beforeEach(async ({ page }) => {
    // Fixes only Date, so the boot timers keep running ("the clock" does the same).
    await page.clock.setFixedTime(new Date("2026-05-11T00:00:00Z"));
  });

  // Local helpers: the laptop describe's are scoped to it.
  const bar = (page: Page) => page.locator("[data-topbar]");
  const searchButton = (page: Page) =>
    bar(page).getByRole("button", { name: "Search", exact: true });
  const sheet = (page: Page) => page.locator("[data-search-sheet]");
  const combobox = (page: Page) =>
    bar(page).getByRole("combobox", { name: "Search" });
  const frame = (page: Page, id: string) =>
    page.locator(`[data-window-id="${id}"]`);
  // Whether keyboard focus is inside a window's frame.
  const focusIsIn = (page: Page, id: string) =>
    page.evaluate(
      (windowId) =>
        document.activeElement?.closest(`[data-window-id="${windowId}"]`) !==
        null,
      id,
    );
  // An option whose name starts with `text`.
  const optionStarting = (page: Page, text: string, selected?: boolean) =>
    page.getByRole("option", { name: new RegExp(`^${text}`), selected });

  test("fits at 390, 360 and 320 px: the time only, a 40 px Search button, no overlaps", async ({
    page,
  }) => {
    await openDesktop(page);
    // textContent holds the sr-only date, so this is also the proof of the pin.
    await expect(page.locator("[data-clock]")).toHaveText("Mon May 11 00:00");
    // The date is hidden and not gone: the name is still date and time.
    await expect(
      page.getByRole("button", { name: "Mon May 11 00:00", exact: true }),
    ).toBeVisible();

    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(async () => {
        const activities = await rect(
          bar(page).getByRole("button", { name: "Activities" }),
        );
        const search = await rect(searchButton(page));
        const clock = await rect(page.locator("[data-clock]"));
        const menu = await rect(
          bar(page).getByRole("button", { name: /^System menu/ }),
        );
        const message = JSON.stringify({
          width,
          activities,
          search,
          clock,
          menu,
        });
        // A 24 px button fails the first two, a date drawn on the phone (147
        // px) fails the clock's width, and px-3 left on Activities or on the
        // clock fails the overlaps at 320 px.
        expect(search.width, message).toBeGreaterThanOrEqual(39.5);
        expect(search.height, message).toBeGreaterThanOrEqual(31.5);
        expect(activities.x + activities.width, message).toBeLessThanOrEqual(
          search.x + 0.5,
        );
        expect(search.x + search.width, message).toBeLessThanOrEqual(
          clock.x + 0.5,
        );
        expect(clock.width, message).toBeLessThanOrEqual(52);
        expect(
          Math.abs(clock.x + clock.width / 2 - width / 2),
          message,
        ).toBeLessThanOrEqual(1);
        expect(clock.x + clock.width, message).toBeLessThanOrEqual(
          menu.x + 0.5,
        );
        expect(menu.x + menu.width, message).toBeLessThanOrEqual(width - 7.5);
      }).toPass();
    }
  });

  test("the date is one tap away in the calendar", async ({ page }) => {
    await openDesktop(page);
    await page.locator("[data-clock]").tap();
    const calendar = page.getByRole("dialog", {
      name: "Calendar and notifications",
    });
    await expect(calendar).toBeVisible();
    await expect(calendar.locator("[data-calendar-month]")).toHaveText(
      "May 2026",
    );
    await expect(calendar.locator('[aria-current="date"]')).toHaveText("11");
  });

  test("a tap opens a full-width sheet under the bar, with focus in its field", async ({
    page,
  }) => {
    await openDesktop(page);
    await expect(searchButton(page)).toHaveAttribute("aria-expanded", "false");
    await expect(sheet(page)).toBeHidden();
    await searchButton(page).tap();

    await expect(searchButton(page)).toHaveAttribute("aria-expanded", "true");
    await expect(combobox(page)).toBeFocused();
    const chips = page.getByRole("listbox", { name: "Try:" });
    await expect(chips).toBeVisible();
    await expect(chips.getByRole("option")).toHaveCount(4);

    await expect(async () => {
      const box = await rect(sheet(page));
      const message = JSON.stringify(box);
      expect(Math.abs(box.x), message).toBeLessThanOrEqual(1);
      expect(Math.abs(box.width - 390), message).toBeLessThanOrEqual(1);
      expect(Math.abs(box.y - 32), message).toBeLessThanOrEqual(1);
      // The dock's top is at 780: the sheet ends above it.
      expect(box.y + box.height, message).toBeLessThanOrEqual(780.5);
    }).toPass();

    // The cap is the store's work area (748 px here), and the field is 16 px
    // so that iOS does not zoom the page on focus.
    expect(
      await sheet(page).evaluate((el) => getComputedStyle(el).maxHeight),
    ).toBe("748px");
    expect(
      await combobox(page).evaluate((el) => getComputedStyle(el).fontSize),
    ).toBe("16px");
  });

  test("a second tap closes it, and so does a tap outside", async ({
    page,
  }) => {
    await openDesktop(page);
    await searchButton(page).tap();
    await expect(sheet(page)).toBeVisible();
    await searchButton(page).tap();
    await expect(sheet(page)).toBeHidden();
    await expect(searchButton(page)).toHaveAttribute("aria-expanded", "false");

    await searchButton(page).tap();
    await expect(sheet(page)).toBeVisible();
    const box = await rect(sheet(page));
    const y = box.y + box.height + 40;
    // The premise: the wallpaper is there, and not the bar, a window, the dock
    // or the Start here card, any of which would be a press on something else.
    const covered = await page.evaluate(
      (y) =>
        document
          .elementFromPoint(195, y)
          ?.closest(
            "[data-search-sheet], [data-topbar], [data-start-here], [data-window-id], [data-dock]",
          ) != null,
      y,
    );
    expect(covered, `something is at (195, ${y})`).toBe(false);

    await page.touchscreen.tap(195, y);
    await expect(sheet(page)).toBeHidden();
    await expect(searchButton(page)).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("[data-window-id]")).toHaveCount(0);
  });

  test('"python" and Enter open Skills full screen on Python, and the sheet closes', async ({
    page,
  }) => {
    await openDesktop(page);
    await searchButton(page).tap();
    // Typed with the keyboard, so a field without focus fails.
    await combobox(page).pressSequentially("python");
    await expect(optionStarting(page, "Python").first()).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.keyboard.press("Enter");

    await expect(async () => {
      const box = await rect(frame(page, "skills"));
      const message = JSON.stringify(box);
      expect(Math.abs(box.x), message).toBeLessThanOrEqual(1);
      expect(Math.abs(box.y - 32), message).toBeLessThanOrEqual(1);
      expect(Math.abs(box.width - 390), message).toBeLessThanOrEqual(1);
      expect(Math.abs(box.height - 748), message).toBeLessThanOrEqual(1);
    }).toPass({ timeout: 15_000 });
    await expect(
      frame(page, "skills")
        .locator("[data-skill-panel]")
        .getByRole("heading", { level: 3, name: "Python" }),
    ).toBeVisible();
    await expect(sheet(page)).toBeHidden();
    await expect(searchButton(page)).toHaveAttribute("aria-expanded", "false");
    // S3: the focus moved into the window, and not back to the bar.
    await expect.poll(() => focusIsIn(page, "skills")).toBe(true);
  });

  test("passes axe with the chips and with results", async ({ page }) => {
    await openDesktop(page);
    const scope = { include: ["[data-topbar]"] };
    await searchButton(page).tap();

    await expect(page.getByRole("listbox", { name: "Try:" })).toBeVisible();
    await expectNoSeriousAxe(page, "the phone sheet's chips", scope);

    await combobox(page).pressSequentially("trivia");
    await expect(
      page.getByRole("option", { selected: true }).first(),
    ).toBeVisible();
    await expectNoSeriousAxe(page, "the phone sheet's results", scope);
  });
});
