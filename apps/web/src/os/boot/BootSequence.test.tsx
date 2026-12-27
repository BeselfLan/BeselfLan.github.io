import { performance as nodePerformance } from "node:perf_hooks";
import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { os, useOS } from "@/os/store";
import {
  open,
  register,
  setupBrowser,
  teardownBrowser,
} from "../../../tests/unit/window/mountLayer";
import { LOCK_NOTICE, power } from "../desktop/power";
import { BootSequence } from "./BootSequence";
import { BOOTED_KEY } from "./mode";
import { REDUCED_QUERY } from "../store/reducedMotion";
import type { BootMarkDetail } from "./trace";
import {
  bootLogDuration,
  buildBootScript,
  END_HOLD_MS,
  HURRY_HOLD_MS,
  hurryTimes,
  type BootGroup,
  type BootLine,
} from "./bootScript";

// The component on its own, on fake setTimeout and clearTimeout only, so a
// flush in act moves one stage: each stage sets the next timer in an effect.
// buildBootScript is wrapped, not replaced, so a test reads the script that
// the component really built and never hand-builds the expected one.

vi.mock("./bootScript", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./bootScript")>();
  return { ...actual, buildBootScript: vi.fn(actual.buildBootScript) };
});

const boot = () => useOS.getState().boot;
const stage = () => boot().stage;
const root = () => document.querySelector<HTMLElement>("[data-boot-stage]");
const lineEls = () => document.querySelectorAll("[data-boot-line]");
const skipButton = () => screen.queryByRole("button", { name: "Skip" });

const walk = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

/** The script the component built last. */
function built(): BootLine[] {
  const results = vi.mocked(buildBootScript).mock.results;
  return results.at(-1)!.value as BootLine[];
}

/** When each line prints, in ms from the start of boot-log. */
function cumulative(script: readonly BootLine[]): number[] {
  let at = 0;
  return script.map((l) => (at += l.delayMs));
}

/** The one live region, found the way a screen reader would find it. */
function liveRegions(): Element[] {
  const r = root()!;
  return [r, ...r.querySelectorAll("*")].filter((el) => {
    const live = el.getAttribute("aria-live");
    return live !== null && live !== "off";
  });
}

// The press filter reads each event's timeStamp, which jsdom takes from
// Date.now() and the fake timers do not move. So every event here carries a
// time of the test's own: by default a second after the one before, which makes
// it a new press.
let stamp = 0;
const later = () => (stamp += 1000);

function send(target: Element | Window, event: Event, at: number): Event {
  Object.defineProperty(event, "timeStamp", { value: at });
  fireEvent(target as Element, event);
  return event;
}

/** A key press, a pointer press and the button's click, as they are heard. */
const press = {
  key: (at = later(), repeat = false) =>
    send(window, createEvent.keyDown(window, { key: " ", repeat }), at),
  pointer: (at = later()) =>
    send(document.body, createEvent.pointerDown(document.body), at),
  button: (at = later()) =>
    send(skipButton()!, createEvent.click(skipButton()!), at),
};

const STAGES_BEFORE_LOG = [
  ["lid-opening", 1000],
  ["power-on", 300],
  ["firmware", 500],
] as const;

/** Mount, then walk the three fixed stages in front of boot-log. */
function toBootLog(): void {
  for (const [name, ms] of STAGES_BEFORE_LOG) {
    expect(stage()).toBe(name);
    walk(ms);
  }
  expect(stage()).toBe("boot-log");
}

function toDesktop(): void {
  for (let i = 0; i < 12 && stage() !== "desktop"; i++)
    walk(boot().bootLogMs + 2000);
  expect(stage()).toBe("desktop");
}

beforeEach(() => {
  setupBrowser();
  // setupBrowser clears only localStorage, and jsdom keeps sessionStorage
  // across the tests in a file, so a flag written by one test would make the
  // next one a fast boot. The URL is reset for the same reason.
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.mocked(buildBootScript).mockClear();
  stamp = 0;
});
afterEach(() => {
  vi.useRealTimers();
  teardownBrowser();
});

describe("BootSequence", () => {
  it("starts a full boot on mount", () => {
    expect(stage()).toBe("off");
    render(<BootSequence />);
    expect(stage()).toBe("lid-opening");
    expect(boot().mode).toBe("full");
  });

  it("each stage lasts its 3.2 duration", () => {
    render(<BootSequence />);
    const logMs = boot().bootLogMs;
    // 11 to 14 s of lines, then the hold (ADR-0027).
    expect(logMs).toBeGreaterThanOrEqual(11_000 + END_HOLD_MS);
    expect(logMs).toBeLessThanOrEqual(14_000 + END_HOLD_MS);
    expect(logMs).toBe(bootLogDuration(built()));
    expect(logMs).toBe(
      built().reduce((total, l) => total + l.delayMs, 0) + END_HOLD_MS,
    );

    const walkOfStages = [
      ["lid-opening", 1000, "power-on"],
      ["power-on", 300, "firmware"],
      ["firmware", 500, "boot-log"],
      ["boot-log", logMs, "desktop-enter"],
      ["desktop-enter", 400, "desktop"],
    ] as const;
    for (const [name, ms, next] of walkOfStages) {
      expect(stage()).toBe(name);
      walk(ms - 1);
      expect(stage(), `${name} after ${ms - 1} ms`).toBe(name);
      walk(1);
      expect(stage(), `${name} after ${ms} ms`).toBe(next);
    }
    expect(stage()).toBe("desktop");
  });

  it("every boot supplies bootLogMs", () => {
    render(<BootSequence />);
    toDesktop();
    expect(vi.mocked(buildBootScript)).toHaveBeenCalledTimes(1);

    // As after a first boot in skip mode, which never built a length.
    act(() => {
      useOS.setState((s) => {
        s.boot.bootLogMs = 0;
      });
    });
    act(() => os.boot.restart());
    expect(stage()).toBe("restarting");
    expect(vi.mocked(buildBootScript)).toHaveBeenCalledTimes(2);
    const logMs = bootLogDuration(built());
    expect(logMs).toBeGreaterThan(0);
    expect(boot().bootLogMs).toBe(logMs);

    walk(600);
    expect(stage()).toBe("power-on");
    walk(300);
    expect(stage()).toBe("firmware");
    walk(500);
    expect(stage()).toBe("boot-log");
    expect(boot().bootLogMs).toBe(logMs);
    walk(logMs - 1);
    expect(stage()).toBe("boot-log");
    walk(1);
    expect(stage()).toBe("desktop-enter");
  });

  it("lines print over time", () => {
    render(<BootSequence />);
    toBootLog();
    const script = built();
    const at = cumulative(script);
    expect(lineEls()).toHaveLength(0);
    expect(boot().lineIndex).toBe(0);

    // Every instant a line prints, the last included: the stage does not end
    // there, it holds the finished log for END_HOLD_MS (ADR-0027).
    const instants = [...new Set(at)];
    let now = 0;
    let shown = 0;
    for (const t of instants) {
      if (t - now >= 1) {
        walk(t - now - 1);
        expect(lineEls(), `at ${t - 1} ms`).toHaveLength(shown);
        expect(boot().lineIndex).toBe(shown);
        walk(1);
      } else {
        walk(t - now);
      }
      now = t;
      shown = at.filter((x) => x <= t).length;
      expect(lineEls(), `at ${t} ms`).toHaveLength(shown);
      expect(boot().lineIndex, `at ${t} ms`).toBe(shown);
    }
    // The last line is on the screen and the stage is still the boot log.
    expect(shown).toBe(script.length);
    expect(stage()).toBe("boot-log");
    expect(lineEls()[script.length - 1].textContent).toMatch(
      /Reached target BeselfOS Desktop$/,
    );

    // The hold: the finished log stays for END_HOLD_MS, to the millisecond.
    walk(END_HOLD_MS - 1);
    expect(stage()).toBe("boot-log");
    expect(lineEls()).toHaveLength(script.length);
    walk(1);
    expect(stage()).toBe("desktop-enter");
    expect(lineEls()).toHaveLength(script.length);
    expect(boot().lineIndex).toBe(script.length);
    expect(lineEls()[script.length - 1].textContent).toMatch(
      /Reached target BeselfOS Desktop$/,
    );
  });

  it("Skip", () => {
    render(<BootSequence />);
    expect(skipButton()).toBeNull(); // lid-opening
    walk(1000);
    expect(stage()).toBe("power-on");
    expect(skipButton()).toBeNull();
    walk(300);
    expect(stage()).toBe("firmware");
    expect(skipButton()).not.toBeNull();
    walk(500);
    expect(stage()).toBe("boot-log");
    expect(skipButton()).not.toBeNull();

    const at = cumulative(built());
    walk(at[4]);
    const printed = lineEls().length;
    expect(printed).toBeGreaterThanOrEqual(5);
    expect(printed).toBeLessThan(built().length);

    // The first press speeds up, and the second skips (ADR-0029).
    press.button();
    expect(stage()).toBe("boot-log");
    press.button();
    expect(stage()).toBe("desktop-enter");
    expect(skipButton()).toBeNull();

    // The log stops where it was, while the stage fades.
    walk(300);
    expect(stage()).toBe("desktop-enter");
    expect(lineEls()).toHaveLength(printed);
    expect(boot().lineIndex).toBe(printed);
    walk(100);
    expect(stage()).toBe("desktop");
  });

  it("a line due before the cleanup does not print after the stage moved on", () => {
    render(<BootSequence />);
    toBootLog();
    const at = cumulative(built());
    walk(at[4]);
    const printed = boot().lineIndex;

    // One act: React does not run the effect cleanup between the skip and the
    // timers, so the line timers are still armed when they come due.
    act(() => {
      os.boot.skip();
      vi.advanceTimersByTime(at[9] - at[4]);
    });
    expect(stage()).toBe("desktop-enter");
    expect(boot().lineIndex).toBe(printed);
    expect(lineEls()).toHaveLength(printed);
  });

  it("Skip in firmware leaves an empty log to fade", () => {
    render(<BootSequence />);
    walk(1000);
    walk(300);
    expect(stage()).toBe("firmware");
    press.button();
    press.button();
    expect(stage()).toBe("desktop-enter");
    expect(lineEls()).toHaveLength(0);
    walk(400);
    expect(stage()).toBe("desktop");
  });

  it("one polite live region, holding the newest header", () => {
    render(<BootSequence />);
    // The region is there from the first render, with nothing in it.
    expect(liveRegions()).toHaveLength(1);
    const region = liveRegions()[0];
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toBe("");

    toBootLog();
    const script = built();
    const at = cumulative(script);
    const line = (pred: (l: BootLine) => boolean, nth = 1) => {
      const hits = script.flatMap((l, i) => (pred(l) ? [i] : []));
      return hits[nth - 1];
    };
    const inGroup = (group: BootGroup) => (l: BootLine) =>
      l.group === group && l.status === "ok";
    let now = 0;
    const printTo = (index: number) => {
      walk(at[index] - now);
      now = at[index];
    };
    const check = () => {
      expect(liveRegions()).toEqual([region]);
      expect(
        root()!.querySelectorAll(
          '[role="log"], [role="status"], [role="alert"]',
        ),
      ).toHaveLength(0);
    };

    // Only flavour lines so far: nothing to say.
    const firstHeader = line((l) => l.status === "header");
    expect(firstHeader).toBeGreaterThan(0);
    printTo(firstHeader - 1);
    expect(lineEls()).toHaveLength(firstHeader);
    expect(region.textContent).toBe("");
    check();

    // The header printing is what changes it, and it holds through its lines.
    printTo(firstHeader);
    expect(region.textContent).toBe("Loading my projects...");
    printTo(line(inGroup("projects")));
    expect(region.textContent).toBe("Loading my projects...");

    const languages = line(
      (l) => l.status === "header" && l.group === "languages",
    );
    printTo(languages - 1);
    expect(region.textContent).not.toBe("Loading languages...");
    printTo(languages);
    expect(region.textContent).toBe("Loading languages...");
    printTo(line(inGroup("languages"), 2));
    expect(region.textContent).toBe("Loading languages...");
    check();

    // It is the same element all the way, so the screen reader sees changes.
    expect(liveRegions()[0]).toBe(region);
    // The visual log carries no live attribute of its own.
    expect(
      document.querySelector("[data-boot-log]")?.hasAttribute("aria-live"),
    ).toBe(false);
  });

  it("keeps the region at every stage", () => {
    render(<BootSequence />);
    for (const [name, ms] of STAGES_BEFORE_LOG) {
      expect(stage()).toBe(name);
      expect(liveRegions()).toHaveLength(1);
      walk(ms);
    }
    walk(boot().bootLogMs);
    expect(stage()).toBe("desktop-enter");
    expect(liveRegions()).toHaveLength(1);
    // The last header is still there while the log fades.
    expect(liveRegions()[0].textContent).toBe("Loading hobbies...");
  });

  it("desktop-enter lets the pointer through", () => {
    render(<BootSequence />);
    toBootLog();
    expect(root()!.style.pointerEvents).not.toBe("none");
    walk(boot().bootLogMs);
    expect(stage()).toBe("desktop-enter");
    expect(root()!.style.pointerEvents).toBe("none");
    // Pointer events are inherited, so nothing inside may turn them back on.
    expect(root()!.querySelector('[class*="pointer-events-auto"]')).toBeNull();
  });

  it("durations come from the table", () => {
    render(<BootSequence />);
    walk(1000);
    expect(stage()).toBe("power-on");
    const layers = [...root()!.querySelectorAll<HTMLElement>("[aria-hidden]")];
    expect(layers.length).toBeGreaterThan(0);
    expect(layers.map((l) => l.style.animationDuration)).toEqual(
      layers.map(() => "300ms"),
    );

    walk(300);
    expect(stage()).toBe("firmware");
    const bar = root()!.querySelector<HTMLElement>("[data-boot-progress]");
    expect(bar?.style.animationDuration).toBe("500ms");
    expect(root()!.style.animationDuration).toBe("");

    walk(500);
    walk(boot().bootLogMs);
    expect(stage()).toBe("desktop-enter");
    expect(root()!.style.animationDuration).toBe("400ms");
  });

  it("the printed log is aria-hidden and the firmware screen is decoration", () => {
    render(<BootSequence />);
    walk(1000);
    walk(300);
    expect(
      root()!.querySelector("[data-boot-progress]")?.closest("[aria-hidden]"),
    ).not.toBeNull();
    walk(500);
    expect(
      document.querySelector("[data-boot-log]")?.getAttribute("aria-hidden"),
    ).toBe("true");
    // The root itself stays exposed: the Skip button and the region are in it.
    expect(root()!.hasAttribute("aria-hidden")).toBe(false);
    expect(skipButton()).not.toBeNull();
  });

  it("nothing on the desktop", () => {
    render(<BootSequence />);
    toDesktop();
    expect(root()).toBeNull();
    expect(skipButton()).toBeNull();
    expect(lineEls()).toHaveLength(0);
    expect(document.querySelector("[aria-live]")).toBeNull();
  });

  it("stops every timer when it unmounts", () => {
    const { unmount } = render(<BootSequence />);
    toBootLog();
    walk(500);
    const printed = boot().lineIndex;
    expect(printed).toBeGreaterThan(0);
    unmount();
    walk(10_000);
    expect(stage()).toBe("boot-log");
    expect(boot().lineIndex).toBe(printed);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("plays one boot under Strict Mode, whose effects run twice", () => {
    render(
      <StrictMode>
        <BootSequence />
      </StrictMode>,
    );
    expect(stage()).toBe("lid-opening");
    // The second build wins and bootLogMs follows it.
    expect(boot().bootLogMs).toBe(bootLogDuration(built()));
    toBootLog();
    walk(boot().bootLogMs - 1);
    expect(stage()).toBe("boot-log");
    walk(1);
    expect(stage()).toBe("desktop-enter");
    expect(lineEls()).toHaveLength(built().length);
    walk(400);
    expect(stage()).toBe("desktop");
  });
});

/** Mount, then walk lid-opening and power-on: each walk moves one stage. */
function toFirmware(): void {
  walk(1000);
  walk(300);
  expect(stage()).toBe("firmware");
}

/** Fast and skip boots have 0 ms stages, and each stage sets the next timer. */
function walkZero(until: string): void {
  for (let i = 0; i < 12 && stage() !== until; i++) walk(0);
  expect(stage()).toBe(until);
}

describe("skipping by any key or press", () => {
  it.each([
    ["a key", "firmware", press.key],
    ["a key", "boot-log", press.key],
    ["a press", "firmware", press.pointer],
    ["a press", "boot-log", press.pointer],
  ] as const)("%s in %s skips", (_, at, doPress) => {
    render(<BootSequence />);
    if (at === "firmware") {
      toFirmware();
    } else {
      toBootLog();
      walk(700);
    }
    expect(stage()).toBe(at);
    doPress();
    expect(stage()).toBe(at);
    expect(boot().hurried).toBe(true);
    doPress();
    expect(stage()).toBe("desktop-enter");
    walk(400);
    expect(stage()).toBe("desktop");
  });

  it("a key in boot-log stops the log where it was", () => {
    render(<BootSequence />);
    toBootLog();
    walk(cumulative(built())[4]);
    const printed = lineEls().length;
    expect(printed).toBeGreaterThan(0);
    press.key();
    press.key();
    walk(300);
    expect(lineEls()).toHaveLength(printed);
  });

  it("nothing else is listening", () => {
    const skip = vi.spyOn(os.boot, "skip");
    const hurry = vi.spyOn(os.boot, "hurry");
    const { unmount } = render(<BootSequence />);
    const heard = (name: string) => {
      press.key();
      press.pointer();
      expect(skip, `at ${name}`).not.toHaveBeenCalled();
      expect(hurry, `at ${name}`).not.toHaveBeenCalled();
    };
    heard("lid-opening");
    walk(1000);
    expect(stage()).toBe("power-on");
    heard("power-on");
    walk(300);
    walk(500);
    expect(stage()).toBe("boot-log");
    walk(boot().bootLogMs);
    expect(stage()).toBe("desktop-enter");
    heard("desktop-enter");
    walk(400);
    expect(stage()).toBe("desktop");
    heard("desktop");
    unmount();
    heard("unmount");
    skip.mockRestore();
    hurry.mockRestore();
  });

  it("stops listening once the skip has happened", () => {
    const skip = vi.spyOn(os.boot, "skip");
    const hurry = vi.spyOn(os.boot, "hurry");
    render(<BootSequence />);
    toFirmware();
    press.key();
    press.key();
    expect(skip).toHaveBeenCalledTimes(1);
    expect(stage()).toBe("desktop-enter");
    // The listener went with the stage: a further press is not heard.
    press.key();
    press.pointer();
    expect(skip).toHaveBeenCalledTimes(1);
    expect(hurry).toHaveBeenCalledTimes(1);
    skip.mockRestore();
    hurry.mockRestore();
  });

  it("does not stop a key's default action", () => {
    render(<BootSequence />);
    toFirmware();
    const reload = () =>
      new KeyboardEvent("keydown", {
        key: "r",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
    // Both presses: the one that speeds up and the one that skips.
    for (const expected of ["firmware", "desktop-enter"]) {
      const event = send(window, reload(), later());
      expect(event.defaultPrevented).toBe(false);
      expect(stage()).toBe(expected);
    }
  });

  it("the firmware screen promises the key", () => {
    render(<BootSequence />);
    walk(1000);
    expect(stage()).toBe("power-on");
    expect(screen.queryByText("Press any key to speed up")).toBeNull();
    walk(300);
    expect(stage()).toBe("firmware");
    expect(screen.getByText("Press any key to speed up")).toBeTruthy();
    walk(500);
    expect(stage()).toBe("boot-log");
    expect(screen.queryByText("Press any key to speed up")).toBeNull();
  });
});

describe("the first press speeds the boot up (ADR-0029)", () => {
  /** To boot-log with 5 lines printed. */
  function toLineFive(): number[] {
    render(<BootSequence />);
    toBootLog();
    const at = cumulative(built());
    walk(at[4]);
    expect(lineEls()).toHaveLength(5);
    return at;
  }

  /**
   * Walks a hurried log from `from` printed lines, checking that each line left
   * prints at its own time and not 1 ms before. Fake timers, like a browser,
   * drop the fraction of a delay.
   */
  function walkHurried(from: number): void {
    let now = 0;
    hurryTimes(built().length - from).forEach((time, i) => {
      const due = Math.floor(time);
      walk(due - now - 1);
      expect(lineEls(), `before line ${from + i + 1}`).toHaveLength(from + i);
      walk(1);
      expect(lineEls(), `at line ${from + i + 1}`).toHaveLength(from + i + 1);
      now = due;
    });
  }

  it("the lines left come one at a time, then a short hold and the fade", () => {
    toLineFive();
    press.key();
    expect(lineEls()).toHaveLength(5);
    walkHurried(5);
    walk(HURRY_HOLD_MS - 1);
    expect(stage()).toBe("boot-log");
    walk(1);
    expect(stage()).toBe("desktop-enter");
    expect(lineEls()).toHaveLength(built().length);
    walk(399);
    expect(stage()).toBe("desktop-enter");
    walk(1);
    expect(stage()).toBe("desktop");
  });

  it("a line about to print is not made to wait", () => {
    render(<BootSequence />);
    toBootLog();
    const at = cumulative(built());
    walk(at[5] - 10);
    expect(lineEls()).toHaveLength(5);
    press.key();
    walk(9);
    expect(lineEls()).toHaveLength(5);
    walk(1);
    expect(lineEls()).toHaveLength(6);
  });

  /** To the hold on the finished log, `into` ms after the last line. */
  function toHold(into: number): void {
    render(<BootSequence />);
    toBootLog();
    walk(cumulative(built()).at(-1)!);
    walk(into);
    expect(lineEls()).toHaveLength(built().length);
    expect(stage()).toBe("boot-log");
  }

  it("a press late in the hold does not make it longer", () => {
    toHold(END_HOLD_MS - 100);
    press.key();
    walk(99);
    expect(stage()).toBe("boot-log");
    walk(1);
    expect(stage()).toBe("desktop-enter");
  });

  // Both end timers come due in one act, so React clears neither in between. A
  // second advance() would cut the fade.
  it.each([
    ["the fast end comes first", 0, END_HOLD_MS],
    ["the stage's own end comes first", END_HOLD_MS - 100, 300],
  ])("advances once when %s", (_, into, ms) => {
    toHold(into);
    press.key();
    walk(ms);
    expect(stage()).toBe("desktop-enter");
  });

  it("a press on the logo finishes the logo, then the log is fast", () => {
    render(<BootSequence />);
    toFirmware();
    press.key();
    expect(screen.getByText("Press again to skip")).toBeTruthy();
    walk(499);
    expect(stage()).toBe("firmware");
    walk(1);
    expect(stage()).toBe("boot-log");
    expect(lineEls()).toHaveLength(0);
    walkHurried(0);
    walk(HURRY_HOLD_MS);
    expect(stage()).toBe("desktop-enter");
  });

  it("a lone click on the button speeds the boot up", () => {
    toLineFive();
    press.button();
    expect(stage()).toBe("boot-log");
    expect(boot().hurried).toBe(true);
    walk(100);
    expect(lineEls().length).toBeGreaterThan(6);
  });

  it.each([
    ["a click", 0],
    ["a slow click", 600],
  ])("%s is one press, not two", (_, heldMs) => {
    toLineFive();
    const button = skipButton()!;
    send(button, createEvent.pointerDown(button), 5000);
    send(button, createEvent.pointerUp(button), 5000 + heldMs);
    press.button(5000 + heldMs);
    expect(stage()).toBe("boot-log");
    expect(boot().hurried).toBe(true);
  });

  it("a held key is one press", () => {
    toLineFive();
    press.key(5000);
    press.key(6000, true);
    press.key(7000, true);
    expect(stage()).toBe("boot-log");
    expect(boot().hurried).toBe(true);
  });

  it("the live region says only the last header, once", () => {
    render(<BootSequence />);
    toBootLog();
    const script = built();
    walk(cumulative(script)[script.findIndex((l) => l.group === "projects")]);
    const region = liveRegions()[0];
    const said = [region.textContent];
    const listen = () => {
      if (region.textContent !== said.at(-1)) said.push(region.textContent);
    };
    press.key();
    listen();
    for (let t = 0; t < 600; t += 10) {
      walk(10);
      listen();
    }
    press.key();
    listen();
    expect(stage()).toBe("desktop-enter");
    expect(lineEls().length).toBeLessThan(script.length);
    expect(said).toEqual(["Loading my projects...", "Loading hobbies..."]);
  });

  it("with reduced motion one press goes to the desktop", () => {
    os.settings.update({ reducedMotion: "on" });
    window.history.replaceState(null, "", "/?boot=full");
    render(<BootSequence />);
    toFirmware();
    expect(screen.getByText("Press any key to skip")).toBeTruthy();
    walk(500);
    walk(700);
    press.key();
    expect(stage()).toBe("desktop-enter");
    expect(boot().hurried).toBe(false);
  });

  it("a Restart after a hurried boot is not hurried", () => {
    toLineFive();
    press.key();
    toDesktop();
    act(() => os.boot.restart());
    walk(600);
    walk(300);
    walk(500);
    expect(stage()).toBe("boot-log");
    const at = cumulative(built());
    walk(at[4]);
    expect(lineEls()).toHaveLength(5);
    walk(boot().bootLogMs - at[4] - 1);
    expect(stage()).toBe("boot-log");
    walk(1);
    expect(stage()).toBe("desktop-enter");
  });

  it("presses work in the boot after a Restart", () => {
    render(<BootSequence />);
    toDesktop();
    act(() => os.boot.restart());
    walk(600);
    walk(300);
    walk(500);
    expect(stage()).toBe("boot-log");
    press.key();
    expect(boot().hurried).toBe(true);
    press.key();
    expect(stage()).toBe("desktop-enter");
  });

  it("a hurried log still stops at the login card", () => {
    os.settings.update({ showLogin: true });
    toLineFive();
    press.key();
    walk(1200 + HURRY_HOLD_MS);
    expect(stage()).toBe("login");
    walk(60_000);
    expect(stage()).toBe("login");
  });

  it("a press in a fast boot draws no line", () => {
    window.history.replaceState(null, "", "/?boot=fast");
    render(<BootSequence />);
    walkZero("firmware");
    press.key();
    expect(boot().hurried).toBe(true);
    walkZero("desktop-enter");
    expect(lineEls()).toHaveLength(0);
    walk(399);
    expect(lineEls()).toHaveLength(0);
    walk(1);
    expect(stage()).toBe("desktop");
  });

  it("stops every timer when a hurried boot unmounts", () => {
    const { unmount } = render(<BootSequence />);
    toBootLog();
    press.key();
    walk(100);
    const printed = boot().lineIndex;
    expect(printed).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    walk(10_000);
    expect(stage()).toBe("boot-log");
    expect(boot().lineIndex).toBe(printed);
  });
});

describe("the mode a load picks", () => {
  it("?boot=skip lands on the desktop at once", () => {
    window.history.replaceState(null, "", "/?boot=skip");
    render(<BootSequence />);
    expect(boot().mode).toBe("skip");
    walkZero("desktop");
    expect(root()).toBeNull();
  });

  it("?boot=fast fades from black", () => {
    window.history.replaceState(null, "", "/?boot=fast");
    render(<BootSequence />);
    expect(boot().mode).toBe("fast");
    walkZero("desktop-enter");
    // Fails without the guard on the last line: the stage would draw the whole
    // log it skipped, and fade that out.
    expect(lineEls()).toHaveLength(0);
    expect(boot().lineIndex).toBe(0);
    expect(root()!.style.animationDuration).toBe("400ms");
    walk(399);
    expect(stage()).toBe("desktop-enter");
    expect(lineEls()).toHaveLength(0);
    walk(1);
    expect(stage()).toBe("desktop");
  });

  it("a deep link boots fast", () => {
    window.history.replaceState(null, "", "/?app=hello");
    render(<BootSequence />);
    expect(boot().mode).toBe("fast");
  });

  it("?boot=full beats a deep link and the session flag", () => {
    sessionStorage.setItem(BOOTED_KEY, "1");
    window.history.replaceState(null, "", "/?app=hello&boot=full");
    render(<BootSequence />);
    expect(boot().mode).toBe("full");
    expect(stage()).toBe("lid-opening");
    walk(999);
    expect(stage()).toBe("lid-opening");
  });

  it("the session flag is written at the desktop", () => {
    render(<BootSequence />);
    expect(sessionStorage.getItem(BOOTED_KEY)).toBeNull();
    toBootLog();
    walk(boot().bootLogMs);
    expect(stage()).toBe("desktop-enter");
    expect(sessionStorage.getItem(BOOTED_KEY)).toBeNull();
    walk(400);
    expect(stage()).toBe("desktop");
    expect(sessionStorage.getItem(BOOTED_KEY)).toBe("1");
  });

  it("a second load in the session is fast", () => {
    const first = render(<BootSequence />);
    expect(boot().mode).toBe("full");
    toDesktop();
    expect(sessionStorage.getItem(BOOTED_KEY)).toBe("1");
    first.unmount();

    act(() => {
      useOS.setState(useOS.getInitialState(), true);
    });
    render(<BootSequence />);
    expect(stage()).toBe("lid-opening");
    expect(boot().mode).toBe("fast");
    walkZero("desktop-enter");
    walk(400);
    expect(stage()).toBe("desktop");
  });

  it("a skip boot also writes the flag", () => {
    window.history.replaceState(null, "", "/?boot=skip");
    render(<BootSequence />);
    walkZero("desktop");
    expect(sessionStorage.getItem(BOOTED_KEY)).toBe("1");
  });

  it("a restart replays the full boot, not the mode the load picked", () => {
    window.history.replaceState(null, "", "/?boot=fast");
    render(<BootSequence />);
    walkZero("desktop-enter");
    walk(400);
    expect(boot().mode).toBe("fast");
    act(() => os.boot.restart());
    expect(boot().mode).toBe("full");
    expect(stage()).toBe("restarting");
  });
});

describe("reduced motion", () => {
  const toPowerOn = () => {
    // Forced full, so the 300 ms stage is there to look at.
    window.history.replaceState(null, "", "/?boot=full");
    render(<BootSequence />);
    walk(1000);
    expect(stage()).toBe("power-on");
  };
  const glow = () => document.querySelector(".boot-glow");
  const scanlines = () => document.querySelector(".boot-scanlines");
  const stubSystemReduces = () =>
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q === REDUCED_QUERY,
      addEventListener() {},
      removeEventListener() {},
    }));

  it("the default draws the animated glow and the scanlines", () => {
    toPowerOn();
    expect(glow()?.classList.contains("boot-glow-animated")).toBe(true);
    expect(scanlines()).not.toBeNull();
  });

  it("reduced motion draws no scanlines", () => {
    os.settings.update({ reducedMotion: "on" });
    toPowerOn();
    expect(scanlines()).toBeNull();
    expect(glow()).not.toBeNull();
    expect(glow()!.classList.contains("boot-glow-animated")).toBe(false);
  });

  it("follows the system query while the setting is 'system'", () => {
    stubSystemReduces();
    toPowerOn();
    expect(scanlines()).toBeNull();
    expect(glow()!.classList.contains("boot-glow-animated")).toBe(false);
  });

  it("'off' plays the effects even when the system asks for less", () => {
    stubSystemReduces();
    os.settings.update({ reducedMotion: "off" });
    toPowerOn();
    expect(scanlines()).not.toBeNull();
    expect(glow()!.classList.contains("boot-glow-animated")).toBe(true);
  });

  it("reduced motion on load is a fast boot", () => {
    os.settings.update({ reducedMotion: "on" });
    render(<BootSequence />);
    expect(boot().mode).toBe("fast");
  });

  it("keeps the firmware bar and the fade", () => {
    os.settings.update({ reducedMotion: "on" });
    window.history.replaceState(null, "", "/?boot=full");
    render(<BootSequence />);
    toFirmware();
    expect(document.querySelector("[data-boot-progress]")).not.toBeNull();
    walk(500);
    walk(boot().bootLogMs);
    expect(stage()).toBe("desktop-enter");
    expect(root()!.style.animationDuration).toBe("400ms");
  });
});

const shutdownLines = () =>
  [...document.querySelectorAll<HTMLElement>("[data-shutdown-line]")].map(
    (el) => ({ text: el.textContent, delay: el.style.animationDelay }),
  );

describe("the shutdown and restart screens", () => {
  it("Power Off prints three lines over the 600 ms stage", () => {
    render(<BootSequence />);
    toDesktop();
    act(() => os.boot.shutdown());
    expect(stage()).toBe("shutting-down");
    expect(shutdownLines()).toEqual([
      { text: "[  OK  ] Stopped apps", delay: "0ms" },
      { text: "[  OK  ] Unmounted /home/beself", delay: "200ms" },
      { text: "reboot: Power down", delay: "400ms" },
    ]);
    // Decoration: the one live region stays the only one.
    expect(
      document
        .querySelector("[data-shutdown-log]")
        ?.getAttribute("aria-hidden"),
    ).toBe("true");
    expect(liveRegions()).toHaveLength(1);

    walk(599);
    expect(stage()).toBe("shutting-down");
    walk(1);
    expect(stage()).toBe("off");
    expect(shutdownLines()).toHaveLength(0);
  });

  it("Restart ends in the reboot line, then plays the full boot", () => {
    render(<BootSequence />);
    toDesktop();
    act(() => os.boot.restart());
    expect(stage()).toBe("restarting");
    const lines = shutdownLines();
    expect(lines.map((l) => l.text)).toEqual([
      "[  OK  ] Stopped apps",
      "[  OK  ] Unmounted /home/beself",
      "reboot: Restarting system",
    ]);
    expect(lines.map((l) => l.delay)).toEqual(["0ms", "200ms", "400ms"]);
    walk(600);
    expect(stage()).toBe("power-on");
    expect(shutdownLines()).toHaveLength(0);
  });

  it("the shutdown covers the desktop at once, with no fade", () => {
    render(<BootSequence />);
    toDesktop();
    act(() => os.boot.shutdown());
    expect(root()?.getAttribute("data-boot-stage")).toBe("shutting-down");
    expect(root()!.className).not.toContain("boot-fade-out");
    expect(root()!.style.pointerEvents).not.toBe("none");
  });
});

describe("the login stage", () => {
  const toLogin = () => {
    render(<BootSequence />);
    toBootLog();
    walk(boot().bootLogMs);
    expect(stage()).toBe("login");
  };

  it("with showLogin on, login waits for a click", () => {
    os.settings.update({ showLogin: true });
    toLogin();
    walk(60_000);
    expect(stage()).toBe("login");
    press.key();
    press.pointer();
    fireEvent.keyDown(window, { key: "Enter" });
    expect(stage()).toBe("login");

    const card = screen.getByRole("button", { name: /Click to log in$/ });
    expect(document.activeElement).toBe(card);
    expect(skipButton()).toBeNull();

    fireEvent.click(card);
    expect(stage()).toBe("desktop-enter");
    // The log behind the card is gone, so the fade starts from black.
    expect(lineEls()).toHaveLength(0);
    expect(boot().lineIndex).toBe(0);
    walk(400);
    expect(stage()).toBe("desktop");
  });

  it("fast mode stops at the login too", () => {
    os.settings.update({ showLogin: true });
    window.history.replaceState(null, "", "/?boot=fast");
    render(<BootSequence />);
    walkZero("login");
    walk(10_000);
    expect(stage()).toBe("login");
  });

  it("skip mode passes over it", () => {
    os.settings.update({ showLogin: true });
    window.history.replaceState(null, "", "/?boot=skip");
    render(<BootSequence />);
    walkZero("desktop");
  });

  it("is off by default", () => {
    render(<BootSequence />);
    const seen = new Set<string>([stage()]);
    for (let i = 0; i < 12 && stage() !== "desktop"; i++) {
      walk(boot().bootLogMs + 2000);
      seen.add(stage());
    }
    expect(stage()).toBe("desktop");
    expect(seen.has("login")).toBe(false);
  });

  // Lock (plan 4.2) on the real table, through the System menu's own action.
  const loginCard = () =>
    screen.getByRole("button", { name: /Click to log in$/ });
  const windowItems = () => useOS.getState().windows.items;
  const notices = () => useOS.getState().notifications.items;

  /** A full boot with the login off, one window, then Lock with the login on. */
  function lockFromDesktop() {
    render(<BootSequence />);
    toDesktop();
    // The full boot printed the log, so the card must clear the index for
    // the fade out to start from black.
    expect(boot().lineIndex).toBeGreaterThan(0);
    register({ id: "notes" });
    open("notes");
    const before = windowItems();
    expect(before).toHaveLength(1);
    act(() => {
      os.settings.update({ showLogin: true });
    });
    act(() => {
      power.lock();
    });
    return before;
  }

  it("Lock from the desktop shows the login card and waits", () => {
    const before = lockFromDesktop();
    expect(stage()).toBe("login");
    expect(root()?.getAttribute("data-boot-stage")).toBe("login");
    expect(notices()).toEqual([]);
    expect(document.activeElement).toBe(loginCard());
    expect(skipButton()).toBeNull();

    walk(60_000);
    press.key();
    press.pointer();
    expect(stage()).toBe("login");
    expect(windowItems()).toEqual(before);
  });

  it("the card brings the desktop back", () => {
    const before = lockFromDesktop();
    fireEvent.click(loginCard());
    expect(stage()).toBe("desktop-enter");
    expect(boot().lineIndex).toBe(0);
    expect(lineEls()).toHaveLength(0);
    walk(400);
    expect(stage()).toBe("desktop");
    expect(windowItems()).toEqual(before);
  });

  it("with showLogin off, Lock only pushes the notice", () => {
    render(<BootSequence />);
    toDesktop();
    // The default, written out as the precondition, not as a seed.
    expect(useOS.getState().settings.showLogin).toBe(false);
    register({ id: "notes" });
    open("notes");
    const before = windowItems();
    act(() => {
      power.lock();
    });
    expect(notices()).toEqual([expect.objectContaining(LOCK_NOTICE)]);
    expect(stage()).toBe("desktop");
    expect(root()).toBeNull();
    // Lock did not lock, so it leaves the visitor's windows alone.
    expect(windowItems()).toEqual(before);
  });
});

describe("boot marks (#124)", () => {
  // jsdom's `performance` has no User Timing, so these tests use Node's, which
  // the files of a worker share: clear it. teardownBrowser() undoes the stub.
  beforeEach(() => {
    vi.stubGlobal("performance", nodePerformance);
    performance.clearMarks();
  });

  interface Row {
    name: string;
    stage: string;
    mode: string;
    ms: number | null;
  }

  // The literal prefix, on purpose: renaming BOOT_MARK fails here first, which
  // is the reminder to update boot.spec.ts, which reads the same names.
  const row = (stage: string, mode: string, ms: number | null): Row => ({
    name: `beselfos:boot:${stage}`,
    stage,
    mode,
    ms,
  });

  /** The marks of the newest boot: from its last `lid-opening` on. */
  function marks(): Row[] {
    const all = performance
      .getEntriesByType("mark")
      .filter((m) => m.name.startsWith("beselfos:boot:"))
      .map((m) => ({
        name: m.name,
        ...((m as PerformanceMark).detail as BootMarkDetail),
      }));
    const first = all.findLastIndex((m) => m.stage === "lid-opening");
    if (first < 0) throw new Error("no lid-opening mark");
    return all.slice(first);
  }

  it("a full boot marks each stage with the ms its clock scheduled", () => {
    render(<BootSequence />);
    toDesktop();
    expect(marks()).toEqual([
      row("lid-opening", "full", 1000),
      row("power-on", "full", 300),
      row("firmware", "full", 500),
      row("boot-log", "full", boot().bootLogMs),
      row("desktop-enter", "full", 400),
      row("desktop", "full", null),
    ]);
    // The bounds that boot.spec.ts holds the total to (ADR-0027): 2200 ms of
    // fixed stages, 11 to 14 s of lines, and the 1500 ms hold.
    const scheduled = marks().reduce((sum, m) => sum + (m.ms ?? 0), 0);
    expect(scheduled).toBeGreaterThanOrEqual(14_700);
    expect(scheduled).toBeLessThanOrEqual(17_700);
  });

  it.each(["firmware", "boot-log"] as const)(
    "a boot hurried in %s marks each stage once",
    (at) => {
      render(<BootSequence />);
      toFirmware();
      if (at === "boot-log") walk(500);
      press.key();
      toDesktop();
      expect(marks().map((m) => m.stage)).toEqual([
        "lid-opening",
        "power-on",
        "firmware",
        "boot-log",
        "desktop-enter",
        "desktop",
      ]);
    },
  );

  it("a fast boot marks 0 for every boot stage and 400 for desktop-enter", () => {
    window.history.replaceState(null, "", "/?boot=fast");
    render(<BootSequence />);
    walkZero("desktop-enter");
    walk(400);
    expect(marks()).toEqual([
      row("lid-opening", "fast", 0),
      row("power-on", "fast", 0),
      row("firmware", "fast", 0),
      row("boot-log", "fast", 0),
      row("desktop-enter", "fast", 400),
      row("desktop", "fast", null),
    ]);
  });

  it("a skip boot marks 0 for every stage, with no hold", () => {
    window.history.replaceState(null, "", "/?boot=skip");
    render(<BootSequence />);
    // The script still gets its length, and that length carries the hold.
    expect(boot().bootLogMs).toBeGreaterThan(END_HOLD_MS);
    walkZero("desktop");
    expect(marks()).toEqual([
      row("lid-opening", "skip", 0),
      row("power-on", "skip", 0),
      row("firmware", "skip", 0),
      row("boot-log", "skip", 0),
      row("desktop-enter", "skip", 0),
      row("desktop", "skip", null),
    ]);
  });

  it("marks only in an effect: a server render marks nothing", () => {
    renderToString(<BootSequence />);
    expect(
      performance
        .getEntriesByType("mark")
        .filter((m) => m.name.startsWith("beselfos:boot:")),
    ).toEqual([]);
  });

  it("a mark that throws does not stop the boot", () => {
    const mark = vi.spyOn(performance, "mark").mockImplementation(() => {
      throw new Error("no User Timing here");
    });
    try {
      render(<BootSequence />);
      toDesktop();
      expect(mark).toHaveBeenCalled();
      expect(stage()).toBe("desktop");
    } finally {
      mark.mockRestore();
    }
  });
});
