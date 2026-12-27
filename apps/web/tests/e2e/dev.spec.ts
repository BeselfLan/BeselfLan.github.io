import { fakeGpt2 } from "./fakeGpt2";
import { endBoot, expect, fadedIn, test } from "./fixtures";

// The project `dev`, on `next dev` (ADR-0031): only React's development build
// reports a missing `key`, an attribute that differs in hydration, or an effect
// that does not survive Strict Mode's second run. The error guard is what fails
// these tests, so they only have to open everything once. smoke.spec.ts runs in
// this project too.

test("the full boot @dev", async ({ page }) => {
  await page.goto("/?boot=full");
  await endBoot(page);
  await expect(page.locator("[data-desktop]")).toBeVisible();
});

// The launcher lists the registry, so a new app is opened here with no edit.
test("every app in the launcher @dev", async ({ page }) => {
  // GPT-2 Chat asks its service as it opens.
  await fakeGpt2(page);
  await page.goto("/e2e-apps/");
  const launchers = page
    .getByRole("navigation", { name: "Harness launcher" })
    .getByRole("button");
  await expect(launchers.first()).toBeVisible({ timeout: 30_000 });
  const count = await launchers.count();
  expect(count).toBeGreaterThanOrEqual(6);

  const win = page.locator("[data-window-id]");
  for (let i = 0; i < count; i++) {
    await launchers.nth(i).click();
    await expect(win).toHaveCount(1);
    // The app loads lazily: the window shows first, with a skeleton.
    await expect(win.locator("[data-app-skeleton]")).toHaveCount(0, {
      timeout: 30_000,
    });
    await win
      .locator("[data-titlebar]")
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await expect(win).toHaveCount(0);
  }
});

test("what the launcher does not reach @dev", async ({ page }) => {
  const win = (id: string) => page.locator(`[data-window-id="${id}"]`);

  await page.goto("/?app=projects&item=3d-engine");
  const play = win("projects").getByRole("button", { name: "Play demo" });
  await expect(play).toHaveAttribute("data-media", "ready", {
    timeout: 30_000,
  });
  await play.click();
  await expect(
    win("video-player:3d-engine").locator('[data-video-state="ready"]'),
  ).toBeVisible({ timeout: 30_000 });

  await page.goto("/?app=skills&item=python");
  await expect(win("skills").locator("[data-skill-panel]")).toBeVisible({
    timeout: 30_000,
  });

  await fakeGpt2(page);
  await page.goto("/?app=gpt2-chat");
  await expect(win("gpt2-chat").getByRole("textbox")).toBeVisible({
    timeout: 30_000,
  });
  await fadedIn(win("gpt2-chat"));
});
