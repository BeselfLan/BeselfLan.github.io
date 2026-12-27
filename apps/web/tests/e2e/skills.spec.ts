import { content } from "@beself/content";
import { listedSkills } from "../unit/helpers/listed";
import { expect, fadedIn, test, type Page } from "./fixtures";
import { expectNoSeriousAxe } from "./axe";

// The Skills window in Chromium: the tabs, the floating emblems, a drag, a
// click and the keyboard (#89), then the detail panel with its wall, the
// "Used in" chips, Escape, the list view and reduced motion (#90).
//
// The icons never stop drifting, so Playwright's "stable" check never passes
// for them: no test calls `locator.click()` on an icon. A click or a drag is
// `page.mouse` at a point measured a moment before, and the measuring is
// retried until the icon is the topmost thing there.

test.use({ viewport: { width: 1440, height: 900 } });

const win = (page: Page) => page.locator('[data-window-id="skills"]');
const icons = (page: Page) => win(page).locator("[data-skill-id]");
const icon = (page: Page, id: string) =>
  win(page).locator(`[data-skill-id="${id}"]`);
const panel = (page: Page) => win(page).locator("[data-skill-panel]");

// The text of a skill, read from the content package as desktop.spec.ts does.
const python = content.skills.find((s) => s.id === "python")!;

// Opens through the deep link, never through the desktop's stub launcher. A
// deep link fast-boots (#14); the app is a lazy chunk, so the window shows a
// skeleton before the icons.
async function openSkills(page: Page, query = "") {
  await page.goto(`/?app=skills${query}`);
  await expect(win(page)).toBeVisible({ timeout: 15_000 });
  await icons(page).first().waitFor();
}

// `exact`: a name is otherwise a case-insensitive substring, and "All" would
// also match other buttons.
const chip = (page: Page, name: string) =>
  win(page)
    .getByRole("group", { name: "Category" })
    .getByRole("button", { name, exact: true });

/**
 * The centre of an icon in client pixels, measured in the page. It throws, and
 * is retried, unless the icon is the topmost thing at that point, so a moment
 * when another icon covers it is skipped.
 */
async function centreOf(page: Page, id: string) {
  let point = { x: 0, y: 0, half: 0 };
  await expect(async () => {
    const hit = await page.evaluate((skillId) => {
      const el = document.querySelector(`[data-skill-id="${skillId}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const top = document.elementFromPoint(x, y)?.closest("[data-skill-id]");
      return { x, y, half: r.width / 2, onTop: top === el };
    }, id);
    expect(hit?.onTop, `${id} is not on top`).toBe(true);
    point = { x: hit!.x, y: hit!.y, half: hit!.half };
  }).toPass({ timeout: 5000 });
  return point;
}

// The skills come from the content, in its order, so a new one breaks nothing
// here (#228). The practices are chips in the footer and have no icon.
const emblems = listedSkills((s) => s.category !== "practice");
const tools = listedSkills((s) => s.category === "tool");
const PRACTICES = listedSkills((s) => s.category === "practice").map(
  (s) => s.name,
);
const [firstSkill, secondSkill] = emblems;

test("a deep link opens Skills on All", async ({ page }) => {
  await openSkills(page);
  await expect(chip(page, "All")).toHaveAttribute("aria-pressed", "true");
  for (const other of ["Languages", "Frameworks", "Libraries", "Tools"]) {
    await expect(chip(page, other)).toHaveAttribute("aria-pressed", "false");
  }
  await expect(icons(page)).toHaveCount(emblems.length);
  await expect(icons(page).first()).toHaveAttribute(
    "data-skill-id",
    firstSkill.id,
  );
  await expect(icons(page).last()).toHaveAttribute(
    "data-skill-id",
    emblems.at(-1)!.id,
  );
  await expect(win(page).locator("[data-selected]")).toHaveCount(0);
  // The practices are toggle chips in the footer, none of them pressed.
  const practices = win(page).getByRole("group", { name: "Practices" });
  for (const name of PRACTICES) {
    await expect(
      practices.getByRole("button", { name, exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
  }
  // Every emblem is drawn (no image to fail).
  await expect(win(page).locator("[data-skill-icon]")).toHaveCount(
    emblems.length,
  );
});

test("tab Tools reduces the icon count", async ({ page }) => {
  await openSkills(page);
  await expect(icons(page)).toHaveCount(emblems.length);
  await chip(page, "Tools").click();
  await expect(chip(page, "Tools")).toHaveAttribute("aria-pressed", "true");
  await expect(icons(page)).toHaveCount(tools.length);
  await expect(icons(page).first()).toHaveAttribute(
    "data-skill-id",
    tools[0].id,
  );
  await chip(page, "All").click();
  await expect(icons(page)).toHaveCount(emblems.length);
});

test("every icon sits inside the stage", async ({ page }) => {
  await openSkills(page);
  const outside = await page.evaluate(() => {
    const stage = document
      .querySelector('[data-window-id="skills"] [data-skills-stage]')!
      .getBoundingClientRect();
    return [
      ...document.querySelectorAll('[data-window-id="skills"] [data-skill-id]'),
    ]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return (
          r.left < stage.left - 1 ||
          r.top < stage.top - 1 ||
          r.right > stage.right + 1 ||
          r.bottom > stage.bottom + 1
        );
      })
      .map((el) => el.getAttribute("data-skill-id"));
  });
  expect(outside).toEqual([]);
});

test("drag an icon 300 px @dev", async ({ page }) => {
  await openSkills(page);
  const stage = await win(page).locator("[data-skills-stage]").boundingBox();
  if (!stage) throw new Error("the stage has no box");
  const start = await centreOf(page, "python");
  // Towards the middle of the stage, so the target stays inside the walls
  // where the world clamps a grabbed icon.
  const dx = start.x < stage.x + stage.width / 2 ? 300 : -300;
  const end = { x: start.x + dx, y: start.y };

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });

  // While held, the icon is under the pointer: within half its width of it.
  await expect(async () => {
    const now = await centreOf(page, "python");
    // A grabbed body keeps its grab offset (the centre, here) and sits on its
    // target. A stage that ignored the screen's scale would leave it 23 px
    // behind after 300 px, which is inside half an icon (#89's review note).
    expect(Math.abs(now.x - end.x)).toBeLessThan(4);
    expect(Math.abs(now.y - end.y)).toBeLessThan(4);
  }).toPass({ timeout: 5000 });

  await page.mouse.up();
  // A drag is not a click.
  await expect(icon(page, "python")).not.toHaveAttribute("data-selected", "");
  await expect(win(page).locator("[data-selected]")).toHaveCount(0);
});

test("click selects", async ({ page }) => {
  await openSkills(page);
  await expect(async () => {
    const p = await centreOf(page, "python");
    await page.mouse.click(p.x, p.y);
    await expect(icon(page, "python")).toHaveAttribute("data-selected", "", {
      timeout: 1000,
    });
  }).toPass({ timeout: 10_000 });
  await expect(win(page).locator("[data-selected]")).toHaveCount(1);

  // Another icon takes the selection.
  await expect(async () => {
    const p = await centreOf(page, "java");
    await page.mouse.click(p.x, p.y);
    await expect(icon(page, "java")).toHaveAttribute("data-selected", "", {
      timeout: 1000,
    });
  }).toPass({ timeout: 10_000 });
  await expect(win(page).locator("[data-selected]")).toHaveCount(1);
  await expect(icon(page, "python")).not.toHaveAttribute("data-selected", "");
});

test("keyboard", async ({ page }) => {
  await openSkills(page);
  const stop = win(page).locator('[data-skill-id][tabindex="0"]');
  await expect(stop).toHaveCount(1);
  await expect(stop).toHaveAttribute("data-skill-id", firstSkill.id);
  await stop.focus();
  await expect(icon(page, firstSkill.id)).toBeFocused();

  await page.keyboard.press("ArrowRight");
  await expect(icon(page, secondSkill.id)).toBeFocused();
  await expect(stop).toHaveAttribute("data-skill-id", secondSkill.id);

  await page.keyboard.press("Enter");
  await expect(icon(page, secondSkill.id)).toHaveAttribute("data-selected", "");
  await expect(win(page).locator("[data-selected]")).toHaveCount(1);

  // The label is the name, and shows with the focus ring.
  await expect(icon(page, secondSkill.id)).toHaveAccessibleName(
    secondSkill.name,
  );

  await page.keyboard.press("End");
  await expect(icons(page).last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(icons(page).first()).toBeFocused();
});

test("an item link selects it", async ({ page }) => {
  await openSkills(page, "&item=python");
  await expect(chip(page, "All")).toHaveAttribute("aria-pressed", "true");
  await expect(icon(page, "python")).toHaveAttribute("data-selected", "");
  await expect(win(page).locator("[data-selected]")).toHaveCount(1);
});

test("an item and a tab link press the tab and select the item", async ({
  page,
}) => {
  await openSkills(page, "&item=git&tab=tool");
  await expect(chip(page, "Tools")).toHaveAttribute("aria-pressed", "true");
  await expect(icons(page)).toHaveCount(tools.length);
  await expect(icon(page, "git")).toHaveAttribute("data-selected", "");
});

/**
 * The icons that reach behind the panel. While the panel is still sliding in,
 * its edge is not where it will be, so this answers that it is sliding.
 */
const iconsBehindPanel = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector('[data-window-id="skills"]')!;
    const panel = root.querySelector("[data-skill-panel]")!;
    if (panel.getAnimations().some((a) => a.playState !== "finished")) {
      return ["the panel is sliding"];
    }
    const left = panel.getBoundingClientRect().left;
    return [...root.querySelectorAll("[data-skill-id]")]
      .filter((el) => el.getBoundingClientRect().right > left + 2)
      .map((el) => el.getAttribute("data-skill-id"));
  });

test("click Python opens the panel, the wall clears it, Escape closes it @dev", async ({
  page,
}) => {
  await openSkills(page);
  await expect(async () => {
    const p = await centreOf(page, "python");
    await page.mouse.click(p.x, p.y);
    await expect(panel(page)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await expect(
    panel(page).getByRole("heading", { level: 3, name: "Python" }),
  ).toBeVisible();
  await expect(
    panel(page).getByRole("heading", { level: 4, name: "How I've used it" }),
  ).toBeVisible();
  await expect(panel(page)).toContainText(python.description);
  await expect(panel(page)).toContainText(python.howIUsedIt!);
  await expect(icon(page, "python")).toHaveAttribute("aria-expanded", "true");

  // The wall pushes every icon out from behind the panel.
  await expect
    .poll(() => iconsBehindPanel(page), { timeout: 5_000 })
    .toEqual([]);

  // Escape is the app's only while DOM focus is inside it. Chromium focuses a
  // button on mousedown and the stage does not prevent that, so the icon that
  // was clicked has the focus. It closes the panel and not the window.
  await expect(icon(page, "python")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(win(page)).toBeVisible();
  await expect(icon(page, "python")).toHaveAttribute("aria-expanded", "false");
});

test("a deep link opens the panel, and Used in opens Projects", async ({
  page,
}) => {
  await openSkills(page, "&item=python");
  await expect(
    panel(page).getByRole("heading", { level: 3, name: "Python" }),
  ).toBeVisible();
  // A chip sits in the panel, which does not drift, so a plain click is fine.
  await panel(page)
    .getByRole("button", { name: "Bash Terminal Recreation in C", exact: true })
    .click();
  await expect(page.locator('[data-window-id="projects"]')).toBeVisible({
    timeout: 15_000,
  });
});

test("list view shows the same skills as cards @dev", async ({ page }) => {
  await openSkills(page);
  const toggle = win(page).getByRole("button", { name: "List view" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(win(page).locator("[data-skills-stage]")).toHaveCount(0);

  const cards = win(page).locator("[data-skill-cards] [data-skill-card]");
  await expect(cards).toHaveCount(emblems.length);
  await chip(page, "Tools").click();
  await expect(cards).toHaveCount(tools.length);
  await expect(cards.first()).toHaveAttribute("data-skill-card", tools[0].id);
  await expect(
    win(page).locator("[data-skill-practices] [data-skill-card]"),
  ).toHaveCount(PRACTICES.length);

  await win(page).locator('[data-skill-card="git"]').click();
  await expect(
    panel(page).getByRole("heading", { level: 3, name: "Git" }),
  ).toBeVisible();
  await expect(win(page).locator('[data-skill-card="git"]')).toHaveAttribute(
    "aria-expanded",
    "true",
  );
});

test("reduced motion opens in list view", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?app=skills");
  await expect(win(page)).toBeVisible({ timeout: 15_000 });
  const toggle = win(page).getByRole("button", { name: "List view" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(win(page).locator("[data-skill-list]")).toBeVisible();
  await expect(win(page).locator("[data-skills-stage]")).toHaveCount(0);
});

// Takes focus off whatever has it, as a click does in Safari, which does not
// focus a button it presses.
const blurActive = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

test("a click that does not focus still lets Escape close the panel", async ({
  page,
}) => {
  await openSkills(page);
  await blurActive(page);
  // Not `locator.click()`: the icon drifts, and a dispatched click does not
  // focus, as in Safari. Focus stays outside the app.
  await icon(page, "python").dispatchEvent("click");
  await expect(panel(page)).toBeVisible();
  await expect(panel(page)).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(win(page)).toBeVisible();
  await expect(icon(page, "python")).toBeFocused();
});

test("a deep link to a skill starts with focus in the panel", async ({
  page,
}) => {
  // The window's own title bar may hold focus first (focus follows the window,
  // #146). It is outside the app, so the panel takes it when the app mounts.
  await openSkills(page, "&item=python");
  await expect(panel(page)).toBeFocused({ timeout: 10_000 });
});

// What a row of controls looks like in the page: whether it scrolls, and for
// each button its size and where it sits in the row and in the window. One
// evaluate per row, so the numbers are of one moment.
const measureRow = (page: Page, name: string) =>
  win(page)
    .getByRole("group", { name })
    .evaluate((row) => {
      const frame = row
        .closest('[data-window-id="skills"]')!
        .getBoundingClientRect();
      const rowBox = row.getBoundingClientRect();
      return {
        overflowX: getComputedStyle(row).overflowX,
        scrollWidth: row.scrollWidth,
        clientWidth: row.clientWidth,
        buttons: [...row.querySelectorAll("button")].map((b) => {
          const r = b.getBoundingClientRect();
          return {
            text: b.textContent ?? "",
            height: r.height,
            above: r.top - rowBox.top,
            below: rowBox.bottom - r.bottom,
            before: r.left - rowBox.left,
            insideWindow:
              r.left >= frame.left - 1 &&
              r.right <= frame.right + 1 &&
              r.top >= frame.top - 1 &&
              r.bottom <= frame.bottom + 1,
          };
        }),
      };
    });
type RowMeasure = Awaited<ReturnType<typeof measureRow>>;

// A row scrolls when it is a scroll container and its content is wider than its
// box. Chromium's `scrollWidth` also counts overflow that is only visible, so
// the computed `overflow-x` has to be checked too.
const scrolls = (m: RowMeasure) =>
  (m.overflowX === "auto" || m.overflowX === "scroll") &&
  m.scrollWidth > m.clientWidth;

// The fullscreen mode (D4): below 900 px the window is the whole screen, at
// scale 1. Five category chips and "List view" need about 480 px, so on a phone
// the tabs scroll sideways and "List view", the accessible fallback, stays in
// the window.
test.describe("a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the toolbar fits a phone", async ({ page }) => {
    await openSkills(page);
    // Past the window's enter fade, so no box is measured mid-enter.
    await expect(win(page).locator(":scope > div")).toHaveCSS("opacity", "1");

    await test.step("List view stays inside the window", async () => {
      const edges = await win(page).evaluate((frame) => {
        const f = frame.getBoundingClientRect();
        const button = [...frame.querySelectorAll("button")].find(
          (b) => b.textContent?.trim() === "List view",
        );
        if (!button) return null;
        const r = button.getBoundingClientRect();
        return {
          left: r.left - f.left,
          top: r.top - f.top,
          right: f.right - r.right,
          bottom: f.bottom - r.bottom,
        };
      });
      expect(edges, "the List view button").not.toBeNull();
      // Each is the room between the button and that edge of the window; a
      // button past an edge has a negative one.
      expect(
        Math.min(...Object.values(edges!)),
        `room at each edge: ${JSON.stringify(edges)}`,
      ).toBeGreaterThanOrEqual(-1);
    });

    const category = await measureRow(page, "Category");
    await test.step("the category group scrolls", () => {
      expect(category.overflowX, "overflow-x").toMatch(/^(auto|scroll)$/);
      expect(category.scrollWidth, "scrollWidth").toBeGreaterThan(
        category.clientWidth,
      );
      expect(category.buttons.map((b) => b.text)).toEqual([
        "All",
        "Languages",
        "Frameworks",
        "Libraries",
        "Tools",
      ]);
    });

    await test.step("the chips have room for their focus ring", () => {
      // A ring sits 4 px outside the chip, and a scroll container clips it.
      for (const b of category.buttons) {
        expect(b.above, `${b.text}: room above`).toBeGreaterThanOrEqual(3.5);
        expect(b.below, `${b.text}: room below`).toBeGreaterThanOrEqual(3.5);
      }
      expect(
        category.buttons[0].before,
        `${category.buttons[0].text}: room before`,
      ).toBeGreaterThanOrEqual(3.5);
    });

    await test.step("the practices row scrolls, one line a chip", async () => {
      const practices = await measureRow(page, "Practices");
      const one = category.buttons.find((b) => b.text === "All")!.height;
      expect(scrolls(practices), JSON.stringify(practices)).toBe(true);
      expect(practices.buttons.map((b) => b.text)).toEqual(PRACTICES);
      for (const b of practices.buttons) {
        // One line is as tall as the "All" chip; a wrapped chip is taller.
        expect(b.height, `${b.text}: height`).toBeLessThanOrEqual(one + 1);
        expect(
          b.insideWindow || scrolls(practices),
          `${b.text}: in the window, or in a row that scrolls`,
        ).toBe(true);
        expect(b.above, `${b.text}: room above`).toBeGreaterThanOrEqual(3.5);
        expect(b.below, `${b.text}: room below`).toBeGreaterThanOrEqual(3.5);
      }
    });

    await test.step("the list view and the tabs still work", async () => {
      await win(page).getByRole("button", { name: "List view" }).click();
      const cards = win(page).locator("[data-skill-cards] [data-skill-card]");
      await expect(cards).toHaveCount(emblems.length);
      // Playwright scrolls Tools into view first: it starts past the group.
      await chip(page, "Tools").click();
      await expect(cards).toHaveCount(tools.length);
      await expect(chip(page, "Tools")).toHaveAttribute("aria-pressed", "true");
    });
  });
});

// Skills under axe (#148), one scan for each state: the list view, the stage,
// and the stage with Python's panel. Each is limited to the Skills window.
// Reduced motion, so the icons' fade and the panel's slide are skipped: axe
// reads a fading element at its current opacity, and the colours are the same
// either way. Under reduced motion Skills opens in list view (6.6), so the stage
// is reached through the toggle, and `openSkills` (which waits for an icon) is
// not used. The window's own fade still plays, so each scan waits it out.
// 1440x900 is scale 1, so the laptop's CSS scale shrinks nothing.
test.describe("axe", () => {
  test.use({ reducedMotion: "reduce" });
  const SKILLS = { include: ['[data-window-id="skills"]'] };
  const toggle = (page: Page) =>
    win(page).getByRole("button", { name: "List view" });
  test("Skills passes axe", async ({ page }) => {
    await test.step("skills list view", async () => {
      await page.goto("/?app=skills");
      await expect(win(page)).toBeVisible({ timeout: 15_000 });
      await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
      await expect(
        win(page).locator("[data-skill-card]").first(),
      ).toBeVisible();
      await fadedIn(win(page));
      await expectNoSeriousAxe(page, "skills list view", SKILLS);
    });

    await test.step("skills stage", async () => {
      await toggle(page).click();
      await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
      await icons(page).first().waitFor();
      await fadedIn(win(page));
      await expectNoSeriousAxe(page, "skills stage", SKILLS);
    });

    await test.step("skills stage with the Python panel", async () => {
      await page.goto("/?app=skills&item=python");
      await expect(win(page)).toBeVisible({ timeout: 15_000 });
      await toggle(page).click();
      await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
      await expect(
        panel(page).getByRole("heading", { level: 3, name: "Python" }),
      ).toBeVisible();
      await icons(page).first().waitFor();
      await fadedIn(win(page));
      await expectNoSeriousAxe(
        page,
        "skills stage with the Python panel",
        SKILLS,
      );
    });
  });
});
