import { SUGGESTIONS, type Recordings } from "@beself/content/gpt2";
import file from "../../src/apps/gpt2-chat/recordings.json";
import { expectNoSeriousAxe } from "./axe";
import { fakeGpt2 } from "./fakeGpt2";
import {
  expect,
  fadedIn,
  openDesktop,
  test,
  type Locator,
  type Page,
} from "./fixtures";

// GPT-2 Chat in Chromium (#242), opened by its deep link. The service is a
// stand-in (fakeGpt2.ts). The race in "How I made it fast" is real, so nothing
// here checks which loop won: this server is shared.
test.use({ viewport: { width: 1440, height: 900 } });

const recordings = file as Recordings;

const HONEST =
  "GPT-2 is a small model from 2019 that guesses the next word. It makes things up, and it doesn't speak for me.";
const CARD_LIVE = /^This is GPT-2 on this site's server\./;
const DRAGON = "Tell me a story about a dragon.";
const CUT = "The connection dropped, so this reply stops here.";
const OFFLINE =
  "GPT-2 isn't running right now. These are replies it wrote earlier.";
// Long enough to fill a phone's log several times over.
const LONG = "A stand-in reply that keeps going, to fill the log. ".repeat(12);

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

const appWindow = (page: Page) => page.locator('[data-window-id="gpt2-chat"]');
const box = (page: Page) => appWindow(page).getByRole("textbox");
const sendButton = (page: Page) =>
  appWindow(page).getByRole("button", { name: /^(Send|Stop)$/ });
const statusLine = (page: Page) => appWindow(page).locator("[data-status] p");
const lastReply = (page: Page) =>
  appWindow(page).locator('[data-row="gpt2"]').last();
const suggestion = (page: Page, name = DRAGON) =>
  appWindow(page).getByRole("button", { name, exact: true });
const scroller = (page: Page) => appWindow(page).locator("[data-scroller]");
const scrollTop = (page: Page) => scroller(page).evaluate((el) => el.scrollTop);
const fromBottom = (page: Page) =>
  scroller(page).evaluate(
    (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
  );
const scope = { include: ['[data-window-id="gpt2-chat"]'] };

const speedButton = (page: Page) =>
  appWindow(page).getByRole("button", { name: "How I made it fast" });
const raceButton = (page: Page) =>
  appWindow(page).getByRole("button", {
    name: /^(Race them|Racing\.\.\.|Race again)$/,
  });
// The race's result. The window's own status is for screen readers only.
const raceStatus = (page: Page) =>
  appWindow(page).locator('[data-row="beself"] [role="status"]');
const barOf = (page: Page, side: "original" | "swapped") =>
  appWindow(page).locator(`[data-bar="${side}"]`);
const workers = (page: Page) => expect.poll(() => page.workers().length);

async function open(page: Page) {
  await page.goto("/?app=gpt2-chat");
  // The app loads lazily: the window shows first, with a skeleton.
  await expect(box(page)).toBeVisible({ timeout: 30_000 });
  await fadedIn(appWindow(page));
}

async function ask(page: Page, message: string) {
  await box(page).fill(message);
  await box(page).press("Enter");
}

/** Sends one message, has it answered, and opens "How I made it fast". */
async function openSpeedCard(page: Page) {
  const gpt2 = await fakeGpt2(page);
  await open(page);
  await ask(page, "Hello");
  await gpt2.text(0, "Hi.");
  await gpt2.done(0);
  await speedButton(page).click();
  await expect(raceButton(page)).toBeVisible();
}

/** Nothing in the window reaches past its right edge or scrolls sideways. */
async function expectNotTooWide(page: Page) {
  const tooWide = await appWindow(page).evaluate((win) =>
    [...win.querySelectorAll<HTMLElement>("*")]
      .filter(
        (el) =>
          !el.closest(".sr-only") &&
          // A field scrolls its own text.
          el.tagName !== "INPUT" &&
          (el.getBoundingClientRect().right >
            win.getBoundingClientRect().right + 0.5 ||
            (el.clientWidth > 0 && el.scrollWidth > el.clientWidth)),
      )
      .map((el) => el.outerHTML.slice(0, 80)),
  );
  expect(tooWide).toEqual([]);
}

async function expectInView(...items: Locator[]) {
  for (const item of items) await expect(item).toBeInViewport({ ratio: 0.99 });
}

async function expectResult(page: Page) {
  const lines = raceStatus(page).locator("p");
  await expect(lines).toHaveCount(3, { timeout: 20_000 });
  await expect(lines.nth(0)).toHaveText(RESULT);
  await expect(lines.nth(1)).toHaveText(ANSWER);
  await expect(lines.nth(2)).toHaveText(D5);
  // In sight with no scroll of the visitor's, and above the box.
  await expectInView(...(await lines.all()));
  const last = (await lines.nth(2).boundingBox())!;
  const field = (await box(page).boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(field.y);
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

for (const [width, height] of [
  [1440, 900],
  [390, 844],
  [320, 568],
]) {
  const phone = width < 900;

  test.describe(`at ${width}x${height}`, () => {
    test.use({
      viewport: { width, height },
      hasTouch: phone,
      isMobile: phone,
    });

    test("keeps the box in sight while GPT-2 wakes", async ({ page }) => {
      await fakeGpt2(page, { wake: "wait" });
      await open(page);
      await expect(statusLine(page)).toContainText("Waking GPT-2 up.");
      await expectInView(statusLine(page), box(page), sendButton(page));
      expect(await scrollTop(page)).toBe(0);
    });

    test("opens on the honest line and the card, and takes focus on a laptop only", async ({
      page,
    }) => {
      await fakeGpt2(page);
      await open(page);
      const win = appWindow(page);
      await expectInView(
        win.getByText(HONEST),
        win.getByText(CARD_LIVE),
        suggestion(page),
      );
      expect(await scrollTop(page)).toBe(0);
      if (phone) await expect(box(page)).not.toBeFocused();
      else await expect(box(page)).toBeFocused();
      // 16 px, or a phone zooms in on it.
      await expect(box(page)).toHaveCSS("font-size", "16px");
      await expectNotTooWide(page);
      await expectNoSeriousAxe(page, "the first view", scope);
    });

    test("a reply grows, and ends with what was measured", async ({ page }) => {
      const gpt2 = await fakeGpt2(page);
      await open(page);
      await suggestion(page).click();
      expect(await gpt2.messages(0)).toEqual([
        { from: "visitor", text: DRAGON },
      ]);
      await gpt2.send(0, "state", { state: "writing" });
      await expect(statusLine(page)).toHaveText("GPT-2 is writing...");
      await gpt2.text(0, "Once upon");
      await expect(lastReply(page)).toContainText("Once upon");
      await gpt2.text(0, " a time.");
      await expect(lastReply(page)).toContainText("Once upon a time.");
      await gpt2.done(0);
      await expect(lastReply(page)).toContainText(
        "21 tokens · 27 a second · 1 thread",
      );
      await expect(statusLine(page)).toHaveCount(0);
      await expectInView(sendButton(page), box(page), speedButton(page));
      await expectNotTooWide(page);
      await expectNoSeriousAxe(page, "after a reply", scope);
    });

    test("Stop, by button and by Escape, ends the request", async ({
      page,
    }) => {
      const gpt2 = await fakeGpt2(page);
      await open(page);
      await ask(page, "one");
      await gpt2.text(0, "Some words");
      await expect(sendButton(page)).toHaveText("Stop");
      await sendButton(page).click();
      await gpt2.expectAborted(0);
      await expect(lastReply(page)).toContainText("GPT-2 · live · stopped");

      await ask(page, "two");
      await gpt2.text(1, "More words");
      await page.keyboard.press("Escape");
      await gpt2.expectAborted(1);
      await expect(lastReply(page)).toContainText("GPT-2 · live · stopped");
      await expect(appWindow(page)).toBeVisible();
    });

    test("closing the window ends the request", async ({ page }) => {
      const gpt2 = await fakeGpt2(page);
      await open(page);
      await ask(page, "one");
      await gpt2.text(0, "Some words");
      await appWindow(page).getByRole("button", { name: "Close" }).click();
      await gpt2.expectAborted(0);
      await expect(appWindow(page)).toHaveCount(0);
    });

    test("minimising does not, and the reply is there afterwards", async ({
      page,
    }) => {
      const gpt2 = await fakeGpt2(page);
      await open(page);
      await ask(page, "one");
      await gpt2.text(0, "Some words");
      await appWindow(page).getByRole("button", { name: "Minimise" }).click();
      await expect(appWindow(page)).toBeHidden();
      await gpt2.text(0, ", and the rest.");
      await gpt2.done(0);
      await gpt2.expectAborted(0, false);
      await page.locator('[data-dock-app="gpt2-chat"]').click();
      await expect(lastReply(page)).toContainText("Some words, and the rest.");
      await expectInView(lastReply(page));
    });

    test("a cut reply stays, and can be tried again", async ({ page }) => {
      const gpt2 = await fakeGpt2(page);
      await open(page);
      // A long exchange first, so that the log can be left far behind.
      await ask(page, "zero");
      await gpt2.text(0, LONG);
      await gpt2.done(0);
      await ask(page, "one");
      await gpt2.text(1, "Some words");
      await gpt2.drop(1);
      await expect(statusLine(page)).toHaveText(CUT);
      await expect(lastReply(page)).toContainText("GPT-2 · live · cut off");
      await expectNotTooWide(page);
      // Tried again from the top of the log, the new reply is brought in sight.
      await scroller(page).evaluate((el) => (el.scrollTop = 0));
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await appWindow(page).getByRole("button", { name: "Try again" }).click();
      expect(await gpt2.messages(2)).toEqual([
        { from: "visitor", text: "zero" },
        { from: "gpt2", text: LONG },
        { from: "visitor", text: "one" },
      ]);
      await gpt2.text(2, "Whole words.");
      await gpt2.done(2);
      await expect(appWindow(page).locator('[data-row="gpt2"]')).toHaveCount(2);
      await expect(lastReply(page)).toContainText("Whole words.");
      await expectInView(lastReply(page).locator("[data-row-text]"));
    });

    test("a refused message is back in the box", async ({ page, errors }) => {
      const gpt2 = await fakeGpt2(page);
      await open(page);
      await ask(page, "one");
      await gpt2.refuse(0, 503, "busy");
      await expect(statusLine(page)).toHaveText(
        "GPT-2 is busy. Try again in a minute.",
      );
      await expect(box(page)).toHaveValue("one");
      await expectNotTooWide(page);
      expect(errors).toEqual([]);
    });

    test("with no backend, plays the three recordings", async ({ page }) => {
      await fakeGpt2(page, { wake: "none" });
      await open(page);
      await expect(statusLine(page)).toHaveText(OFFLINE);
      await expect(box(page)).toHaveAttribute("readonly", "");
      await expect(box(page)).toHaveAttribute("aria-disabled", "true");
      await expect(box(page)).toHaveAttribute(
        "placeholder",
        "GPT-2 is offline",
      );
      await expectNotTooWide(page);
      await expectNoSeriousAxe(page, "with no backend", scope);

      for (const { question, text } of recordings.replies) {
        await suggestion(page, question).click();
        const row = appWindow(page).locator('[data-row="recorded"]').last();
        await expect(row).toContainText("GPT-2 · recorded");
        await expect(row.locator("[data-row-text]")).toHaveText(text);
      }
      await expectNoSeriousAxe(page, "after the recordings", scope);
    });

    test("scrolled up while a reply grows, the log stays put", async ({
      page,
    }) => {
      const gpt2 = await fakeGpt2(page);
      await open(page);
      await ask(page, "one");
      await gpt2.text(0, LONG);
      await gpt2.done(0);
      await ask(page, "two");
      await gpt2.text(1, LONG);
      // It follows the bottom until the visitor leaves it.
      await expect.poll(() => fromBottom(page)).toBeLessThan(2);
      await scroller(page).evaluate((el) => (el.scrollTop = 0));
      // One frame, so that the scroll is heard before the next piece.
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await gpt2.text(1, LONG);
      // Both pieces are there.
      await expect(lastReply(page)).toContainText((LONG + LONG).trim());
      expect(await scrollTop(page)).toBe(0);
    });

    test("the three suggestions in turn each bring the log to its reply", async ({
      page,
    }) => {
      const gpt2 = await fakeGpt2(page);
      await open(page);
      for (const [i, question] of SUGGESTIONS.entries()) {
        // The press is made from the top of the log, where they are. One
        // frame, so that the scroll is heard before the press.
        await scroller(page).evaluate((el) => (el.scrollTop = 0));
        await page.evaluate(() => new Promise(requestAnimationFrame));
        await suggestion(page, question).click();
        // About as long as the longest reply.
        await gpt2.text(i, LONG.slice(0, 240));
        await gpt2.done(i);
        await expectInView(lastReply(page).locator("[data-row-text]"));
        // On the smallest phone the question's top is above the fold.
        await expect(
          appWindow(page).locator("[data-row-text]").nth(-2),
        ).toBeInViewport();
      }
    });

    test("typing with the card open leaves the log where it is", async ({
      page,
    }) => {
      await openSpeedCard(page);
      const before = await scrollTop(page);
      await box(page).click();
      await page.keyboard.type("Hello again");
      expect(await scrollTop(page)).toBe(before);
      // Enter on an empty box sends nothing, so it moves nothing either.
      await box(page).fill("");
      await box(page).press("Enter");
      await page.keyboard.type("Hello");
      expect(await scrollTop(page)).toBe(before);
    });

    test("How I made it fast shows its top, and races", async ({ page }) => {
      await openSpeedCard(page);
      const win = appWindow(page);
      // Its top, not the log's bottom.
      await expectInView(
        win.getByText("From Beself").last(),
        win.getByRole("heading", { name: HEADING }),
        win.getByText(INTRO),
        raceButton(page),
      );
      // Nothing runs before a press.
      expect(page.workers()).toHaveLength(0);
      // The smallest phone has no room for the bars until the race is run.
      if (width > 320) {
        await expectInView(
          barOf(page, "original").getByText("Original loops"),
          barOf(page, "swapped").getByText("Swapped loops"),
        );
      }
      await expect(win.locator('[data-row="beself"]').last()).toBeFocused();
      await expect(speedButton(page)).toHaveCount(0);
      await expectNotTooWide(page);
      await raceButton(page).click();
      // The box stays at the bottom, so the bars must be above it.
      await expect
        .poll(async () => {
          const bar = await barOf(page, "swapped").boundingBox();
          const field = await box(page).boundingBox();
          return bar!.y + bar!.height <= field!.y;
        })
        .toBe(true);
      await expectResult(page);
      await win.getByText("Show the two loops").click();
      await expectNotTooWide(page);
      const [first, second] = await win.locator("figure").all();
      const above = (await first.boundingBox())!;
      const below = (await second.boundingBox())!;
      if (phone) {
        expect(below.y).toBeGreaterThanOrEqual(above.y + above.height);
      }
    });

    test("a race moves nothing under the result", async ({ page }) => {
      await openSpeedCard(page);
      // From the card's own top, so that scrolling does not count.
      const top = () =>
        appWindow(page)
          .locator("[data-cache]")
          .evaluate((el) => (el as HTMLElement).offsetTop);
      await expect(raceStatus(page)).toHaveText(HINT);
      const before = await top();

      await raceButton(page).click();
      await expect(
        barOf(page, "swapped").locator("[data-bar-count]"),
      ).not.toHaveText("0 rows");
      await expect(raceStatus(page)).toHaveText(HINT);
      await expect(raceButton(page)).toHaveText("Racing...");
      expect(await top()).toBe(before);

      await expectResult(page);
      expect(await top()).toBe(before);
    });

    // axe skips what is scrolled out of sight, so the bottom is scanned too.
    test("with the card open, has no serious axe finding", async ({ page }) => {
      await openSpeedCard(page);
      await expectNoSeriousAxe(page, "the card's top", scope);
      await appWindow(page).getByText("Show the two loops").click();
      const link = appWindow(page).getByRole("link", {
        name: /optimization report/,
      });
      await link.scrollIntoViewIfNeeded();
      await expectInView(link);
      await expectNoSeriousAxe(page, "the card's bottom", scope);
    });
  });
}

// A phone with its keyboard open, and the smallest phone.
for (const [width, height] of [
  [390, 450],
  [320, 568],
]) {
  test.describe(`with little room at ${width}x${height}`, () => {
    test.use({
      viewport: { width, height },
      hasTouch: true,
      isMobile: true,
    });

    test("keeps the box, the status and the conversation in sight", async ({
      page,
    }) => {
      const gpt2 = await fakeGpt2(page);
      await open(page);
      await ask(page, "Who are you?");
      await gpt2.text(0, LONG);
      await gpt2.done(0);
      // The tallest status lines: a sentence and a button.
      await ask(page, "one");
      await gpt2.refuse(1, 400, "owner");
      const enough = async () => {
        await expectInView(
          box(page),
          sendButton(page),
          statusLine(page),
          appWindow(page).locator("[data-status] button"),
        );
        // Room for a line of the conversation.
        const room = await scroller(page).evaluate((el) => el.clientHeight);
        expect(room).toBeGreaterThanOrEqual(20);
      };
      await enough();
      await ask(page, "two");
      await gpt2.text(2, "Some words");
      await gpt2.drop(2);
      await enough();
      await expectInView(lastReply(page).locator("[data-row-text]"));
      await expectNotTooWide(page);
    });

    test("with no backend, each recording is in sight", async ({ page }) => {
      await fakeGpt2(page, { wake: "none" });
      await open(page);
      for (const { question } of recordings.replies) {
        await suggestion(page, question).click();
        const row = appWindow(page).locator('[data-row="recorded"]').last();
        await expect(row.locator("[data-row-text]")).toBeInViewport();
      }
    });
  });
}

test("a race in a window half below the screen scrolls the log alone", async ({
  page,
}) => {
  await openSpeedCard(page);
  const bar = appWindow(page).locator("[data-titlebar]");
  const title = (await bar.boundingBox())!;
  const x = title.x + 100;
  await page.mouse.move(x, title.y + title.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, 700, { steps: 10 });
  await page.mouse.up();
  expect((await bar.boundingBox())!.y).toBeGreaterThan(600);
  // Not Playwright's click, which would scroll the button into view itself.
  await raceButton(page).evaluate((el: HTMLElement) => el.click());
  await expect(raceButton(page)).toHaveText("Racing...");
  const moved = await scroller(page).evaluate((el) => {
    const found: string[] = [];
    for (let up = el.parentElement; up; up = up.parentElement) {
      if (up.scrollTop !== 0) found.push(up.outerHTML.slice(0, 80));
    }
    return found;
  });
  expect(moved).toEqual([]);
});

test("a double click on Send keeps the reply it asked for", async ({
  page,
}) => {
  const gpt2 = await fakeGpt2(page);
  await open(page);
  await box(page).fill("one");
  await sendButton(page).dblclick();
  await gpt2.text(0, "Some words");
  await gpt2.expectAborted(0, false);
  await expect(sendButton(page)).toHaveText("Stop");
});

test("with no backend, the keyboard keeps its place", async ({ page }) => {
  const gpt2 = await fakeGpt2(page, { wake: "wait" });
  await open(page);
  await expect(box(page)).toBeFocused();
  await gpt2.wake(false);
  await expect(statusLine(page)).toHaveText(OFFLINE);
  // Tab goes on from the box. A box that had lost the focus would send it to
  // the top bar.
  await page.keyboard.press("Tab");
  await expect(sendButton(page)).toBeFocused();
});

test("a suggestion that finds no service keeps the keyboard", async ({
  page,
}) => {
  const gpt2 = await fakeGpt2(page);
  await open(page);
  await ask(page, "one");
  await gpt2.text(0, "Some words.");
  await gpt2.done(0);
  await suggestion(page).focus();
  await page.keyboard.press("Enter");
  await gpt2.refuse(1, 503, "unavailable");
  await expect(statusLine(page)).toHaveText(OFFLINE);
  await expect(suggestion(page)).toBeFocused();
});

test("is in the App Grid, and in the dock only while open", async ({
  page,
}) => {
  await fakeGpt2(page);
  await openDesktop(page);
  const dock = page.locator('[data-dock-app="gpt2-chat"]');
  await expect(dock).toHaveCount(0);
  await page.getByRole("button", { name: "Show Applications" }).click();
  await page.locator('[data-app-grid-tile="gpt2-chat"]').click();
  await expect(appWindow(page)).toBeVisible();
  await expect(dock).toHaveCount(1);
  await appWindow(page).getByRole("button", { name: "Close" }).click();
  await expect(dock).toHaveCount(0);
});

// Strict Mode runs the effects twice: the first wake is aborted, which must not
// read as no backend.
test("wakes and answers under React's development build @dev", async ({
  page,
}) => {
  const gpt2 = await fakeGpt2(page, { wake: "wait" });
  await open(page);
  await expect(statusLine(page)).toHaveText(
    "Waking GPT-2 up. About 5 seconds the first time.",
  );
  await gpt2.wake(true);
  await expect(statusLine(page)).toHaveCount(0);
  await ask(page, "one");
  await gpt2.text(0, "Some words.");
  await gpt2.done(0);
  await speedButton(page).click();
  await expect(raceButton(page)).toBeVisible();
});

test("by keyboard alone, from the project's button to a second question", async ({
  page,
}) => {
  const gpt2 = await fakeGpt2(page);
  await page.goto("/?app=projects&item=gpt2-cpp");
  const chat = page
    .locator('[data-window-id="projects"]')
    .getByRole("button", { name: "Chat with GPT-2", exact: true });
  await expect(chat).toBeVisible({ timeout: 30_000 });
  await fadedIn(page.locator('[data-window-id="projects"]'));
  await chat.focus();
  await page.keyboard.press("Enter");
  await expect(box(page)).toBeFocused({ timeout: 15_000 });
  await page.keyboard.type("First question");
  await page.keyboard.press("Enter");
  await gpt2.text(0, "An answer.");
  await gpt2.done(0);
  await expect(box(page)).toBeFocused();
  await page.keyboard.type("Second question");
  await page.keyboard.press("Tab");
  await expect(sendButton(page)).toBeFocused();
  // Past the half second in which a press meant for Stop is ignored.
  await page.waitForTimeout(600);
  await page.keyboard.press("Enter");
  expect(await gpt2.messages(1)).toEqual([
    { from: "visitor", text: "First question" },
    { from: "gpt2", text: "An answer." },
    { from: "visitor", text: "Second question" },
  ]);
  // The same button, now Stop, still has the keyboard.
  await expect(sendButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await gpt2.expectAborted(1);
});

test("races in a worker, and the page stays responsive @dev", async ({
  page,
}) => {
  await openSpeedCard(page);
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
    const bar = await barOf(page, side)
      .locator("[data-bar-fill]")
      .boundingBox();
    return { rows: Number(count.replace(/\D/g, "")), width: bar!.width };
  };
  await expect
    .poll(async () => {
      const [a, b] = [await measure("original"), await measure("swapped")];
      return Math.abs(b.width / a.width / (b.rows / a.rows) - 1);
    })
    .toBeLessThan(0.02);

  await workers(page).toBe(0);
  await expect(raceButton(page)).toHaveText("Race again");
  await expectNoSeriousAxe(page, "after a race", scope);
});

test("closing the window stops the worker", async ({ page }) => {
  await openSpeedCard(page);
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

test("minimising stops the worker, and the race can run again", async ({
  page,
}) => {
  await openSpeedCard(page);
  await raceButton(page).click();
  await workers(page).toBe(1);
  await appWindow(page).getByRole("button", { name: "Minimise" }).click();
  await workers(page).toBe(0);
  await page.locator('[data-dock-app="gpt2-chat"]').click();
  await expect(raceButton(page)).toHaveText("Race them");
  await raceButton(page).click();
  await workers(page).toBe(1);
  await expectResult(page);
});

test("hiding the page throws the run away", async ({ page }) => {
  await openSpeedCard(page);
  await raceButton(page).click();
  await workers(page).toBe(1);
  await setVisibility(page, "hidden");
  await expect(raceStatus(page)).toHaveText(HIDDEN);
  await workers(page).toBe(0);
  await setVisibility(page, "visible");
  await raceButton(page).click();
  await workers(page).toBe(1);
  await expectResult(page);
});

test.describe("with reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("has no blinking caret", async ({ page }) => {
    const gpt2 = await fakeGpt2(page);
    await open(page);
    await ask(page, "one");
    await gpt2.text(0, "Some words");
    await expect(appWindow(page).locator("[data-caret]")).toHaveCSS(
      "animation-name",
      "none",
    );
  });

  test("the race runs from the keyboard alone, with no transition", async ({
    page,
  }) => {
    await openSpeedCard(page);
    // The card has the focus, so the next Tab is its button.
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
