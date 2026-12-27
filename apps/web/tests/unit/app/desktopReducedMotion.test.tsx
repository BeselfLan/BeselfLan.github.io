import { act, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppGrid } from "@/os/desktop/AppGrid";
import { Dock } from "@/os/desktop/Dock";
import { Notifications } from "@/os/desktop/Notifications";
import { SearchField } from "@/os/desktop/SearchField";
import { SearchSheet } from "@/os/desktop/SearchSheet";
import { os } from "@/os/store";
import type { Settings } from "@/os/store/settings";
import { setupBrowser, teardownBrowser } from "../window/mountLayer";

// The desktop asks useOsReducedMotion, so "system" follows the browser. A plain
// element stands in for the animated one and shows what it was asked to do:
// jsdom cannot time a fade.
vi.mock("motion/react-m", () => {
  const record = (tag: string) =>
    function Recorded({
      initial,
      animate,
      transition,
      ...rest
    }: Record<string, unknown> & ComponentProps<"div">) {
      return createElement(tag, {
        ...rest,
        "data-motion": JSON.stringify({ initial, animate, transition }),
      });
    };
  return { div: record("div"), nav: record("nav") };
});

beforeEach(() => {
  setupBrowser();
  // setupBrowser's stub never asks to reduce motion; this one only does that.
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("prefers-reduced-motion"),
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(teardownBrowser);

const asked = (selector: string) =>
  JSON.parse(
    document.querySelector(selector)!.getAttribute("data-motion")!,
  ) as { initial?: unknown; transition: { duration: number } };

/** "off" is the control: without it "no motion" would prove nothing. */
const CASES: [Settings["reducedMotion"], boolean][] = [
  ["system", true],
  ["off", false],
];

describe.each(CASES)("the setting %s, the system reducing", (setting, on) => {
  beforeEach(() => {
    act(() => os.settings.update({ reducedMotion: setting }));
  });

  it("the dock starts in place, or slides in", () => {
    render(<Dock />);
    expect(asked("[data-dock]").initial).toEqual(on ? false : { x: -64 });
  });

  it("the app grid fades in, or is just there", () => {
    render(<AppGrid />);
    act(() => os.shell.setActivitiesOpen(true));
    expect(asked("[data-app-grid] [data-motion]").initial).toEqual(
      on ? false : { opacity: 0 },
    );
  });

  it("a toast drops in, or is just there", () => {
    render(<Notifications />);
    act(() => void os.notifications.push({ title: "A" }));
    expect(asked("[data-toast]").initial).toEqual(
      on ? false : { opacity: 0, y: -8 },
    );
  });

  it("the phone's search sheet fades, or does not", async () => {
    render(<SearchSheet load={() => new Promise(() => {})} />);
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await act(async () => {});
    expect(asked("[data-search-sheet]").transition.duration).toBe(
      on ? 0 : 0.12,
    );
  });

  it("the search panel fades, or does not", async () => {
    render(<SearchField load={() => new Promise(() => {})} />);
    act(() => screen.getByRole("combobox").focus());
    await act(async () => {});
    expect(asked("[data-search-panel]").transition.duration).toBe(
      on ? 0 : 0.12,
    );
  });
});
