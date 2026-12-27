// The browser half of deploy/smoke-web.sh: a real Chromium opens the site in
// topology (b), or finds the API or GPT-2's service gone. With both up it plays
// a demo through the API, opens every site of the Browser app, gets a reply in
// GPT-2 Chat and runs the race there, and the policy must block nothing but a link that leaves a site. Every https
// request of the site check is answered here, so no real site is contacted and
// this file names none. Node 24 runs this file as it is, so it uses only syntax
// that is erasable (no enum, namespace or parameter property). Playwright's own
// waits do the waiting, but for one that showSites explains.
// Usage: node deploy/smoke-browser.mts <online|offline|no-gpt2> <siteOrigin>
//        <apiOrigin>
// Exits 2 on a bad call and 1, with SMOKE BROWSER FAIL: <what>, on a failed check.
import { chromium, type Browser, type Page } from "@playwright/test";

const [mode, siteOrigin, apiOrigin] = process.argv.slice(2);
if (
  (mode !== "online" && mode !== "offline" && mode !== "no-gpt2") ||
  !siteOrigin ||
  !apiOrigin
) {
  console.error(
    "usage: node deploy/smoke-browser.mts <online|offline|no-gpt2> <siteOrigin> <apiOrigin>",
  );
  process.exit(2);
}

interface Violation {
  directive: string;
  blockedURI: string;
}

function fail(what: string): never {
  throw new Error(what);
}

async function openPage(browser: Browser): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(15_000);
  // Every Content-Security-Policy violation, kept for the checks below.
  await page.addInitScript(() => {
    const found: Violation[] = [];
    Object.assign(window, { __violations: found });
    document.addEventListener("securitypolicyviolation", (event) => {
      found.push({
        directive: event.effectiveDirective,
        blockedURI: event.blockedURI,
      });
    });
  });
  return page;
}

// What the policy blocked. Nothing is expected, `eval` included: a blocked one
// would mean that Zod, or something like it, ships again (ADR-0033).
async function blocked(page: Page): Promise<Violation[]> {
  return (await page.evaluate(
    () => (window as unknown as { __violations: Violation[] }).__violations,
  )) as Violation[];
}

async function nothingBlocked(page: Page, where: string): Promise<void> {
  const found = await blocked(page);
  if (found.length > 0) {
    fail(`${where}: the policy blocked ${JSON.stringify(found)}`);
  }
}

// A wait that runs out is told by name, with what the policy blocked, on one
// line: the script prints only the first.
async function waitOr(
  wait: Promise<void>,
  page: Page,
  what: string,
): Promise<void> {
  try {
    await wait;
  } catch {
    fail(`${what}; the policy blocked ${JSON.stringify(await blocked(page))}`);
  }
}

// A link to here must be refused: no site lives under .invalid.
const ELSEWHERE = "https://elsewhere.invalid";

async function showSites(browser: Browser): Promise<void> {
  const page = await openPage(browser);
  await page.route(
    (url) => url.protocol === "https:",
    (route) => {
      const host = new URL(route.request().url()).host;
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><title>Stub</title><h1>Stub of ${host}</h1><a href="${ELSEWHERE}/">Leave</a>`,
      });
    },
  );
  await page.goto(`${siteOrigin}/?app=browser`);
  const win = page.locator('[data-window-id="browser"]');
  const cards = win.locator("[data-browser-card] button");
  await cards.first().waitFor();
  const count = await cards.count();
  const frame = win.frameLocator("iframe");
  for (let i = 0; i < count; i += 1) {
    await cards.nth(i).click();
    const host = (await win.locator("[data-browser-host]").innerText()).trim();
    await waitOr(
      frame.getByRole("heading", { name: `Stub of ${host}` }).waitFor(),
      page,
      `the site ${host} does not show`,
    );
    if ((await win.getByText("This site cannot be shown here").count()) > 0) {
      fail(`the window says that ${host} cannot be shown`);
    }
    if (i < count - 1) {
      await win.getByRole("button", { name: "Home", exact: true }).click();
    }
  }
  await nothingBlocked(page, "the Browser app");

  // The last site is still open: a link in it to any other origin. The window
  // counts a site as loaded half a second after its first load (SiteFrame.tsx),
  // and takes an earlier block for the site's own. Nothing on the page shows
  // that moment, so this is the one fixed wait: the loading line goes, then
  // twice that time passes.
  await win.locator('[role="status"]:empty').waitFor({ state: "attached" });
  await page.waitForTimeout(1_000);
  await frame.getByRole("link", { name: "Leave" }).click();
  await waitOr(
    win.getByText("That link leaves").waitFor(),
    page,
    `a link to ${ELSEWHERE} is not refused`,
  );
  const reports = await blocked(page);
  if (
    reports.length === 0 ||
    !reports.every(
      (v) => v.directive === "frame-src" && v.blockedURI.startsWith(ELSEWHERE),
    )
  ) {
    fail(
      `after a link to ${ELSEWHERE} the reports are ${JSON.stringify(reports)}`,
    );
  }
  await page.close();
}

async function openChat(browser: Browser) {
  const page = await openPage(browser);
  await page.goto(`${siteOrigin}/?app=gpt2-chat`);
  return { page, win: page.locator('[data-window-id="gpt2-chat"]') };
}

async function chatAndRace(browser: Browser): Promise<void> {
  const { page, win } = await openChat(browser);
  const box = win.getByRole("textbox");
  await box.fill("Hi, how are you today?");
  await box.press("Enter");
  // The figures come when a reply is whole. The rehearsal's model always writes
  // to the limit of 60 tokens.
  await waitOr(
    win.getByText("60 tokens").waitFor(),
    page,
    "GPT-2 Chat got no whole reply",
  );
  await win.getByRole("button", { name: "How I made it fast" }).click();
  await win.getByRole("button", { name: "Race them" }).click();
  await waitOr(
    win.getByText("Same answer, to within").waitFor({ timeout: 20_000 }),
    page,
    "the race in GPT-2 Chat did not finish",
  );
  await nothingBlocked(page, "GPT-2 Chat");
  await page.close();
}

async function findNoGpt2(browser: Browser): Promise<void> {
  const { page, win } = await openChat(browser);
  await waitOr(
    win
      .locator("[data-status]")
      .getByText("GPT-2 isn't running right now.")
      .waitFor(),
    page,
    "GPT-2 Chat does not say that GPT-2 is not running",
  );
  await nothingBlocked(page, "GPT-2 Chat without its service");
}

async function playDemo(page: Page): Promise<void> {
  const panel = page.locator('[data-window-id="projects"] [data-detail-panel]');
  const play = panel.getByRole("button", { name: "Play demo", exact: true });
  // "ready": the page asked the API for the manifest and found the demo.
  await panel.locator('button[data-media="ready"]').waitFor();
  await play.click();
  const video = page.locator(
    '[data-window-id="video-player:deadknight"] video',
  );
  await video.waitFor({ state: "attached" });
  await page.waitForFunction(() => {
    const element = document.querySelector(
      '[data-window-id="video-player:deadknight"] video',
    );
    return element instanceof HTMLVideoElement && element.readyState >= 1;
  });
  // The file came from the API, and not from a copy on the site's own host.
  const source = await video.evaluate((v: HTMLVideoElement) => v.currentSrc);
  if (!source.startsWith(`${apiOrigin}/media/files/`)) {
    fail(`the video plays from ${source}, not from ${apiOrigin}/media/files/`);
  }
  // The tray reports the API as reachable, so "offline" below means something.
  await page
    .locator('[data-network-status="online"]')
    .waitFor({ timeout: 10_000 });
  await nothingBlocked(page, "the demo");
}

// Every script of the export that is large enough to have a Brotli copy must
// arrive as one in a real browser. Call before the page loads; the returned
// function checks what has arrived since.
function watchScripts(page: Page): () => Promise<void> {
  const found: Promise<{ url: string; big: boolean; encoding?: string }>[] = [];
  page.on("response", (response) => {
    const url = response.url();
    if (
      !url.startsWith(`${siteOrigin}/_next/static/`) ||
      !url.endsWith(".js")
    ) {
      return;
    }
    found.push(
      response.body().then((body) => ({
        url,
        big: body.length > 512,
        encoding: response.headers()["content-encoding"],
      })),
    );
  });
  return async () => {
    const big = (await Promise.all(found)).filter((script) => script.big);
    if (big.length === 0) fail("no script over 512 bytes arrived");
    const plain = big.filter((script) => script.encoding !== "br");
    if (plain.length > 0) {
      fail(`not sent as br: ${plain.map((script) => script.url).join(" ")}`);
    }
  };
}

async function findOffline(page: Page): Promise<void> {
  const panel = page.locator('[data-window-id="projects"] [data-detail-panel]');
  const play = panel.getByRole("button", { name: "Play demo", exact: true });
  await panel.locator('button[data-media="offline"]').waitFor();
  // A disabled button ignores the pointer, so its wrapper hears the hover.
  await play.locator("xpath=..").hover();
  await page.getByRole("tooltip").filter({ hasText: "Demo offline" }).waitFor();
  await page
    .locator('[data-network-status="offline"]')
    .waitFor({ timeout: 10_000 });
}

async function main(): Promise<void> {
  // web.localhost is the site's host in the local env file; the stack listens
  // on loopback only.
  const browser = await chromium.launch({
    args: ["--host-resolver-rules=MAP web.localhost 127.0.0.1"],
  });
  try {
    if (mode === "no-gpt2") return await findNoGpt2(browser);
    const page = await openPage(browser);
    const scriptsAreBr = watchScripts(page);
    await page.goto(`${siteOrigin}/?app=projects&item=deadknight`);
    if (mode === "online") {
      await playDemo(page);
      await scriptsAreBr();
      await page.close();
      await showSites(browser);
      await chatAndRace(browser);
    } else {
      await findOffline(page);
    }
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`SMOKE BROWSER FAIL: ${message.split("\n")[0]}`);
  process.exit(1);
});
