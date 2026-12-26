import { bootGroups, content } from "@beself/content";
import {
  endBoot,
  expect,
  rect,
  startSession,
  test,
  type Page,
} from "./fixtures";

// The full boot on `/` (plan 3.2, 3.3). #75's laptop tests join this file, so
// the helpers stay local and nothing is exported.

// A full boot is about 16 s, and a wait for one may take 30.
test.setTimeout(60_000);

// The full boot's schedule (ADR-0027). The fixed stages are lid 1000, power-on
// 300, firmware 500 and desktop-enter 400. The log's lines take 11 to 14 s for
// today's content, then the finished log holds for 1500 ms, so a full boot is
// scheduled at 14.7 to 17.7 s. These come from the ADR and not from today's
// exact total, so a content edit inside the band does not break the specs.
const LINES_MIN_MS = 11_000;
const LINES_MAX_MS = 14_000;
const HOLD_MS = 1_500;
const FIXED_MS = 2_200;
// How long a wait for a full boot's frame or desktop may take.
const FULL_BOOT_WAIT = 30_000;

// An opt-in CPU throttle (#124): BOOT_CPU_THROTTLE=4 slows the page's main
// thread four times through the DevTools protocol, as a stand-in for a slow
// CI runner. Unset, nothing changes.
const THROTTLE = Number(process.env.BOOT_CPU_THROTTLE ?? "1");
test.beforeEach(async ({ page }) => {
  if (!(THROTTLE > 1)) return;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });
});

/**
 * Runs `fn` once per animation frame in the page until it returns something
 * truthy, and gives that value. Playwright's `expect` retries after 100, 250,
 * 500 and then 1000 ms, so a time read after it can be a second late; this one
 * reads in the frame where the condition first holds.
 */
async function inFrame<R>(page: Page, fn: () => R, timeout = FULL_BOOT_WAIT) {
  const handle = await page.waitForFunction(fn, undefined, {
    polling: "raf",
    timeout,
  });
  return handle.jsonValue();
}

/**
 * For a test under `page.clock` that needs the end of a full boot's log, or its
 * length (ADR-0031). The boot plays in real time up to the log; from there the
 * clock is run on in steps until `holds` does, so every timer fires in order
 * with the page's work between them. Never one large `runFor`: a time measured
 * across one jump is the number that was passed in.
 */
async function runUntil(page: Page, holds: () => unknown) {
  await expect(page.locator('[data-boot-stage="boot-log"]')).toBeAttached({
    timeout: 10_000,
  });
  for (let ran = 0; ran <= 20_000; ran += 250) {
    if (await page.evaluate(holds)) return;
    await page.clock.runFor(250);
  }
  throw new Error("it did not hold within 20 s of the app's clock");
}

interface Entry {
  stage: string;
  at: number;
}
type Traced = Window & { __bootTrace?: Entry[] };

const DESKTOP_UP = () =>
  document.querySelector("[data-desktop]") !== null &&
  document.querySelector("[data-boot-stage]") === null
    ? performance.now()
    : 0;

// The boot's own clock (#124): BootSequence marks each stage when it starts
// that stage's timer (os/boot/trace.ts), named "beselfos:boot:<stage>", with
// { stage, mode, ms } in its detail. `at` is the mark's time since navigation.
interface BootMark {
  stage: string;
  mode: string;
  ms: number | null;
  at: number;
}

/** The marks of the newest boot in this page, from its first stage to the desktop. */
async function bootMarks(page: Page): Promise<BootMark[]> {
  // The desktop mark is written in an effect, which can come a frame after
  // the DOM shows the desktop.
  await inFrame(page, () => {
    const names = performance
      .getEntriesByType("mark")
      .map((m) => m.name)
      .filter((n) => n.startsWith("beselfos:boot:"));
    return names.at(-1) === "beselfos:boot:desktop";
  });
  const marks: BootMark[] = await page.evaluate(() =>
    performance
      .getEntriesByType("mark")
      .filter((m) => m.name.startsWith("beselfos:boot:"))
      .map((m) => ({ ...(m as PerformanceMark).detail, at: m.startTime })),
  );
  // Strict Mode marks the mount's `off` twice under next dev; a restart starts
  // at `restarting`.
  const first = marks.findLastIndex(
    (m) => m.stage === "lid-opening" || m.stage === "restarting",
  );
  expect(first, "no boot mark").toBeGreaterThanOrEqual(0);
  return marks.slice(first);
}

// A starved browser can stretch one boot past its schedule on a busy host
// (#124: one run in 11 at a 4x CPU throttle, when the boot was 4.4 s). A boot
// that is slow by design fails both attempts, because the scheduled total and
// the stage timers repeat exactly; a stall rarely repeats, and Playwright
// reports the pass as flaky.
// Override: delete the configure line and accept the rare failure.
// `@timing` marks the tests that time the boot, so they can be run alone:
// `npm run test:e2e -w apps/web -- --grep @timing --workers=1`.
test.describe("the full boot's time", { tag: "@timing" }, () => {
  test.describe.configure({ retries: 1 });

  test("a fresh context reaches the desktop within 1.6 s of its 14.7-17.7 s schedule", async ({
    page,
  }, testInfo) => {
    await page.goto("/");
    await inFrame(page, DESKTOP_UP);
    const marks = await bootMarks(page);
    expect(marks.map((m) => m.stage)).toEqual([
      "lid-opening",
      "power-on",
      "firmware",
      "boot-log",
      "desktop-enter",
      "desktop",
    ]);
    for (const m of marks) expect(m.mode, m.stage).toBe("full");
    // What the stage clock scheduled, which no host can stretch: 3.2's fixed
    // stages total 2200 ms, the lines take 11 to 14 s, and the finished log
    // holds for 1500 ms (ADR-0027).
    const scheduled = marks.reduce((sum, m) => sum + (m.ms ?? 0), 0);
    // How long it took, from the first stage's mark to the desktop's. Loading
    // the page comes before the first mark and is not counted: a busy host
    // stretches it, most of all under next dev (#124). No stage ends early.
    const took = marks.at(-1)!.at - marks[0].at;
    // Every attempt prints its numbers before any timing assertion can stop it,
    // so a stall shows which stage absorbed the time.
    const offsets = marks
      .slice(1)
      .map((m) => `${m.stage} +${Math.round(m.at - marks[0].at)}`)
      .join(", ");
    console.log(
      `boot (attempt ${testInfo.retry + 1}): first stage at ${Math.round(marks[0].at)} ms, scheduled ${scheduled} ms, took ${Math.round(took)} ms; ${offsets}`,
    );
    expect(scheduled, "scheduled ms").toBeGreaterThanOrEqual(
      FIXED_MS + LINES_MIN_MS + HOLD_MS,
    );
    expect(scheduled, "scheduled ms").toBeLessThanOrEqual(
      FIXED_MS + LINES_MAX_MS + HOLD_MS,
    );
    expect(took, "the boot took (ms)").toBeGreaterThanOrEqual(scheduled - 50);
    // The old slack, 1.6 s, is kept over the schedule (6000 against 4400).
    expect(took, "the boot took (ms)").toBeLessThan(scheduled + 1_600);
    await expect(page.locator("[data-desktop]")).toBeVisible();
  });
});

test(
  "stages play in order with the 3.2 durations",
  { tag: "@timing" },
  async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as Traced;
      const trace: Entry[] = (w.__bootTrace = []);
      let seen = false;
      let last: string | null = null;
      const tick = () => {
        const el = document.querySelector("[data-boot-stage]");
        if (el) seen = true;
        const stage = el
          ? el.getAttribute("data-boot-stage")
          : seen
            ? "gone"
            : null;
        if (stage !== null && stage !== last) {
          last = stage;
          trace.push({ stage, at: performance.now() });
        }
        if (stage !== "gone") requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.goto("/");
    await inFrame(page, () => {
      const trace = (window as unknown as Traced).__bootTrace ?? [];
      return trace.at(-1)?.stage === "gone";
    });
    const trace = await page.evaluate(
      () => (window as unknown as Traced).__bootTrace ?? [],
    );

    // The server HTML is the off screen, and hydration may or may not be seen.
    if (trace[0]?.stage === "off") trace.shift();
    expect(trace.map((e) => e.stage)).toEqual([
      "lid-opening",
      "power-on",
      "firmware",
      "boot-log",
      "desktop-enter",
      "gone",
    ]);
    const lasted = (i: number) => trace[i + 1].at - trace[i].at;
    const label = (i: number) => `${trace[i].stage} lasted ${lasted(i)} ms`;
    for (const [i, target] of [
      [0, 1000],
      [1, 300],
      [2, 500],
      [4, 400],
    ] as const) {
      expect(lasted(i), label(i)).toBeGreaterThanOrEqual(target - 50);
      expect(lasted(i), label(i)).toBeLessThanOrEqual(target + 400);
    }
    // The log lasts what its own clock scheduled: the lines' 11 to 14 s, then the
    // hold (ADR-0027). It is read from the boot-log mark, so a content edit
    // inside the band does not break this.
    const log = (await bootMarks(page)).find(
      (m) => m.stage === "boot-log",
    )!.ms!;
    expect(log, "boot-log scheduled ms").toBeGreaterThanOrEqual(
      LINES_MIN_MS + HOLD_MS,
    );
    expect(log, "boot-log scheduled ms").toBeLessThanOrEqual(
      LINES_MAX_MS + HOLD_MS,
    );
    expect(lasted(3), label(3)).toBeGreaterThanOrEqual(log - 50);
    expect(lasted(3), label(3)).toBeLessThanOrEqual(log + 400);
  },
);

test("the log is Ubuntu Mono, wraps, keeps the newest line on screen, and lists only the featured projects", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/");
  const style = await inFrame(page, () => {
    const log = document.querySelector("[data-boot-log]");
    if (!log) return null;
    const css = getComputedStyle(log);
    return { family: css.fontFamily, whiteSpace: css.whiteSpace };
  });
  expect(style?.family).toMatch(/Ubuntu.Mono/);
  expect(style?.whiteSpace).toBe("pre-wrap");
  // Measured below, so the font has to be there.
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  await runUntil(page, () =>
    document
      .querySelector("[data-boot-log]")
      ?.textContent?.includes("Reached target BeselfOS Desktop"),
  );

  const m = await inFrame(page, () => {
    const lines = [
      ...document.querySelectorAll<HTMLElement>("[data-boot-line]"),
    ];
    const last = lines.find((l) =>
      l.textContent?.includes("Reached target BeselfOS Desktop"),
    );
    if (!last) return null;
    const rect = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const longest = lines.reduce((a, b) =>
      (b.textContent?.length ?? 0) > (a.textContent?.length ?? 0) ? b : a,
    );
    const box = document.querySelector("[data-screen-box]")!;
    return {
      last: rect(last),
      log: rect(document.querySelector("[data-boot-log]")!),
      box: rect(box),
      boxWidth: box.getBoundingClientRect().width,
      longestHeight: longest.getBoundingClientRect().height,
      longestLength: longest.textContent?.length ?? 0,
      overflowing: lines.filter((l) => l.scrollWidth > l.clientWidth + 1)
        .length,
      count: lines.length,
      texts: lines.map((l) => l.textContent ?? ""),
    };
  });
  expect(m).not.toBeNull();
  if (!m) return;

  // The newest line is inside the log and inside the screen, to a pixel.
  for (const outer of [m.log, m.box]) {
    expect(m.last.left).toBeGreaterThanOrEqual(outer.left - 1);
    expect(m.last.top).toBeGreaterThanOrEqual(outer.top - 1);
    expect(m.last.right).toBeLessThanOrEqual(outer.right + 1);
    expect(m.last.bottom).toBeLessThanOrEqual(outer.bottom + 1);
  }
  // Nothing runs off the side, and the longest line wraps onto a second row
  // (197 characters against about 174 columns), so the wrap is real.
  expect(m.overflowing).toBe(0);
  expect(m.longestLength).toBeGreaterThan(174);
  const scale = m.boxWidth / 1440;
  expect(m.longestHeight).toBeGreaterThanOrEqual(2 * 20 * scale - 1);

  // The projects group lists the featured projects, then one line for the
  // rest (ADR-0028). Every line has printed by now, so this adds no wait. The
  // expected values come from the content, so featuring a project does not
  // break the spec.
  const projects = bootGroups().projects;
  const featured = projects.filter((e) => e.featured).map((e) => e.id);
  const hidden = projects.length - featured.length;
  expect(hidden, "today's content hides some projects").toBeGreaterThan(0);
  // Header lines have no status column, so they match whole.
  const from = m.texts.indexOf("Loading my projects...");
  const to = m.texts.indexOf("Loading hackathons...");
  expect(from, "the projects header").toBeGreaterThanOrEqual(0);
  expect(to, "the hackathons header").toBeGreaterThan(from);
  const block = m.texts.slice(from + 1, to);
  expect(
    block
      .slice(0, -1)
      .map(
        (t) => t.match(/^\[ {2}OK {2}\] Mounted \/projects\/(\S+) {2,}\S/)?.[1],
      ),
  ).toEqual(featured);
  expect(block.at(-1)).toBe(
    `[  OK  ] ...and ${hidden} more ${hidden === 1 ? "project" : "projects"} (open Projects to see them all)`,
  );
});

interface Seen {
  glow?: string;
  bar?: string;
  leaving?: {
    animation: string;
    pointerEvents: string;
    underIsDesktop: boolean;
  };
}
type Watched = Window & { __bootSeen?: Seen };

test("the boot screens animate and desktop-enter lets the pointer through", async ({
  page,
}) => {
  // A frame loop from the first moment, so a 300 ms stage cannot be missed.
  await page.addInitScript(() => {
    const seen: Seen = ((window as unknown as Watched).__bootSeen = {});
    const tick = () => {
      const layer = document.querySelector(
        '[data-boot-stage="power-on"] [aria-hidden]',
      );
      if (layer && seen.glow === undefined) {
        seen.glow = getComputedStyle(layer).animationName;
      }
      const bar = document.querySelector("[data-boot-progress]");
      if (bar && seen.bar === undefined) {
        seen.bar = getComputedStyle(bar).animationName;
      }
      const root = document.querySelector('[data-boot-stage="desktop-enter"]');
      if (root) {
        const css = getComputedStyle(root);
        const box = document
          .querySelector("[data-screen-box]")!
          .getBoundingClientRect();
        const under = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        seen.leaving = {
          animation: css.animationName,
          pointerEvents: css.pointerEvents,
          underIsDesktop: !!under?.closest("[data-desktop]"),
        };
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto("/");
  await endBoot(page);
  await inFrame(
    page,
    () => (window as unknown as Watched).__bootSeen?.leaving !== undefined,
  );
  const seen = await page.evaluate(
    () => (window as unknown as Watched).__bootSeen,
  );

  // CSS that did not apply reads "none". The glow only runs when the visitor
  // has not asked for less motion, which is Chromium's default here.
  expect(seen?.glow).toMatch(/boot-glow-in/);
  expect(seen?.bar).toMatch(/boot-fill-bar/);
  expect(seen?.leaving?.animation).toMatch(/boot-fade-away/);
  // The desktop beneath gets the pointer while the log fades.
  expect(seen?.leaving?.pointerEvents).toBe("none");
  expect(seen?.leaving?.underIsDesktop).toBe(true);
});

test("one polite live region", async ({ page }) => {
  await page.goto("/");
  // Measured in the frame where the region first reads the projects header.
  const m = await inFrame(page, () => {
    const regions = document.querySelectorAll(
      '[data-boot-stage] [aria-live="polite"]',
    );
    if (regions[0]?.textContent !== "Loading my projects...") return null;
    return {
      stage: document
        .querySelector("[data-boot-stage]")
        ?.getAttribute("data-boot-stage"),
      regions: regions.length,
      logs: document.querySelectorAll('[data-boot-stage] [role="log"]').length,
      hiddenLog: document
        .querySelector("[data-boot-log]")
        ?.getAttribute("aria-hidden"),
    };
  });
  expect(m).toEqual({
    stage: "boot-log",
    regions: 1,
    logs: 0,
    hiddenLog: "true",
  });
});

// The laptop (#75). These share the helpers above.

test("the server HTML is the closed laptop", async ({ page }) => {
  const html = await (await page.request.get("/")).text();
  expect(html).toContain('data-lid="closed"');
  expect(html).toContain('data-boot-stage="off"');
});

interface LidFrame {
  at: number;
  /** The boot stage, or "gone" once the boot overlay is removed. */
  stage: string;
  lid: string | null;
  lidTransform: string;
  cameraTransform: string;
  perspective: string;
}
type LidWatched = Window & { __lidTrace?: LidFrame[] };

test("the lid opens during lid-opening and is flat after", async ({ page }) => {
  // A frame loop from the first moment: lid-opening is 1000 ms long.
  await page.addInitScript(() => {
    const trace: LidFrame[] = ((window as unknown as LidWatched).__lidTrace =
      []);
    let seen = false;
    const tick = () => {
      const root = document.querySelector("[data-boot-stage]");
      if (root) seen = true;
      const stage = root
        ? root.getAttribute("data-boot-stage")
        : seen
          ? "gone"
          : null;
      const laptop = document.querySelector("[data-laptop]");
      const lid = document.querySelector("[data-laptop-lid]");
      const camera = document.querySelector("[data-laptop-camera]");
      if (stage !== null && laptop && lid && camera) {
        trace.push({
          at: performance.now(),
          stage,
          lid: laptop.getAttribute("data-lid"),
          lidTransform: getComputedStyle(lid).transform,
          cameraTransform: getComputedStyle(camera).transform,
          perspective: getComputedStyle(laptop).perspective,
        });
      }
      if (stage !== "gone") requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto("/");
  await endBoot(page);
  await inFrame(page, () => {
    const trace = (window as unknown as LidWatched).__lidTrace ?? [];
    return trace.at(-1)?.stage === "gone";
  });
  const trace = await page.evaluate(
    () => (window as unknown as LidWatched).__lidTrace ?? [],
  );

  // The lid is "opening" exactly while the stage is lid-opening.
  for (const f of trace) {
    expect(f.lid === "opening", `${f.stage} frame has lid ${f.lid}`).toBe(
      f.stage === "lid-opening",
    );
  }
  // It was closed before, and it moves rather than snaps: some frame well into
  // the stage still has a transform.
  expect(trace[0].lid).toBe("closed");
  expect(trace[0].lidTransform).not.toBe("none");
  const opening = trace.filter((f) => f.stage === "lid-opening");
  expect(opening.length).toBeGreaterThan(0);
  const midway = opening.filter((f) => f.at >= opening[0].at + 400);
  expect(midway.length).toBeGreaterThan(0);
  expect(midway.some((f) => f.lidTransform !== "none")).toBe(true);

  // Settled is flat: nothing is transformed and the desk has no perspective,
  // or Screen's rect, and the text in it, would be off. The first frames of
  // power-on are left out, because motion writes the instant snap on its next
  // frame.
  const powerOn = trace.filter((f) => f.stage === "power-on");
  expect(powerOn.length).toBeGreaterThan(0);
  const settled = powerOn.filter((f) => f.at >= powerOn[0].at + 100);
  expect(settled.length).toBeGreaterThan(0);
  for (const f of settled) {
    expect(f.lidTransform).toBe("none");
    expect(f.cameraTransform).toBe("none");
    expect(f.perspective).toBe("none");
  }
  for (const f of trace.filter((f) => f.stage === "gone")) {
    expect(f.lidTransform).toBe("none");
    expect(f.cameraTransform).toBe("none");
  }
});

for (const [width, height] of [
  [1280, 800],
  [1920, 1080],
] as const) {
  test(`the settled screen fills most of the viewport inside a bezel at ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    // Only the settled laptop is checked here, so skip the 16 s boot.
    await page.goto("/?boot=skip");
    await inFrame(page, DESKTOP_UP);
    await expect(page.locator("[data-desktop]")).toBeVisible();

    const screenBox = page.locator("[data-screen-box]");
    const bezel = page.locator("[data-laptop-bezel]");
    const lip = page.locator("[data-laptop-lip]");
    await expect(lip).toBeVisible();
    await expect(page.locator("[data-laptop-deck]")).toBeHidden();

    await expect(async () => {
      const box = await rect(screenBox);
      const outer = await rect(bezel);
      // The screen is inside the viewport and fills most of one dimension.
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      expect(
        box.height >= 0.85 * height || box.width >= 0.85 * width,
        `the screen is ${box.width} x ${box.height} in ${width} x ${height}`,
      ).toBe(true);

      // The bezel surrounds it by a thin margin on every side.
      for (const gap of [
        box.x - outer.x,
        box.y - outer.y,
        outer.x + outer.width - (box.x + box.width),
        outer.y + outer.height - (box.y + box.height),
      ]) {
        expect(gap).toBeGreaterThanOrEqual(4);
        expect(gap).toBeLessThanOrEqual(40);
      }

      // No letterbox in the bezel: the box is as wide as the bezel's content.
      const inner = await bezel.evaluate((el) => {
        const css = getComputedStyle(el);
        return (
          el.clientWidth -
          parseFloat(css.paddingLeft) -
          parseFloat(css.paddingRight)
        );
      });
      expect(Math.abs(box.width - inner)).toBeLessThanOrEqual(2);

      // The lip is a thin strip under the bezel.
      const edge = await rect(lip);
      expect(edge.y).toBeGreaterThanOrEqual(outer.y + outer.height - 1);
      expect(edge.height).toBeLessThanOrEqual(24);
    }).toPass();
  });
}

test("fullscreen is the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await inFrame(page, DESKTOP_UP);
  await expect(page.locator("[data-desktop]")).toBeVisible();

  await expect(async () => {
    const box = await rect(page.locator("[data-screen-box]"));
    expect(Math.abs(box.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.width - 390)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.height - 844)).toBeLessThanOrEqual(1);
    // The bezel has no padding, so it is the screen.
    const bezel = await rect(page.locator("[data-laptop-bezel]"));
    expect(Math.abs(bezel.width - box.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(bezel.height - box.height)).toBeLessThanOrEqual(1);
  }).toPass();
  await expect(page.locator("[data-laptop-lip]")).toBeHidden();
  await expect(page.locator("[data-laptop-webcam]")).toBeHidden();
  await expect(page.locator("[data-laptop-deck]")).toBeHidden();
});

// The closed laptop and the base's body (#193). The hit test stands in for a
// screenshot: what `elementFromPoint` returns is what is painted on top.

interface Look {
  /** The part under the centre of the lid's cover. */
  centre: string;
  /** The parts under three vertical lines across the lid's front edge. */
  front: string[];
  /** The keyboard's computed visibility. */
  deck: string;
}

/** Runs in the page, so it uses nothing from this file. It never throws. */
function closedLook(): Look {
  const PARTS = [
    "lid-back",
    "lid-edge",
    "base-front",
    "deck",
    "base",
    "lip",
    "webcam",
    "screen",
    "bezel",
  ];
  const selector = PARTS.map((p) => `[data-laptop-${p}]`).join(",");
  const partAt = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y)?.closest(selector);
    return PARTS.find((p) => el?.hasAttribute(`data-laptop-${p}`)) ?? "other";
  };
  const cover = document
    .querySelector("[data-laptop-lid-back]")!
    .getBoundingClientRect();
  const front = new Set<string>();
  for (const at of [0.25, 0.5, 0.75]) {
    for (let dy = -1; dy <= 12; dy += 0.5) {
      front.add(partAt(cover.left + cover.width * at, cover.bottom + dy));
    }
  }
  const deck = document.querySelector("[data-laptop-deck]");
  return {
    centre: partAt(cover.left + cover.width / 2, cover.top + cover.height / 2),
    front: [...front],
    deck: deck ? getComputedStyle(deck).visibility : "missing",
  };
}

function expectClosedLook(look: Look) {
  expect(look.centre).toBe("lid-back");
  expect(look.front).toContain("lid-edge");
  expect(look.front).toContain("base-front");
  expect(look.front).not.toContain("deck");
  expect(look.front).not.toContain("bezel");
  // The screen is inside the bezel, so it counts as the lid's inside.
  expect(look.front).not.toContain("screen");
  expect(look.deck).toBe("hidden");
}

test.describe("the closed laptop on first load", () => {
  // Without scripts the page stays at the server's `off`.
  test.use({ javaScriptEnabled: false });

  test("on first load the closed laptop shows its cover and no keyboard", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    // The fallback for a visitor without scripts covers the laptop.
    await page.evaluate(() =>
      document.querySelector("[data-noscript-fallback]")?.remove(),
    );
    await expect(page.locator("[data-laptop]")).toHaveAttribute(
      "data-lid",
      "closed",
    );
    expectClosedLook(await page.evaluate(closedLook));
  });
});

interface DeckFrame {
  at: number;
  stage: string;
  /** The keyboard's computed visibility. */
  deck: string;
  /** The base's front edge: its height on screen and whether it is on top. */
  front: number;
  frontHit: boolean;
  /** Whether it is turned to hang straight down from the top face. */
  frontHangs: boolean;
}
type Decked = Window & { __deckTrace?: DeckFrame[] };

/** One entry per frame until `power-on`. Separate from `record`, so the
 * timing tests do no extra work. */
function recordDeck(): void {
  const trace: DeckFrame[] = ((window as unknown as Decked).__deckTrace = []);
  const tick = () => {
    const stage =
      document
        .querySelector("[data-boot-stage]")
        ?.getAttribute("data-boot-stage") ?? null;
    if (stage === "power-on") return;
    const deck = document.querySelector("[data-laptop-deck]");
    if (stage !== null && deck) {
      const front = document.querySelector("[data-laptop-base-front]");
      const box = front?.getBoundingClientRect();
      // rotateX(-90deg). A front that lies flat in the base's plane still has
      // a height on screen, because the camera looks down on it.
      const turn = front
        ? new DOMMatrixReadOnly(getComputedStyle(front).transform)
        : null;
      trace.push({
        at: performance.now(),
        stage,
        deck: getComputedStyle(deck).visibility,
        front: box?.height ?? 0,
        frontHit:
          !!box &&
          document.elementFromPoint(
            box.left + box.width / 2,
            box.top + box.height / 2,
          ) === front,
        frontHangs: !!turn && Math.abs(turn.m22) < 0.01 && turn.m23 < -0.99,
      });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

const readDeck = (page: Page) =>
  page.evaluate(() => (window as unknown as Decked).__deckTrace ?? []);

test("after Power Off the closed laptop shows its cover and no keyboard", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?boot=skip");
  await inFrame(page, DESKTOP_UP);
  await page.evaluate(recordDeck);

  await choose(page, "Power Off");
  await inFrame(page, () => {
    const button = document.querySelector("[data-power-button]");
    return button !== null && getComputedStyle(button).opacity === "1";
  });
  expectClosedLook(await page.evaluate(closedLook));
  const button = await rect(powerButton(page));
  const front = await rect(page.locator("[data-laptop-base-front]"));
  expect(touching(button, front), "the button is over the base").toBe(false);

  // The keyboard stays while the lid folds down, and goes only at the end.
  const off = (await readDeck(page)).filter((f) => f.stage === "off");
  expect(off.length).toBeGreaterThan(0);
  expect(
    off.some(
      (f) =>
        f.at >= off[0].at + 150 &&
        f.at <= off[0].at + 600 &&
        f.deck === "visible",
    ),
    "no keyboard while the lid was closing",
  ).toBe(true);
});

test("the base has a front edge while the lid opens", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(recordDeck);
  await page.goto("/");
  await inFrame(
    page,
    () => document.querySelector('[data-boot-stage="power-on"]') !== null,
  );
  const trace = await readDeck(page);
  const opening = trace.filter((f) => f.stage === "lid-opening");
  expect(opening.length).toBeGreaterThan(0);

  expect(
    opening.some(
      (f) => f.front >= 3 && f.frontHit && f.frontHangs && f.deck === "visible",
    ),
    "no frame with the front edge on top",
  ).toBe(true);
  for (const f of trace.filter((f) => f.stage === "off")) {
    expect(f.deck).toBe("hidden");
  }
  const later = opening.filter((f) => f.at >= opening[0].at + 300);
  expect(later.length).toBeGreaterThan(0);
  for (const f of later) expect(f.deck).toBe("visible");
});

test("once open, nothing around the screen is transformed", async ({
  page,
}) => {
  await page.goto("/?boot=skip");
  await inFrame(page, DESKTOP_UP);
  const styles = await page.evaluate(() => {
    const out: string[] = [];
    let el = document.querySelector("[data-screen-box]")!.parentElement;
    for (; el; el = el.parentElement) {
      const css = getComputedStyle(el);
      out.push(`${css.transform} ${css.perspective} ${css.transformStyle}`);
    }
    return out;
  });
  expect(styles.length).toBeGreaterThan(3);
  for (const s of styles) expect(s).toBe("none none flat");
});

// Skip, fast boot, the power cycle and the login card (#14).
//
// One recorder, `record`, runs in the page and writes one entry per animation
// frame into `window.__frames`. It never stops, so a test reads what happened
// between any two moments. Pass it to `page.addInitScript` to trace a load from
// its start, or to `page.evaluate` to trace from now on. Nothing in a test
// sleeps: each wait is a frame in which a condition first holds.

interface Frame {
  at: number;
  /** data-boot-stage, or "gone" once a root has been seen and is removed. */
  stage: string;
  lid: string | null;
  /** The computed transforms of the lid and the camera. */
  lidT: string;
  camT: string;
  /** Printed boot log lines. */
  lines: number;
  /** Whether the log's last line is its final one. */
  full: boolean;
  /** Shutdown lines whose computed opacity is "1", and the last one's text. */
  shown: number;
  lastShown: string;
  /** Whether the power-on scanlines exist. */
  scan: boolean;
}
type Framed = Window & { __frames?: Frame[]; __framesGen?: number };

function record(): void {
  const w = window as unknown as Framed;
  const frames: Frame[] = (w.__frames = []);
  // A second call starts a new list and stops the first loop.
  const gen = (w.__framesGen = (w.__framesGen ?? 0) + 1);
  let seen = false;
  const tick = () => {
    if (w.__framesGen !== gen) return;
    const root = document.querySelector("[data-boot-stage]");
    if (root) seen = true;
    const stage = root
      ? root.getAttribute("data-boot-stage")
      : seen
        ? "gone"
        : null;
    if (stage !== null) {
      const lid = document.querySelector("[data-laptop-lid]");
      const camera = document.querySelector("[data-laptop-camera]");
      const shown = [
        ...document.querySelectorAll("[data-shutdown-line]"),
      ].filter((el) => getComputedStyle(el).opacity === "1");
      frames.push({
        at: performance.now(),
        stage,
        lid:
          document.querySelector("[data-laptop]")?.getAttribute("data-lid") ??
          null,
        lidT: lid ? getComputedStyle(lid).transform : "",
        camT: camera ? getComputedStyle(camera).transform : "",
        lines: document.querySelectorAll("[data-boot-line]").length,
        full:
          [...document.querySelectorAll("[data-boot-line]")]
            .at(-1)
            ?.textContent?.endsWith("Reached target BeselfOS Desktop") ?? false,
        shown: shown.length,
        lastShown: shown.at(-1)?.textContent ?? "",
        scan: document.querySelector(".boot-scanlines") !== null,
      });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

const readFrames = (page: Page) =>
  page.evaluate(() => (window as unknown as Framed).__frames ?? []);

/** The boot has ended: the desktop is up, and the recorder has seen it go. */
async function afterBoot(page: Page, timeout = FULL_BOOT_WAIT) {
  await inFrame(page, DESKTOP_UP, timeout);
  await inFrame(
    page,
    () => (window as unknown as Framed).__frames?.at(-1)?.stage === "gone",
    timeout,
  );
}

interface Run {
  stage: string;
  from: number;
  to: number;
}

/** Consecutive frames in one stage, as runs. A leading `off` is dropped. */
function runs(frames: Frame[]): Run[] {
  const out: Run[] = [];
  for (const f of frames) {
    const last = out.at(-1);
    if (last && last.stage === f.stage) last.to = f.at;
    else out.push({ stage: f.stage, from: f.at, to: f.at });
  }
  if (out[0]?.stage === "off") out.shift();
  return out;
}

/** How long run `i` lasted: until the next run's first frame. */
const lasted = (rs: Run[], i: number) =>
  (rs[i + 1]?.from ?? rs[i].to) - rs[i].from;
const lastedOf = (rs: Run[], stage: string) => {
  const i = rs.findIndex((r) => r.stage === stage);
  expect(i, `no ${stage} run`).toBeGreaterThanOrEqual(0);
  return lasted(rs, i);
};

/**
 * A fast boot: the first stage to the desktop is quick (a full boot is
 * scheduled at 14.7 s or more, ADR-0027), the log is never drawn, and it fades
 * from black.
 *
 * Scheduled time is checked on the app's own clock, first: contract 4.3 says
 * every boot stage is 0 ms and desktop-enter 400, and no host can stretch that.
 * A 0 ms stage still lasts a frame, and a frame took 134 to 188 ms on a loaded
 * host (#124), so the wall time is checked in frames, with room, below.
 */
async function expectFastBoot(page: Page) {
  expect((await bootMarks(page)).map((m) => [m.stage, m.mode, m.ms])).toEqual([
    ["lid-opening", "fast", 0],
    ["power-on", "fast", 0],
    ["firmware", "fast", 0],
    ["boot-log", "fast", 0],
    ["desktop-enter", "fast", 400],
    ["desktop", "fast", null],
  ]);

  const frames = await readFrames(page);
  const rs = runs(frames);
  const gone = rs.find((r) => r.stage === "gone");
  expect(rs.length, "no boot stage was recorded").toBeGreaterThan(1);
  expect(gone, "the boot never ended").toBeDefined();
  expect(gone!.from - rs[0].from).toBeLessThanOrEqual(1500);
  const enter = lastedOf(rs, "desktop-enter");
  expect(enter).toBeGreaterThanOrEqual(300);
  expect(enter).toBeLessThanOrEqual(1000);
  expect(frames.filter((f) => f.lines > 0)).toHaveLength(0);
}

// A press during the boot (ADR-0029).

type Pressed = Window & { __presses?: number[] };

/**
 * Notes when each press reaches the page. Times are measured from this, not
 * from before Playwright's click, which can take 100 ms to arrive.
 */
function notePresses(): void {
  const presses: number[] = ((window as unknown as Pressed).__presses = []);
  for (const type of ["pointerdown", "keydown"]) {
    window.addEventListener(type, () => presses.push(performance.now()), true);
  }
}

const readPresses = (page: Page) =>
  page.evaluate(() => (window as unknown as Pressed).__presses ?? []);

/** Loads `url` with the recorders on. */
async function openWatched(page: Page, url = "/") {
  await page.addInitScript(record);
  await page.addInitScript(notePresses);
  await page.goto(url);
}

/** When the first frame in `stage` was, or a failure if there is none. */
function firstFrameOf(frames: Frame[], stage: string): number {
  const found = frames.find((f) => f.stage === stage);
  expect(found, `no ${stage} frame`).toBeDefined();
  return found!.at;
}

/** The log raced past rather than jumping to its end, and it finished. */
function expectRacing(frames: Frame[], from: number) {
  const log = frames.filter((f) => f.stage === "boot-log" && f.at >= from);
  const counts = new Set(log.filter((f) => !f.full).map((f) => f.lines));
  expect(
    counts.size,
    `line counts seen: ${[...counts]}`,
  ).toBeGreaterThanOrEqual(4);
  expect(
    log.some((f) => f.full),
    "no frame with the whole log",
  ).toBe(true);
}

const STAGES = [
  "lid-opening",
  "power-on",
  "firmware",
  "boot-log",
  "desktop-enter",
  "desktop",
];

/** One press early in the log: it speeds up, and does not cut off. */
async function expectHurried(page: Page) {
  await afterBoot(page);
  const [press] = await readPresses(page);
  const frames = await readFrames(page);
  // 1,450 ms is scheduled: the lines' 1,200 and the 250 ms hold.
  const enter = firstFrameOf(frames, "desktop-enter") - press;
  expect(enter, "press to desktop-enter").toBeGreaterThanOrEqual(1_200);
  const gone = firstFrameOf(frames, "gone") - press;
  expect(gone, "press to desktop").toBeLessThan(2_600);
  expectRacing(frames, press);
  expect((await bootMarks(page)).map((m) => m.stage)).toEqual(STAGES);
  await expect(page.locator("[data-desktop]")).toBeVisible();
  await expect(page.locator("[data-boot-stage]")).toHaveCount(0);
}

const skipButton = (page: Page) => page.getByRole("button", { name: "Skip" });

const touching = (a: Rect, b: Rect) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;
type Rect = { x: number; y: number; width: number; height: number };

/** Opens the System menu and chooses one of its items. */
async function choose(page: Page, item: string) {
  await page.getByRole("button", { name: "System menu" }).click();
  await page
    .getByRole("dialog", { name: "System menu" })
    .getByRole("menuitem", { name: item })
    .click();
}

// The name comes from the content package, as desktop.spec.ts reads it.
const { profile } = content;

const BOOTED = "beselfos:booted";
const hello = (page: Page) => page.locator('[data-window-id="hello"]');
const powerButton = (page: Page) =>
  page.getByRole("button", { name: "Power on" });
const AT_BOOT_LOG = () =>
  document.querySelector('[data-boot-stage="boot-log"]') !== null;

test.describe("a press during the boot", { tag: "@timing" }, () => {
  test("Skip speeds the log up, then the desktop comes", async ({ page }) => {
    await openWatched(page);
    await inFrame(page, AT_BOOT_LOG);
    await skipButton(page).click();
    // Not there 300 ms later.
    await inFrame(page, () => {
      const [press] = (window as unknown as Pressed).__presses ?? [];
      return performance.now() - press >= 300;
    });
    await expect(page.locator('[data-boot-stage="boot-log"]')).toHaveCount(1);
    await expectHurried(page);
  });

  test("Space speeds the boot up", async ({ page }) => {
    await openWatched(page);
    await inFrame(page, AT_BOOT_LOG);
    await page.keyboard.press("Space");
    await expectHurried(page);
  });

  test("a press on the screen speeds the boot up", async ({ page }) => {
    await openWatched(page);
    await inFrame(page, AT_BOOT_LOG);
    const box = await rect(page.locator("[data-screen-box]"));
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expectHurried(page);
  });

  test.describe("on a touch screen", () => {
    test.use({ hasTouch: true });

    test("a tap speeds the boot up", async ({ page }) => {
      // The viewport is landscape, so this is still a full boot.
      await openWatched(page);
      await inFrame(page, AT_BOOT_LOG);
      const box = await rect(page.locator("[data-screen-box]"));
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await expectHurried(page);
    });
  });

  test("a second click goes straight to the desktop", async ({ page }) => {
    await openWatched(page);
    await inFrame(page, AT_BOOT_LOG);
    // Found once, so the second click is not late.
    const box = await rect(skipButton(page));
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.click(x, y);
    await inFrame(page, () => {
      const [press] = (window as unknown as Pressed).__presses ?? [];
      return performance.now() - press >= 500;
    });
    await page.mouse.click(x, y);
    await afterBoot(page);
    const [first, second] = await readPresses(page);
    expect(second - first).toBeGreaterThanOrEqual(500);
    const frames = await readFrames(page);
    expect(firstFrameOf(frames, "gone") - second).toBeLessThan(1_000);
    expect(frames.filter((f) => f.full)).toHaveLength(0);
  });

  test("a slow click is one press", async ({ page }) => {
    await openWatched(page);
    await inFrame(page, AT_BOOT_LOG);
    await skipButton(page).hover();
    await page.mouse.down();
    await inFrame(page, () => {
      const [press] = (window as unknown as Pressed).__presses ?? [];
      return performance.now() - press >= 600;
    });
    await page.mouse.up();
    await afterBoot(page);
    const [press] = await readPresses(page);
    const frames = await readFrames(page);
    expect(
      firstFrameOf(frames, "desktop-enter") - press,
    ).toBeGreaterThanOrEqual(1_200);
  });

  test("a press on the logo shows the rest of it, then the fast log", async ({
    page,
  }) => {
    // Sent from the page, one frame into the logo, so it cannot be late.
    await page.addInitScript(() => {
      const press = () =>
        window.dispatchEvent(new KeyboardEvent("keydown", { key: " " }));
      const watch = () => {
        if (document.querySelector('[data-boot-stage="firmware"]')) {
          requestAnimationFrame(press);
        } else requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    });
    await openWatched(page);
    await afterBoot(page);
    const frames = await readFrames(page);
    const rs = runs(frames);
    expect(lastedOf(rs, "firmware")).toBeGreaterThanOrEqual(450);
    const log = lastedOf(rs, "boot-log");
    expect(log).toBeGreaterThanOrEqual(1_200);
    expect(log).toBeLessThanOrEqual(2_000);
    expectRacing(frames, 0);
  });

  test("with reduced motion one press goes to the desktop", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openWatched(page, "/?boot=full");
    await inFrame(page, AT_BOOT_LOG);
    await page.keyboard.press("Space");
    await afterBoot(page);
    const [press] = await readPresses(page);
    const frames = await readFrames(page);
    expect(firstFrameOf(frames, "gone") - press).toBeLessThan(1_000);
    expect(frames.filter((f) => f.full)).toHaveLength(0);
  });

  test("the contact line names LinkedIn and fits a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?boot=full");
    await inFrame(page, AT_BOOT_LOG);
    await page.keyboard.press("Space");
    const contact = await inFrame(page, () => {
      const lines = [
        ...document.querySelectorAll<HTMLElement>("[data-boot-line]"),
      ];
      const last = lines.at(-1)?.textContent;
      if (!last?.endsWith("Reached target BeselfOS Desktop")) return null;
      const line = lines.find((l) => l.textContent?.includes("Contact:"))!;
      const at = line.getBoundingClientRect();
      const log = document
        .querySelector("[data-boot-log]")!
        .getBoundingClientRect();
      return {
        text: line.textContent,
        overflow: line.scrollWidth - line.clientWidth,
        inside:
          at.left >= log.left - 1 &&
          at.top >= log.top - 1 &&
          at.right <= log.right + 1 &&
          at.bottom <= log.bottom + 1,
      };
    });
    expect(profile.linkedin).toBeDefined();
    const address = profile
      .linkedin!.replace(/^https?:\/\/(www\.)?/, "")
      .replace(/\/$/, "");
    expect(contact?.text?.endsWith(`  ${address}`)).toBe(true);
    expect(contact?.overflow).toBeLessThanOrEqual(1);
    expect(contact?.inside).toBe(true);
  });

  test("the firmware screen says what a press does", async ({ page }) => {
    await page.goto("/");
    await inFrame(
      page,
      () => document.querySelector('[data-boot-stage="firmware"]') !== null,
    );
    await expect(page.getByText("Press any key to speed up")).toBeVisible();
  });
});

test.describe("fast boot", () => {
  test("reloading the same tab fast-boots", async ({ page }) => {
    await page.addInitScript(record);
    await page.goto("/");
    await endBoot(page);
    await inFrame(page, DESKTOP_UP);
    await expect
      .poll(() => page.evaluate((key) => sessionStorage.getItem(key), BOOTED))
      .toBe("1");

    await page.reload();
    await afterBoot(page);
    await expectFastBoot(page);
  });

  test("?boot=full beats the session flag and a deep link", async ({
    page,
  }) => {
    await page.clock.install();
    await startSession(page, { welcomed: false });
    await page.addInitScript(record);
    await page.goto("/?app=hello&boot=full");
    await runUntil(page, DESKTOP_UP);
    await afterBoot(page);

    const frames = await readFrames(page);
    const rs = runs(frames);
    expect(lastedOf(rs, "boot-log")).toBeGreaterThanOrEqual(
      LINES_MIN_MS + HOLD_MS - 50,
    );
    expect(Math.max(...frames.map((f) => f.lines))).toBeGreaterThanOrEqual(10);
    await expect(hello(page)).toBeVisible();
  });

  test("a deep link fast-boots a fresh tab", async ({ page }) => {
    await page.addInitScript(record);
    await page.goto("/?app=hello");
    await afterBoot(page);
    await expectFastBoot(page);
    await expect(hello(page)).toBeVisible();
  });

  test("a phone fast-boots (D4)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(record);
    await page.goto("/");
    await afterBoot(page);
    await expectFastBoot(page);
  });

  test("reduced motion fast-boots, and a forced full boot has no lid or CRT motion", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(record);
    await page.goto("/");
    await afterBoot(page);
    await expectFastBoot(page);

    // The flag is set by now, and ?boot=full overrides it. The clock is for
    // this second page only: the fast boot above is read from its marks, which
    // a faked clock drops.
    await page.clock.install();
    await page.goto("/?boot=full");
    await runUntil(page, DESKTOP_UP);
    await afterBoot(page);
    const frames = await readFrames(page);
    const opening = frames.filter((f) => f.stage === "lid-opening");
    expect(opening.length).toBeGreaterThan(0);
    // The first frames of a stage are left out: motion writes an instant pose
    // on its next frame.
    const settled = opening.filter((f) => f.at >= opening[0].at + 100);
    expect(settled.length).toBeGreaterThan(0);
    for (const f of settled) {
      expect(f.lidT).toBe("none");
      expect(f.camT).toBe("none");
    }
    expect(frames.filter((f) => f.scan)).toHaveLength(0);
    expect(lastedOf(runs(frames), "boot-log")).toBeGreaterThanOrEqual(
      LINES_MIN_MS + HOLD_MS - 50,
    );
  });
});

test.describe("the end of the log", () => {
  test("the finished log shows the three hints, then holds for 1.5 s", async ({
    page,
  }) => {
    await page.clock.install();
    await page.addInitScript(record);
    await page.goto("/");
    // Stopping at the first hint leaves the last lines and the whole hold to
    // real time.
    await runUntil(page, () =>
      document
        .querySelector("[data-boot-log]")
        ?.textContent?.includes("Hint: open Skills"),
    );

    // In the frame where the last line first shows: the last four lines.
    const tail = await inFrame(page, () => {
      const lines = [
        ...document.querySelectorAll<HTMLElement>("[data-boot-line]"),
      ];
      const last = lines.at(-1);
      if (!last?.textContent?.endsWith("Reached target BeselfOS Desktop")) {
        return null;
      }
      return lines.slice(-4).map((el) => ({
        status: el.getAttribute("data-status"),
        text: el.textContent,
        label: el.querySelector("span")?.className ?? "",
      }));
    });
    expect(tail?.map((l) => [l.status, l.text])).toEqual([
      ["info", "[ INFO ] Hint: open Skills for the languages and tools I use"],
      [
        "info",
        "[ INFO ] Hint: open Projects > Experience for the roles I've held",
      ],
      [
        "info",
        "[ INFO ] Hint: open About for my education and how to reach me",
      ],
      ["ok", "[  OK  ] Reached target BeselfOS Desktop"],
    ]);
    for (const hint of tail?.slice(0, 3) ?? []) {
      expect(hint.label).toContain("text-cyan-400");
    }

    // Then the log holds. Without the hold, desktop-enter would start in the
    // frame after the last line; a late frame on a loaded host (#124) shortens
    // the gap measured here, so the lower bound is 200 ms under the hold.
    await afterBoot(page);
    const frames = await readFrames(page);
    const total = Math.max(...frames.map((f) => f.lines));
    const done = frames.find(
      (f) => f.stage === "boot-log" && f.lines === total,
    );
    const enter = frames.find((f) => f.stage === "desktop-enter");
    expect(done, "no frame with the whole log").toBeDefined();
    expect(enter, "no desktop-enter frame").toBeDefined();
    const held = enter!.at - done!.at;
    expect(held, `the finished log held for ${held} ms`).toBeGreaterThanOrEqual(
      HOLD_MS - 200,
    );
    expect(held, `the finished log held for ${held} ms`).toBeLessThanOrEqual(
      HOLD_MS + 500,
    );
  });
});

test.describe("the power cycle", () => {
  test("Power Off shows the shutdown, closes the lid, and the power button boots again", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    // Runs at real speed until the second boot's log.
    await page.clock.install();
    await page.goto("/?boot=skip");
    await inFrame(page, DESKTOP_UP);
    await page.evaluate(record);

    await choose(page, "Power Off");
    await inFrame(page, () => {
      const button = document.querySelector("[data-power-button]");
      return button !== null && getComputedStyle(button).opacity === "1";
    });
    await expect(page.locator("[data-desktop]")).toHaveCount(0);

    const frames = await readFrames(page);
    const rs = runs(frames);
    expect(rs.map((r) => r.stage)).toEqual(["shutting-down", "off"]);
    const down = lasted(rs, 0);
    expect(down, `shutting-down lasted ${down} ms`).toBeGreaterThanOrEqual(550);
    expect(down).toBeLessThanOrEqual(1000);

    // The shutdown lines appear one by one and stay.
    const during = frames.filter((f) => f.stage === "shutting-down");
    expect(during[0].shown).toBeLessThanOrEqual(1);
    for (const [i, f] of during.entries()) {
      if (i > 0) expect(f.shown).toBeGreaterThanOrEqual(during[i - 1].shown);
    }
    expect(
      during.some((f) => f.shown === 3 && f.lastShown === "reboot: Power down"),
    ).toBe(true);

    // The lid is closed from the first frame of off, and it moves while it
    // closes: a snap would leave no frame in between.
    const off = frames.filter((f) => f.stage === "off");
    for (const f of off) expect(f.lid).toBe("closed");
    const final = off.at(-1)!;
    expect(final.lidT).not.toBe("none");
    const between = off.filter(
      (f) => f.at >= off[0].at + 150 && f.at <= off[0].at + 600,
    );
    expect(between.some((f) => f.lidT !== final.lidT)).toBe(true);

    // The button has focus and stands clear of the closed laptop.
    await expect(powerButton(page)).toBeFocused();
    const button = await rect(powerButton(page));
    const lid = await rect(page.locator("[data-laptop-lid]"));
    expect(touching(button, lid), "the button is over the laptop").toBe(false);

    // The button is a full boot, lid included.
    const t0 = await page.evaluate(() => performance.now());
    await powerButton(page).click();
    await runUntil(page, DESKTOP_UP);
    await afterBoot(page);
    // The recorder's first frame of the desktop, on the app's clock: a time
    // read now could be a whole step late.
    const t1 = firstFrameOf(await readFrames(page), "gone");
    expect(t1 - t0).toBeGreaterThanOrEqual(FIXED_MS + LINES_MIN_MS + HOLD_MS);
    // The old slack, 1.7 s, is kept over the longest schedule (6500 against 4800).
    expect(t1 - t0).toBeLessThanOrEqual(
      FIXED_MS + LINES_MAX_MS + HOLD_MS + 1_700,
    );

    const again = await readFrames(page);
    const opening = again.filter((f) => f.stage === "lid-opening");
    expect(opening.length).toBeGreaterThan(0);
    for (const f of opening) expect(f.lid).toBe("opening");
    expect(
      lastedOf(runs(await readFrames(page)), "boot-log"),
    ).toBeGreaterThanOrEqual(LINES_MIN_MS + HOLD_MS - 50);
  });

  test("after Power Off on a phone the power button is in the middle @dev", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?boot=skip");
    await inFrame(page, DESKTOP_UP);
    await choose(page, "Power Off");
    await inFrame(
      page,
      () => document.querySelector("[data-power-button]") !== null,
    );

    await expect(powerButton(page)).toBeFocused();
    const box = await rect(powerButton(page));
    expect(Math.abs(box.x + box.width / 2 - 195)).toBeLessThanOrEqual(2);
    expect(Math.abs(box.y + box.height / 2 - 422)).toBeLessThanOrEqual(2);
  });

  test("Restart replays the full boot with the lid open", async ({ page }) => {
    // A fast boot first, so the mode before the restart is "fast".
    await page.clock.install();
    await startSession(page, { welcomed: false });
    await page.goto("/");
    await inFrame(page, DESKTOP_UP);
    await page.evaluate(record);

    await choose(page, "Restart");
    await runUntil(page, DESKTOP_UP);
    await afterBoot(page);

    const frames = await readFrames(page);
    const rs = runs(frames);
    expect(rs.map((r) => r.stage)).toEqual([
      "restarting",
      "power-on",
      "firmware",
      "boot-log",
      "desktop-enter",
      "gone",
    ]);
    const restarting = lasted(rs, 0);
    expect(restarting).toBeGreaterThanOrEqual(550);
    expect(restarting).toBeLessThanOrEqual(1000);
    expect(
      frames.some(
        (f) =>
          f.stage === "restarting" &&
          f.lastShown === "reboot: Restarting system",
      ),
    ).toBe(true);
    expect(lastedOf(rs, "boot-log")).toBeGreaterThanOrEqual(
      LINES_MIN_MS + HOLD_MS - 50,
    );
    for (const f of frames) {
      expect(f.lid).toBe("open");
      expect(f.lidT).toBe("none");
      expect(f.camT).toBe("none");
    }
  });

  test("the server HTML has no power button", async ({ page }) => {
    const html = await (await page.request.get("/")).text();
    expect(html).toContain('data-boot-stage="off"');
    expect(html).not.toContain("data-power-button");
  });
});

test.describe("the login stage", () => {
  test("with showLogin on, the login card waits for a click @dev", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        "beselfos:settings",
        JSON.stringify({
          state: { settings: { showLogin: true } },
          version: 0,
        }),
      );
    });
    await page.goto("/?boot=fast");
    await inFrame(
      page,
      () => document.querySelector('[data-boot-stage="login"]') !== null,
    );
    await expect(
      page.getByRole("button", { name: `${profile.name} Click to log in` }),
    ).toBeFocused();

    // A second of frames, with no timer in the way: it is still the login.
    const start = await page.evaluate(() => performance.now());
    await page.waitForFunction((t) => performance.now() - t >= 1000, start, {
      polling: "raf",
    });
    await expect(page.locator('[data-boot-stage="login"]')).toHaveCount(1);

    await page.keyboard.press("Enter");
    await inFrame(page, DESKTOP_UP, 2000);
  });

  test("with showLogin on, Lock shows the login card and the card brings the desktop back", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        "beselfos:settings",
        JSON.stringify({
          state: { settings: { showLogin: true } },
          version: 0,
        }),
      );
    });
    // Skip passes over the login on the way in, so the only login is Lock's.
    await page.goto("/?app=hello&boot=skip");
    await inFrame(page, DESKTOP_UP);
    await expect(hello(page)).toBeVisible();

    await choose(page, "Lock");
    await expect(page.locator('[data-boot-stage="login"]')).toBeVisible();
    const card = page.getByRole("button", {
      name: `${profile.name} Click to log in`,
    });
    await expect(card).toBeFocused();
    await expect(page.locator("[data-desktop]")).toHaveCount(0);

    await card.click();
    await inFrame(page, DESKTOP_UP, 2000);
    await expect(hello(page)).toBeVisible();

    // Lock locked, so it pushed no notice.
    await page.locator("[data-clock]").click();
    const calendar = page.getByRole("dialog", {
      name: "Calendar and notifications",
    });
    await expect(calendar).toBeVisible();
    await expect(calendar).not.toContainText("Locking is not available.");
  });

  test("with showLogin off, Lock leaves the desktop up and lists the notice", async ({
    page,
  }) => {
    await page.goto("/?app=hello&boot=skip");
    await inFrame(page, DESKTOP_UP);
    await expect(hello(page)).toBeVisible();

    await choose(page, "Lock");
    // The clock is part of the desktop, so reaching it shows Lock did not lock.
    await page.locator("[data-clock]").click();
    await expect(
      page.getByRole("list", { name: "Notifications" }),
    ).toContainText("Locking is not available.");
    await expect(page.locator("[data-boot-stage]")).toHaveCount(0);
    await expect(hello(page)).toBeVisible();
  });
});
