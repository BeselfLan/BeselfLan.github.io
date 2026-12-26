import { content } from "@beself/content";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoSeriousAxe } from "./axe";

// The Terminal in Chromium (#182, for #172): opened by its deep link and by the
// dock, then driven with the mouse alone and with the keyboard alone. The
// expected values come from the content package, as about.spec.ts reads them.
// A deep link fast-boots (D16), so these specs need no boot init script, and the
// ones that start from the desktop set `beselfos:booted` as desktop.spec.ts does.
test.setTimeout(60_000); // The first request compiles the route.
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
  // A missing image logs a failed request, and a hydration mismatch logs too.
  expect(errors).toEqual([]);
});

// What the engine prints, as in commands.ts, written out so a change to the
// words fails here and not silently.
const PROMPT = "beself@beselfos:~$ ";
const BANNER =
  "BeselfOS terminal. Type help to see what you can do, ls to look around, or cat bash-shell to read about the Unix-style shell I wrote in C.";
const HELP_USAGES = [
  "help",
  "ls [folder]",
  "cat <id>",
  "open <id or words>",
  "search <words>",
  "whoami",
  "contact",
  "neofetch",
  "clear",
  "exit",
];

const entryById = (id: string) => {
  const entry = content.entries.find((e) => e.id === id);
  if (!entry) throw new Error(`no entry "${id}" in the content`);
  return entry;
};

const terminalWindow = (page: Page) =>
  page.locator('[data-window-id="terminal"]');
const logOf = (page: Page) =>
  terminalWindow(page).getByRole("log", { name: "Terminal output" });
const inputOf = (page: Page) =>
  terminalWindow(page).getByRole("textbox", { name: "Terminal command" });
const newestOf = (page: Page) =>
  logOf(page).locator("[data-terminal-entry]").last();
const echoOf = (entry: Locator) => entry.locator("[data-terminal-echo]");

/** The window's enter fade is over. axe reads a fading element at its current opacity. */
const faded = (page: Page) =>
  expect(terminalWindow(page).locator(":scope > div")).toHaveCSS(
    "opacity",
    "1",
  );

async function rect(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no bounding box");
  return box;
}

/** Opens the Terminal by its deep link, after the fast boot a deep link gets. */
async function openTerminal(page: Page) {
  await page.goto("/?app=terminal");
  await expect(terminalWindow(page)).toBeVisible({ timeout: 15_000 });
  // The app loads lazily: the window shows first, with a skeleton.
  await expect(inputOf(page)).toBeVisible({ timeout: 15_000 });
}

/** The desktop with nothing open and no welcome toast, as desktop.spec.ts opens it. */
async function openDesktop(page: Page) {
  await page.addInitScript(() => {
    sessionStorage.setItem("beselfos:booted", "1");
    sessionStorage.setItem("beselfos:welcomed", "1");
  });
  await page.goto("/");
  await expect(page.locator("[data-desktop]")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("[data-boot-stage]")).toHaveCount(0, {
    timeout: 5_000,
  });
}

/** Types a line, presses Enter, and waits until it is echoed as the newest entry. */
async function runLine(page: Page, line: string) {
  await inputOf(page).fill(line);
  await inputOf(page).press("Enter");
  await expect(echoOf(newestOf(page))).toHaveText(PROMPT + line);
}

test("opens from ?app=terminal with the banner and three buttons", async ({
  page,
}) => {
  await openTerminal(page);
  await expect(logOf(page)).toHaveText(BANNER);
  const buttons = logOf(page).getByRole("button");
  await expect(buttons).toHaveText(["help", "ls", "cat bash-shell"]);
  for (const button of await buttons.all()) await expect(button).toBeVisible();
  // On a laptop the visitor can type at once.
  await expect(inputOf(page)).toBeFocused();
});

test("is the 4th dock icon, and a click opens it", async ({ page }) => {
  await openDesktop(page);
  const icons = page.locator("[data-dock-app]");
  await expect(icons).toHaveCount(4);
  const icon = icons.nth(3);
  await expect(icon).toHaveAttribute("data-dock-app", "terminal");
  await expect(icon).toHaveAttribute("aria-label", "Terminal");
  await expect
    .poll(() =>
      icon.locator("img").evaluate((el: HTMLImageElement) => el.naturalWidth),
    )
    .toBeGreaterThan(0);

  await expect(terminalWindow(page)).toHaveCount(0);
  await icon.click();
  await expect(terminalWindow(page)).toBeVisible({ timeout: 15_000 });
  await expect(icon).toHaveAttribute("data-running", "");
  await expect(inputOf(page)).toBeFocused({ timeout: 15_000 });
});

test("the desktop menu's Open in Terminal is enabled and opens it", async ({
  page,
}) => {
  await openDesktop(page);
  await expect(terminalWindow(page)).toHaveCount(0);
  // The screen sits inside the bezel at a scale below 1, so a point in screen
  // units from the box's corner is converted with the box's width.
  const box = await rect(page.locator("[data-screen-box]"));
  const s = box.width / 1440;
  await page.mouse.click(box.x + 700 * s, box.y + 300 * s, {
    button: "right",
  });
  const item = page
    .getByRole("menu")
    .getByRole("menuitem", { name: "Open in Terminal" });
  await expect(item).toBeEnabled();
  await item.click();
  await expect(terminalWindow(page)).toBeVisible({ timeout: 15_000 });
  await expect(inputOf(page)).toBeVisible({ timeout: 15_000 });
});

test("help lists the ten commands", async ({ page }) => {
  await openTerminal(page);
  await runLine(page, "help");
  const rows = await newestOf(page)
    .locator("[data-terminal-line]")
    .allTextContents();
  expect(rows).toHaveLength(10);
  // Each row starts with its usage, then the description in a column.
  expect(rows.map((row, i) => row.slice(0, HELP_USAGES[i].length))).toEqual(
    HELP_USAGES,
  );
});

test("ls projects lists every project and the competition, featured or not", async ({
  page,
}) => {
  // The preconditions: the list holds a featured and a non-featured entry.
  expect(entryById("bash-shell").featured).toBe(true);
  expect(entryById("pong").featured).toBe(false);
  const ids = content.entries
    .filter((e) => e.kind === "project" || e.kind === "competition")
    .map((e) => e.id)
    .sort();

  await openTerminal(page);
  await runLine(page, "ls projects");
  const buttons = (await newestOf(page).locator("button").allTextContents())
    .map((text) => text.trim())
    .sort();
  expect(buttons).toEqual(ids);
  expect(buttons).toContain("bash-shell");
  expect(buttons).toContain("pong");
});

test("cat trivia-knockouts prints its summary", async ({ page }) => {
  await openTerminal(page);
  await runLine(page, "cat trivia-knockouts");
  await expect(newestOf(page)).toContainText(
    entryById("trivia-knockouts").summary,
  );
});

test("a click on an id runs cat", async ({ page }) => {
  await openTerminal(page);
  await runLine(page, "ls projects");
  await newestOf(page)
    .getByRole("button", { name: "pong", exact: true })
    .click();
  await expect(echoOf(newestOf(page))).toHaveText(`${PROMPT}cat pong`);
  await expect(newestOf(page)).toContainText(entryById("pong").summary);
});

test("works with the mouse alone", async ({ page }) => {
  await openTerminal(page);
  // No fill and no key press: only clicks, each on the newest output.
  await logOf(page).getByRole("button", { name: "ls", exact: true }).click();
  await expect(echoOf(newestOf(page))).toHaveText(`${PROMPT}ls`);

  await newestOf(page)
    .getByRole("button", { name: "projects/", exact: true })
    .click();
  await expect(echoOf(newestOf(page))).toHaveText(`${PROMPT}ls projects`);

  await newestOf(page)
    .getByRole("button", { name: "bash-shell", exact: true })
    .click();
  await expect(echoOf(newestOf(page))).toHaveText(`${PROMPT}cat bash-shell`);
  await expect(newestOf(page)).toContainText(entryById("bash-shell").summary);
  // Nothing was typed.
  await expect(inputOf(page)).toHaveValue("");
});

test("works with the keyboard alone", async ({ page }) => {
  await openTerminal(page);
  await expect(inputOf(page)).toBeFocused();
  await page.keyboard.type("ls");
  await page.keyboard.press("Enter");
  await expect(echoOf(newestOf(page))).toHaveText(`${PROMPT}ls`);

  // Only the newest output is in the Tab order (T4), so one Shift+Tab from the
  // input lands on its last button, about.txt.
  await page.keyboard.press("Shift+Tab");
  await expect(
    newestOf(page).getByRole("button", { name: "about.txt" }),
  ).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(echoOf(newestOf(page))).toHaveText(`${PROMPT}cat about.txt`);
  // One row holds just the heading.
  await expect(
    newestOf(page)
      .locator("[data-terminal-line]")
      .filter({ hasText: /^Education$/ }),
  ).toHaveCount(1);
  await expect(newestOf(page)).toContainText(content.education[0].school);

  // Tab does not trap: it goes back to the input.
  await page.keyboard.press("Tab");
  await expect(inputOf(page)).toBeFocused();
});

test("open python opens Skills on Python", async ({ page }) => {
  await openTerminal(page);
  await runLine(page, "open python");
  await expect(newestOf(page)).toContainText("Opening Python...");
  const skills = page.locator('[data-window-id="skills"]');
  await expect(skills).toBeVisible({ timeout: 15_000 });
  await expect(skills.locator('[data-skill-id="python"]')).toHaveAttribute(
    "data-selected",
    "",
    { timeout: 15_000 },
  );
});

test("open terminal says so and keeps one window", async ({ page }) => {
  await openTerminal(page);
  await runLine(page, "open terminal");
  await expect(newestOf(page)).toContainText("Opening Terminal...");
  // A singleton (D14): the window is raised, not opened a second time.
  await expect(terminalWindow(page)).toHaveCount(1);
  await expect(terminalWindow(page)).toHaveAttribute("data-focused", "");
});

test("Tab completes tri, and moves focus when there is nothing to complete", async ({
  page,
}) => {
  await openTerminal(page);
  await expect(inputOf(page)).toBeFocused();
  await page.keyboard.type("cat tri");
  await page.keyboard.press("Tab");
  await expect(inputOf(page)).toHaveValue("cat trivia-knockouts ");
  await expect(inputOf(page)).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(echoOf(newestOf(page))).toHaveText(
    `${PROMPT}cat trivia-knockouts`,
  );
  await expect(newestOf(page)).toContainText(
    entryById("trivia-knockouts").summary,
  );
  await expect(inputOf(page)).toHaveValue("");

  // Nothing to complete: Tab is not prevented, so the desktop's focus order
  // takes it, and focus leaves the window. jsdom has no such order.
  await page.keyboard.press("Tab");
  await expect(inputOf(page)).not.toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(
        () => !!document.activeElement?.closest('[data-window-id="terminal"]'),
      ),
    )
    .toBe(false);
});

test("Up recalls the last command", async ({ page }) => {
  await openTerminal(page);
  await runLine(page, "whoami");
  await inputOf(page).press("ArrowUp");
  await expect(inputOf(page)).toHaveValue("whoami");
});

test("exit closes the window", async ({ page }) => {
  await openTerminal(page);
  await inputOf(page).fill("exit");
  // Focus moves to the dock's icon as the window closes. The Enter's keypress
  // must not follow it there and open the Terminal again, or the count would
  // never reach 0.
  await inputOf(page).press("Enter");
  await expect(terminalWindow(page)).toHaveCount(0);
});

test("neofetch puts the logo left of the counts", async ({ page }) => {
  await openTerminal(page);
  await runLine(page, "neofetch");
  const pre = newestOf(page).locator("[data-terminal-neofetch] > pre");
  const info = newestOf(page).locator("[data-terminal-neofetch] > div");
  const p = await rect(pre);
  const i = await rect(info);
  expect(p.x + p.width).toBeLessThanOrEqual(i.x + 1);
});

test.describe("axe", () => {
  test("passes with buttons and links on screen", async ({ page }) => {
    await openTerminal(page);
    await runLine(page, "ls skills");
    await runLine(page, "cat python");
    await runLine(page, "contact");
    // The buttons of the earlier output and the three links of `contact`.
    await expect(newestOf(page).getByRole("link")).toHaveCount(3);
    await expect(newestOf(page).getByRole("link").nth(2)).toHaveAttribute(
      "href",
      "https://www.linkedin.com/in/beselflan/",
    );
    await faded(page);
    await expectNoSeriousAxe(page, "terminal with output", {
      include: ['[data-window-id="terminal"]'],
    });
  });
});

test.describe("a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("opens maximised and unfocused, a tap focuses the 16px input, and neofetch stacks", async ({
    page,
  }) => {
    await openTerminal(page);
    await faded(page);

    // Maximised (D4): the whole work area, below the 32 unit top bar and above
    // the 64 unit dock. The scale is 1 on a phone.
    const screen = await rect(page.locator("[data-screen-box]"));
    const win = await rect(terminalWindow(page));
    expect(Math.abs(win.x - screen.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(win.width - 390)).toBeLessThanOrEqual(1);
    expect(Math.abs(win.y - (screen.y + 32))).toBeLessThanOrEqual(1);
    expect(Math.abs(win.height - (844 - 32 - 64))).toBeLessThanOrEqual(1);

    // T3: nothing takes focus on open, because that would raise the keyboard.
    await expect(inputOf(page)).not.toBeFocused();
    // 16px, so iOS does not zoom the page when the input is focused.
    await expect(inputOf(page)).toHaveCSS("font-size", "16px");
    // A tap on the input itself focuses it.
    await inputOf(page).click();
    await expect(inputOf(page)).toBeFocused();

    // The logo stacks above the info in a narrow panel.
    await runLine(page, "neofetch");
    const pre = await rect(
      newestOf(page).locator("[data-terminal-neofetch] > pre"),
    );
    const info = await rect(
      newestOf(page).locator("[data-terminal-neofetch] > div"),
    );
    expect(pre.y + pre.height).toBeLessThanOrEqual(info.y + 1);
  });
});
