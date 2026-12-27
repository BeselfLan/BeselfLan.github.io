import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { staticContent } from "@/content/static";
import type { RaceReport } from "./race";
import { SpeedCard } from "./SpeedCard";
import { fakeAppApi } from "../../../../tests/unit/helpers/appApi";

// jsdom has no Worker, so a fake one stands in, and the tests send its
// messages. The race itself is in race.test.ts and the e2e spec.

class FakeWorker {
  static made: FakeWorker[] = [];
  onmessage: ((e: MessageEvent<RaceReport>) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();
  constructor(readonly url: URL) {
    FakeWorker.made.push(this);
  }
  send(report: RaceReport) {
    act(() => this.onmessage?.({ data: report } as MessageEvent<RaceReport>));
  }
}

beforeEach(() => {
  FakeWorker.made = [];
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Makes the document say the page is hidden or shown. */
const page = (state: DocumentVisibilityState) =>
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);

const turn: RaceReport = {
  kind: "turn",
  original: { rows: 100, ms: 2000 },
  swapped: { rows: 200, ms: 2000 },
  target: 400,
};
const done: RaceReport = { ...turn, kind: "done", difference: 0.000004 };

const RESULT = "Swapped loops: 2.0x the work in the same time, on this device.";
const ANSWER = "Same answer, to within 0.00001";
const D5 =
  "In the C++ program this step gave 4.2x (24.0 s to 5.7 s, on a server). Compiler settings, SIMD and threads did the rest.";
const HINT = "The longer bar gets more math done in the same time.";
const HIDDEN = "Stopped because the page was hidden. Run it again.";
const FAILED = "The race could not run in this browser.";

function mount(reducedMotion: "always" | "never" = "never") {
  const { api, unsubscribe, setVisible } = fakeAppApi();
  const view = render(
    <MotionConfig reducedMotion={reducedMotion}>
      <SpeedCard api={api} />
    </MotionConfig>,
  );
  return {
    ...view,
    unsubscribe,
    setVisible: (v: boolean) => act(() => setVisible(v)),
  };
}

const button = () => screen.getByRole("button");
const press = () => fireEvent.click(button());
const status = () => screen.getByRole("status");
const bar = (container: HTMLElement, side: string) => {
  const root = container.querySelector(`[data-bar="${side}"]`)!;
  return {
    count: root.querySelector("[data-bar-count]")!.textContent,
    fill: root.querySelector<HTMLElement>("[data-bar-fill]")!,
  };
};

describe("before a press", () => {
  it("says what was done, and starts nothing", () => {
    mount();
    expect(
      screen.getByRole("heading", {
        name: "I made my GPT-2 program about 20x faster.",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "A 64-token run went from 13.4 s to 0.65 s on my laptop. It took several steps. Swapping two loops came first and helped most. Race that one step on your device.",
      ),
    ).toBeTruthy();
    expect(button().textContent).toBe("Race them");
    expect(screen.getByText("Takes about 5 seconds.")).toBeTruthy();
    expect(FakeWorker.made).toHaveLength(0);
    expect(status().textContent).toBe(HINT);
    expect(screen.queryByText(D5)).toBeNull();
  });

  it("names the size the cache figure was measured at", () => {
    mount();
    expect(
      screen.getByText(
        "A cache then made writing 48 tokens 12x faster: 2.1 to 25.8 tokens a second (on a server).",
      ),
    ).toBeTruthy();
  });

  it("links to the optimization report in a new tab", () => {
    mount();
    const link = screen.getByRole("link", {
      name: "Read the optimization report (opens in a new tab)",
    });
    expect(link.getAttribute("href")).toBe(
      "https://github.com/BeselfLan/GPT2-In-Cpp#optimization-report",
    );
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("keeps the code closed until it is asked for", () => {
    const { container } = mount();
    const code = container.querySelector("details")!;
    expect(code.open).toBe(false);
    expect(code.querySelector("summary")!.textContent).toBe(
      "Show the two loops",
    );
    expect(code.querySelectorAll("figure")).toHaveLength(2);
  });

  it("says whose the odd answers are, and what Claude generated", () => {
    mount();
    for (const sentence of [
      "Odd answers are GPT-2's own: my program's top predictions matched PyTorch's at all 20 test positions.",
      "Claude generated the server, the tokenizer and the code that picks each word.",
    ]) {
      expect(screen.getByText(sentence)).toBeTruthy();
    }
  });

  it("gives the same figures as the project's entry", () => {
    const { container } = mount();
    const entry = staticContent.entries().find((e) => e.id === "gpt2-cpp")!;
    const bullets = entry.bullets.join(" ");
    for (const figure of ["13.4 s", "0.65 s", "2.1", "25.8"]) {
      expect(container.textContent).toContain(figure);
      expect(bullets).toContain(figure);
    }
  });
});

describe("a race", () => {
  it("makes one worker, however often the button is pressed", () => {
    mount();
    press();
    press();
    expect(FakeWorker.made).toHaveLength(1);
    expect(String(FakeWorker.made[0].url)).toContain("race.worker");
    expect(button().textContent).toBe("Racing...");
    expect(button().getAttribute("aria-disabled")).toBe("true");
    expect(button().hasAttribute("disabled")).toBe(false);
  });

  it("makes one worker for two presses before the window redraws", () => {
    mount();
    const b = button();
    act(() => {
      b.click();
      b.click();
    });
    expect(FakeWorker.made).toHaveLength(1);
  });

  it("shows each report, then the three lines, and ends the worker", () => {
    const { container, unsubscribe } = mount();
    press();
    const [worker] = FakeWorker.made;
    worker.send(turn);
    expect(bar(container, "original").count).toBe("100 rows");
    expect(bar(container, "swapped").count).toBe("200 rows");
    expect(bar(container, "original").fill.style.width).toBe("25%");
    expect(bar(container, "swapped").fill.style.width).toBe("50%");
    expect(status().textContent).toBe(HINT);
    expect(worker.terminate).not.toHaveBeenCalled();

    worker.send(done);
    expect([...status().children].map((p) => p.textContent)).toEqual([
      RESULT,
      ANSWER,
      D5,
    ]);
    expect(worker.terminate).toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalled();

    expect(button().textContent).toBe("Race again");
    press();
    expect(FakeWorker.made).toHaveLength(2);
    expect(status().textContent).toBe(HINT);
    expect(bar(container, "swapped").count).toBe("0 rows");
  });

  it("is thrown away when the page is hidden", () => {
    const { container, setVisible, unsubscribe } = mount();
    press();
    const [worker] = FakeWorker.made;
    worker.send(turn);
    page("hidden");
    setVisible(false);
    expect(worker.terminate).toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalled();
    expect(status().textContent).toBe(HIDDEN);
    expect(bar(container, "swapped").count).toBe("0 rows");
    worker.send(done);
    expect(status().textContent).toBe(HIDDEN);
    page("visible");
    setVisible(true);
    press();
    expect(FakeWorker.made).toHaveLength(2);
  });

  it("is not touched by a hide after it ended", () => {
    const { setVisible } = mount();
    press();
    FakeWorker.made[0].send(done);
    page("hidden");
    setVisible(false);
    expect(status().textContent).toContain(RESULT);
  });

  // A closing window counts as not visible while the page is still shown.
  it("ends without a word when the window is closing", () => {
    const { setVisible, unsubscribe } = mount();
    press();
    page("visible");
    setVisible(false);
    expect(FakeWorker.made[0].terminate).toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalled();
    expect(status().textContent).not.toContain(HIDDEN);
  });

  // A minimised window stays mounted, so the button must be usable again.
  it("can run again after the window was minimised", () => {
    const { container, setVisible } = mount();
    press();
    FakeWorker.made[0].send(turn);
    page("visible");
    setVisible(false);
    setVisible(true);
    expect(button().textContent).toBe("Race them");
    expect(button().getAttribute("aria-disabled")).toBe("false");
    expect(bar(container, "swapped").count).toBe("0 rows");
    press();
    expect(FakeWorker.made).toHaveLength(2);
  });

  it("ends when the window closes", () => {
    const { unmount, unsubscribe } = mount();
    press();
    unmount();
    expect(FakeWorker.made[0].terminate).toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("says when the worker crashes, and can run again", () => {
    mount();
    press();
    act(() => FakeWorker.made[0].onerror?.());
    expect(status().textContent).toBe(FAILED);
    expect(FakeWorker.made[0].terminate).toHaveBeenCalled();
    expect(button().getAttribute("aria-disabled")).toBe("false");
    press();
    expect(FakeWorker.made).toHaveLength(2);
  });

  it("says when the worker cannot start", () => {
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("no workers here");
        }
      },
    );
    mount();
    press();
    expect(status().textContent).toBe(FAILED);
    expect(button().getAttribute("aria-disabled")).toBe("false");
    vi.stubGlobal("Worker", FakeWorker);
    press();
    expect(FakeWorker.made).toHaveLength(1);
  });
});

describe("reduced motion", () => {
  it.each([
    ["always", false],
    ["never", true],
  ] as const)("%s: the bars animate is %s", (mode, animates) => {
    const { container } = mount(mode);
    for (const side of ["original", "swapped"]) {
      expect(bar(container, side).fill.className.includes("transition")).toBe(
        animates,
      );
    }
  });
});
