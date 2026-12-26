import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoSeriousAxe } from "./axe";

// The Browser app in Chromium (#197): a window on the deployed project sites.
// It never reaches a real site: the three origins are stubbed, and any other
// origin is recorded, aborted and fails the test.
test.setTimeout(60_000); // The first request compiles the route.
test.use({ viewport: { width: 1440, height: 900 } });

const STUBS = {
  trivia: "https://knockouts.vercel.app",
  todo: "https://2dolist.org",
  invoice: "https://invoice-creator-hvac.vercel.app",
} as const;
type Stub = keyof typeof STUBS;

// Written out, so a change to what a framed site may do fails here.
const BASE =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox";

const errors: string[] = [];
const strays: string[] = [];
let loads: Record<Stub, number>;

test.beforeEach(async ({ page, baseURL }) => {
  errors.length = 0;
  strays.length = 0;
  loads = { trivia: 0, todo: 0, invoice: 0 };
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));

  // First, so that the stubs, registered later, run before it.
  const own = new URL(baseURL!).origin;
  await page.route(
    (url) => url.origin !== own,
    (route) => {
      strays.push(route.request().url());
      return route.abort();
    },
  );
  for (const [name, origin] of Object.entries(STUBS) as [Stub, string][]) {
    await page.route(`${origin}/**`, (route) => {
      if (route.request().resourceType() === "document") loads[name]++;
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><title>${name}</title><body><h1>Stub ${name}</h1><input id="field" aria-label="Field"></body></html>`,
      });
    });
  }
});
test.afterEach(() => {
  expect(strays).toEqual([]);
  expect(errors).toEqual([]);
});

const win = (page: Page) => page.locator('[data-window-id="browser"]');
const frameEl = (page: Page) => win(page).locator("iframe");
const inFrame = (page: Page) => win(page).frameLocator("iframe");
const stub = (page: Page, name: Stub) =>
  inFrame(page).getByRole("heading", { name: `Stub ${name}` });
const button = (page: Page, name: string) =>
  win(page).getByRole("button", { name, exact: true });
const newTab = (page: Page) =>
  win(page).getByRole("link", { name: "Open in a new tab" });
const status = (page: Page) => win(page).getByRole("status");
const cards = (page: Page) => win(page).locator("[data-browser-card]");
const historyLength = (page: Page) => page.evaluate(() => history.length);

async function open(page: Page, query = "") {
  await page.goto(`/?app=browser${query}`);
  await expect(win(page)).toBeVisible({ timeout: 15_000 });
  // The app loads lazily: the window shows first, with a skeleton.
  await expect(win(page).locator("[data-app-skeleton]")).toHaveCount(0, {
    timeout: 15_000,
  });
}

async function openSite(page: Page, id: string, name: Stub) {
  await open(page, `&site=${id}`);
  await expect(stub(page, name)).toBeVisible({ timeout: 15_000 });
}

/** The window's enter fade is over. axe reads a fading element at its current opacity. */
const faded = (page: Page) =>
  expect(win(page).locator(":scope > div")).toHaveCSS("opacity", "1");

test("shows a site with its address, sandbox and link", async ({ page }) => {
  await openSite(page, "trivia-knockouts", "trivia");
  const frame = frameEl(page);
  await expect(frame).toHaveAttribute("src", "https://knockouts.vercel.app/");
  await expect(frame).toHaveAttribute("sandbox", BASE);
  await expect(frame).toHaveAttribute("title", "Trivia Game (knockouts)");
  await expect(frame).toHaveAttribute(
    "referrerpolicy",
    "strict-origin-when-cross-origin",
  );
  await expect(
    win(page).getByText("knockouts.vercel.app", { exact: true }),
  ).toBeVisible();
  await expect(newTab(page)).toHaveAttribute(
    "href",
    "https://knockouts.vercel.app/",
  );
  await expect(newTab(page)).toHaveAttribute("target", "_blank");
  await expect(newTab(page)).toHaveAttribute("rel", "noopener noreferrer");
  await expect(win(page).locator("[data-titlebar]")).toContainText(
    "Trivia Game (knockouts) -- Browser",
  );
  await expect(status(page)).toHaveText("");
});

test("only the invoice app gets the extra tokens, and the todo app the note", async ({
  page,
}) => {
  await openSite(page, "invoice-creator", "invoice");
  await expect(frameEl(page)).toHaveAttribute(
    "sandbox",
    `${BASE} allow-downloads allow-modals`,
  );
  await openSite(page, "todo-fullstack", "todo");
  await expect(frameEl(page)).toHaveAttribute("sandbox", BASE);
  await expect(
    win(page).getByText("To sign in, open it in a new tab."),
  ).toBeVisible();
});

for (const site of ["https://example.com", "portfolio-site", "nope"]) {
  test(`shows the start page for site=${site}`, async ({ page }) => {
    await open(page, `&site=${encodeURIComponent(site)}`);
    await expect(cards(page)).toHaveCount(3);
    await expect(frameEl(page)).toHaveCount(0);
  });
}

test("Home, a card and Reload add no history entry", async ({ page }) => {
  await openSite(page, "trivia-knockouts", "trivia");
  const length = await historyLength(page);

  await button(page, "Home").click();
  await expect(cards(page)).toHaveCount(3);
  await expect(page).toHaveURL(/\?app=browser$/);
  expect(await historyLength(page)).toBe(length);

  await button(page, "Full-Stack Todo List").click();
  await expect(stub(page, "todo")).toBeVisible();
  await expect(page).toHaveURL(/\?app=browser&site=todo-fullstack$/);
  expect(await historyLength(page)).toBe(length);
  expect(loads.todo).toBe(1);

  await button(page, "Reload").click();
  await expect.poll(() => loads.todo).toBe(2);
  await expect(stub(page, "todo")).toBeVisible();
  expect(await historyLength(page)).toBe(length);
});

test("a press anywhere on a card opens its site", async ({ page }) => {
  await open(page);
  await faded(page);
  const card = await box(cards(page).first());
  await page.mouse.click(card.x + 8, card.bottom - 8);
  await expect(frameEl(page)).toHaveCount(1);
});

test("a blocked link is explained, and Reload brings the site back", async ({
  page,
}) => {
  await openSite(page, "trivia-knockouts", "trivia");
  await expect(status(page)).toHaveText("");
  // A violation this soon after the load would mean the site itself was blocked.
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    document.dispatchEvent(
      new SecurityPolicyViolationEvent("securitypolicyviolation", {
        effectiveDirective: "frame-src",
        violatedDirective: "frame-src",
        blockedURI: "https://example.com/",
        documentURI: location.href,
        originalPolicy: "",
        disposition: "enforce",
        statusCode: 200,
      }),
    );
  });
  await expect(status(page)).toHaveText(
    "That link leaves Trivia Game (knockouts). Reload to go back.",
  );
  await button(page, "Reload").click();
  await expect(status(page)).toHaveText("");
  await expect(stub(page, "trivia")).toBeVisible();
});

test("a site that our policy blocks is said to be unshowable", async ({
  page,
}) => {
  await open(page);
  // A real policy, so the browser sends its own events in its own order.
  await page.evaluate(() => {
    const meta = document.createElement("meta");
    meta.httpEquiv = "Content-Security-Policy";
    meta.content = "frame-src 'none'";
    document.head.append(meta);
  });
  await button(page, "Trivia Game (knockouts)").click();
  await expect(status(page)).toHaveText(
    "This site cannot be shown here. Open it in a new tab.",
  );
  expect(loads.trivia).toBe(0);
  // The browser logs the refusal, and only that may be there.
  expect(errors.filter((e) => !e.includes("Content Security Policy"))).toEqual(
    [],
  );
  errors.length = 0;
});

test("minimise keeps the page, and close removes the dock icon", async ({
  page,
}) => {
  await openSite(page, "trivia-knockouts", "trivia");
  const field = inFrame(page).getByRole("textbox", { name: "Field" });
  await field.fill("kept");
  const icon = page.locator('[data-dock-app="browser"]');
  await expect(page.locator("[data-dock-app]")).toHaveCount(5);

  await button(page, "Minimise").click();
  await expect(win(page)).toBeHidden();
  await icon.click();
  await expect(win(page)).toBeVisible();
  await expect(field).toHaveValue("kept");
  expect(loads.trivia).toBe(1);

  await button(page, "Close").click();
  await expect(win(page)).toHaveCount(0);
  await expect(page.locator("[data-dock-app]")).toHaveCount(4);
});

test("works from the keyboard", async ({ page }) => {
  await open(page);
  await button(page, "Trivia Game (knockouts)").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Home")).toBeFocused();
  await expect(stub(page, "trivia")).toBeVisible();

  await newTab(page).focus();
  await page.keyboard.press("Tab");
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.tagName))
    .toBe("IFRAME");
});

async function box(target: Locator) {
  const found = await target.boundingBox();
  if (!found) throw new Error("no box");
  return {
    ...found,
    right: found.x + found.width,
    bottom: found.y + found.height,
  };
}

/** No two of the boxes share any area (half a pixel of rounding aside). */
function expectApart(boxes: Awaited<ReturnType<typeof box>>[]) {
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      const overlap =
        a.x < b.right - 0.5 &&
        b.x < a.right - 0.5 &&
        a.y < b.bottom - 0.5 &&
        b.y < a.bottom - 0.5;
      expect(overlap, JSON.stringify([a, b])).toBe(false);
    }
  }
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 320, height: 568 },
]) {
  for (const [id, name] of [
    ["invoice-creator", "invoice"],
    ["todo-fullstack", "todo"],
  ] as const) {
    test(`fits a ${viewport.width} px phone with ${id}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openSite(page, id, name);
      await faded(page);
      const inside = (b: Awaited<ReturnType<typeof box>>) => {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.right).toBeLessThanOrEqual(viewport.width + 0.5);
        expect(b.bottom).toBeLessThanOrEqual(viewport.height + 0.5);
      };

      const link = await box(newTab(page));
      const bar = [
        await box(button(page, "Home")),
        await box(button(page, "Reload")),
        await box(win(page).locator("[data-browser-host]")),
        link,
      ];
      bar.forEach(inside);
      expectApart(bar);
      // One line of 14 px text and its padding.
      expect(link.height).toBeLessThan(40);

      const note = win(page).locator("[data-browser-note]");
      const above =
        id === "todo-fullstack"
          ? note
          : win(page).locator("[data-browser-toolbar]");
      const frame = await box(frameEl(page));
      expect(Math.abs(frame.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(frame.width - viewport.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(frame.y - (await box(above)).bottom)).toBeLessThanOrEqual(
        1,
      );
      // The dock slides in from below, so it may not have met the frame yet.
      await expect
        .poll(async () =>
          Math.abs(frame.bottom - (await box(page.locator("[data-dock]"))).y),
        )
        .toBeLessThanOrEqual(1);

      const buttons = page.locator("[data-dock] button");
      await expect(buttons).toHaveCount(6);
      // The dock slides in from its edge.
      await expect
        .poll(async () => (await box(buttons.first())).bottom)
        .toBeLessThanOrEqual(viewport.height);
      const boxes = await Promise.all((await buttons.all()).map(box));
      boxes.forEach(inside);
      expectApart(boxes);
      for (const b of boxes) {
        expect(b.width).toBeGreaterThanOrEqual(43.9);
        expect(b.height).toBeGreaterThanOrEqual(43.9);
        if (viewport.width === 390) expect(b.width).toBeCloseTo(52, 0);
      }
    });
  }
}

test("on a phone, a press in the site closes the search sheet", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSite(page, "trivia-knockouts", "trivia");
  await faded(page);
  const search = page.getByRole("button", { name: "Search", exact: true });
  await search.click();
  await expect(search).toHaveAttribute("aria-expanded", "true");
  const sheet = page.locator("[data-search-sheet]");
  await expect(sheet).toHaveCSS("opacity", "1");

  const frame = await box(frameEl(page));
  const y = frame.bottom - 40;
  expect((await box(sheet)).bottom).toBeLessThan(y - 100);
  await page.mouse.click(frame.x + frame.width / 2, y);
  await expect(search).toHaveAttribute("aria-expanded", "false");
});

test("has no serious accessibility finding", async ({ page }) => {
  const scope = {
    include: ['[data-window-id="browser"]'],
    exclude: ["iframe"],
  };
  await open(page);
  await faded(page);
  await expectNoSeriousAxe(page, "the start page", scope);

  await openSite(page, "todo-fullstack", "todo");
  await faded(page);
  await expectNoSeriousAxe(page, "a site", scope);
});
