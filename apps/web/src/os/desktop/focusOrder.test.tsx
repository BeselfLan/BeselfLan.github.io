import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Screen } from "@/os/screen/Screen";
import { focusedWindow, os, useOS } from "@/os/store";
import { WindowLayer } from "@/os/window/WindowLayer";
import {
  chromeOf,
  register,
  setupBrowser,
  teardownBrowser,
} from "../../../tests/unit/window/mountLayer";
import { Desktop } from "./Desktop";
import { focusInto } from "./focusOrder";
import { loadSearch } from "./topBarSearch";

// The desktop with two test windows, A and B (B opened last, so in front),
// whose content is buttons labelled "<id>-1", "<id>-2", and so on. jsdom never
// moves focus on Tab, so every move in these tests is the handler's: each
// press dispatches a keydown on the focused element, or on the body.

function content(id: string): ReactNode {
  if (id === "a" || id === "b") {
    return (
      <div>
        <button>{`${id}-1`}</button>
        <button>{`${id}-2`}</button>
      </div>
    );
  }
  if (id === "m") return <button>m-1</button>;
  if (id === "v") {
    // A video with native controls, last in its window. jsdom focuses only an
    // element with a tabindex, so it has one, as the browser's own is focusable.
    return (
      <div>
        <button>v-1</button>
        <video controls tabIndex={0} />
      </div>
    );
  }
  if (id === "x") {
    // What Tab must pass over: a disabled button, a negative tabindex, a box
    // that is not drawn, a hidden input, hidden and inert subtrees, before the
    // one real control. jsdom focuses inert elements, so only the filter keeps
    // x-inert out.
    return (
      <div>
        <button disabled>x-disabled</button>
        <button tabIndex={-1}>x-negative</button>
        <div style={{ display: "none" }}>
          <button>x-undrawn</button>
        </div>
        <input type="hidden" />
        <div hidden>
          <button>x-hidden</button>
        </div>
        <div inert>
          <button>x-inert</button>
        </div>
        <button>x-ok</button>
      </div>
    );
  }
  if (id === "r") {
    // A roving item: tabindex -1 and focused, as the Projects ring leaves one.
    return (
      <div>
        <button tabIndex={-1}>r-rove</button>
        <button>r-1</button>
        <button>r-2</button>
      </div>
    );
  }
  if (id === "f") {
    // A framed page after two controls (#196).
    return (
      <div>
        <button>f-1</button>
        <button>f-2</button>
        <iframe title="framed" />
      </div>
    );
  }
  // A framed page and nothing else.
  if (id === "g") return <iframe title="framed" />;
  return null;
}

function mount() {
  return render(
    <Screen>
      <Desktop>
        <WindowLayer chromeOf={chromeOf} renderContent={content} />
      </Desktop>
    </Screen>,
  );
}

function open(...ids: string[]) {
  act(() => {
    for (const id of ids) os.windows.openApp(id);
  });
}

function press(over: KeyboardEventInit = {}, target?: Element): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: "Tab",
    bubbles: true,
    cancelable: true,
    ...over,
  });
  act(() => {
    (target ?? document.activeElement ?? document.body).dispatchEvent(event);
  });
  return event;
}
const tab = () => press();
const shiftTab = () => press({ shiftKey: true });

const focusButton = (name: string) => {
  const button = screen.getByRole("button", { name, hidden: true });
  act(() => button.focus());
  return button;
};
const blurAll = () =>
  act(() => (document.activeElement as HTMLElement | null)?.blur());

const nameOf = (el: Element | null) =>
  el?.getAttribute("aria-label") ?? el?.textContent ?? "";

/** The group of an element: the bar, the dock, the card, a window's id, the toasts. */
function groupOf(el: Element | null): string {
  if (!el) return "none";
  if (el.closest("[data-topbar]")) return "topbar";
  if (el.closest("[data-dock]")) return "dock";
  if (el.closest("[data-toasts]")) return "toasts";
  if (el.closest("[data-app-grid]")) return "grid";
  if (el.closest("[data-start-here]")) return "starthere";
  const frame = el.closest("[data-window-id]");
  return frame ? frame.getAttribute("data-window-id")! : "outside";
}

/** Tabs from `from` until `stop` says so, and returns the groups visited. */
function walk(stop: (el: Element | null) => boolean, limit = 60): string[] {
  const seen: string[] = [];
  for (let i = 0; i < limit; i++) {
    // Each Tab that moved the focus is the handler's: the browser must not
    // also move it.
    expect(tab().defaultPrevented, `Tab ${i + 1}`).toBe(true);
    seen.push(groupOf(document.activeElement));
    if (stop(document.activeElement)) break;
  }
  return seen;
}
const collapse = (list: string[]) =>
  list.filter((g, i) => i === 0 || g !== list[i - 1]);

const isActivities = (el: Element | null) => nameOf(el) === "Activities";

beforeEach(() => {
  setupBrowser();
  sessionStorage.clear();
  register(
    { id: "a" },
    { id: "b" },
    { id: "m" },
    { id: "x" },
    { id: "r" },
    { id: "v" },
    { id: "f" },
    { id: "g", chrome: "none" },
  );
});
afterEach(() => {
  blurAll();
  teardownBrowser();
});

describe("useFocusOrder", () => {
  it("from nothing, Tab starts at the top bar, and Shift+Tab at the last control", () => {
    mount();
    open("a", "b");
    // Opening B moved focus into it: back to the body, for "from nothing".
    blurAll();
    act(() => void os.notifications.push({ title: "Heads up" }));
    expect(document.querySelector("[data-toast]")).not.toBeNull();
    expect(document.activeElement).toBe(document.body);

    const first = tab();
    expect(first.defaultPrevented).toBe(true);
    expect(nameOf(document.activeElement)).toBe("Activities");

    blurAll();
    const last = shiftTab();
    expect(last.defaultPrevented).toBe(true);
    // The last control of the order is the toast's, so [data-toasts] is in it.
    expect(nameOf(document.activeElement)).toBe("Hide Heads up");
    expect(groupOf(document.activeElement)).toBe("toasts");
  });

  it("walks the top bar, the dock, the Start here card, then the windows by z", () => {
    mount();
    open("a", "b");
    blurAll();
    expect(focusedWindow(useOS.getState())?.id).toBe("b");

    // The first Tab lands on Activities; the walk ends when it comes back.
    let presses = 0;
    const groups = walk((el) => ++presses > 1 && isActivities(el));
    // B is in front, so it comes first. The DOM has the windows before the
    // bar, and a z-ascending walk would give A before B.
    expect(collapse(groups)).toEqual([
      "topbar",
      "dock",
      "starthere",
      "b",
      "a",
      "topbar",
    ]);
  });

  describe("the search field (#175)", () => {
    const combobox = () => screen.getByRole("combobox", { name: "Search" });
    const clock = () => document.querySelector<HTMLElement>("[data-clock]")!;
    const chips = () =>
      screen
        .queryAllByRole("option", { hidden: true })
        .filter((o) => o.closest("[data-search-panel]"));
    // The first focus starts the real loader: land it inside act.
    const landed = () =>
      act(async () => {
        await loadSearch();
      });

    it("is the bar's second stop: Activities, the field, then the clock", async () => {
      mount();
      open("a");
      focusButton("Activities");

      tab();
      expect(document.activeElement).toBe(combobox());
      // The field is focused, so its chips are options in the DOM; none of them
      // takes the next Tab.
      expect(chips()).toHaveLength(4);
      tab();
      expect(document.activeElement).toBe(clock());
      await landed();
    });

    it("is reached backwards from the clock, and Activities before it", async () => {
      mount();
      open("a");
      act(() => clock().focus());

      shiftTab();
      expect(document.activeElement).toBe(combobox());
      shiftTab();
      expect(isActivities(document.activeElement)).toBe(true);
      await landed();
    });

    it("never lets a lap land on an option", async () => {
      mount();
      open("a");
      focusButton("Activities");
      let seenField = false;
      let seenOptions = 0;
      // Out of the bar, through the dock and the windows, and back.
      for (let i = 0; i < 60; i++) {
        tab();
        const el = document.activeElement;
        expect(el?.getAttribute("role"), `Tab ${i + 1}`).not.toBe("option");
        if (el === combobox()) {
          seenField = true;
          seenOptions = chips().length;
        }
        if (isActivities(el)) break;
      }
      expect(isActivities(document.activeElement)).toBe(true);
      expect(seenField).toBe(true);
      // The lap had options in the DOM while it passed the field.
      expect(seenOptions).toBe(4);
      await landed();
    });

    it("the phone bar: Activities, Search, the sheet's field while it is open, then the clock", async () => {
      // No window, so the bar is the whole walk's start and nothing moves focus.
      teardownBrowser();
      setupBrowser({ fullscreen: true });
      mount();
      const search = () =>
        screen.getByRole("button", { name: "Search", hidden: true });
      const sheet = () =>
        document.querySelector<HTMLElement>("[data-search-sheet]")!;
      expect(screen.queryByRole("combobox", { hidden: true })).toBeNull();

      focusButton("Activities");
      tab();
      expect(document.activeElement).toBe(search());

      // A tap opens the sheet with focus in its field, whose chips are options
      // in the DOM and not stops.
      fireEvent.click(search());
      expect(document.activeElement).toBe(combobox());
      expect(
        screen
          .getAllByRole("option", { hidden: true })
          .filter((o) => sheet().contains(o)),
      ).toHaveLength(4);
      expect(sheet().hidden).toBe(false);

      // Tab leaves for the clock, and the sheet closes behind it.
      tab();
      expect(document.activeElement).toBe(clock());
      expect(sheet().hidden).toBe(true);

      shiftTab();
      expect(document.activeElement).toBe(search());
      expect(sheet().hidden).toBe(true);
      await landed();
    });
  });

  it("walks backwards from the last control, window by window", () => {
    mount();
    open("a", "b");
    blurAll();
    const groups: string[] = [];
    for (let i = 0; i < 60; i++) {
      shiftTab();
      groups.push(groupOf(document.activeElement));
      if (isActivities(document.activeElement)) break;
    }
    // From the body: A's last control first, since B is in front and A is
    // after it; then B, the card, the dock, and the bar down to Activities.
    expect(collapse(groups)).toEqual(["a", "b", "starthere", "dock", "topbar"]);
    expect(isActivities(document.activeElement)).toBe(true);

    // Shift+Tab from the first control wraps to the last.
    shiftTab();
    expect(nameOf(document.activeElement)).toBe("a-2");
  });

  it("the Start here card comes after the dock, and leaves the walk once hidden", () => {
    mount();
    open("a", "b");
    blurAll();
    const stop = () =>
      document.activeElement?.getAttribute("data-start-here-row") ??
      nameOf(document.activeElement);

    // Forward from Show Applications, the last control of the dock: the four
    // rows, the three links, Hide, then the first control of B, the window in front.
    focusButton("Show Applications");
    const forward: string[] = [];
    for (let i = 0; i < 9; i++) {
      tab();
      forward.push(stop());
    }
    expect(forward.slice(0, 8)).toEqual([
      "projects",
      "skills",
      "experience",
      "about",
      "GitHub (opens in a new tab)",
      "LinkedIn (opens in a new tab)",
      "Email",
      "Hide Start here",
    ]);
    expect(groupOf(document.activeElement)).toBe("b");

    // Backward from there, the walk comes back to the card's last control.
    shiftTab();
    expect(stop()).toBe("Hide Start here");

    // Once hidden, a full walk has no stop on the card.
    const hide = screen.getByRole("button", { name: "Hide Start here" });
    fireEvent.click(hide, { detail: 1 });
    expect(document.querySelector("[data-start-here]")).toBeNull();
    blurAll();
    let presses = 0;
    const groups = walk((el) => ++presses > 1 && isActivities(el));
    expect(collapse(groups)).toEqual(["topbar", "dock", "b", "a", "topbar"]);
  });

  it("raises a window it enters, and the walk still ends", () => {
    mount();
    open("a", "b");
    // Tab on from Activities, through B, into A.
    focusButton("Activities");
    while (groupOf(document.activeElement) !== "a") tab();
    // Entering A made it the focused window.
    expect(focusedWindow(useOS.getState())?.id).toBe("a");
    expect(nameOf(document.activeElement)).toBe("Minimise");

    // On to A's last control. From there Tab goes to Activities, not back into
    // B, which a z order recomputed after the raise would put after A.
    while (nameOf(document.activeElement) !== "a-2") tab();
    tab();
    expect(nameOf(document.activeElement)).toBe("Activities");
    expect(groupOf(document.activeElement)).toBe("topbar");
  });

  it("skips what cannot take focus", () => {
    mount();
    open("m", "x");
    act(() => os.windows.minimizeWindow("m"));
    const names: string[] = [];
    walk((el) => {
      names.push(nameOf(el));
      return names.length > 1 && isActivities(el);
    });

    expect(names).toContain("x-ok");
    for (const never of [
      "m-1",
      "x-disabled",
      "x-negative",
      "x-undrawn",
      "x-hidden",
      "x-inert",
    ]) {
      expect(names, never).not.toContain(never);
    }
    // The control after the undrawn button is reached: the walk is not stuck.
    expect(names.indexOf("x-ok")).toBeGreaterThan(-1);
  });

  it("steps over a button that is in no box, and does not get stuck", () => {
    mount();
    open("x");
    // The filter cannot see CSS, so x-undrawn passes it; jsdom refuses to
    // focus it, and the walk tries the next control.
    const names: string[] = [];
    walk((el) => {
      names.push(nameOf(el));
      return names.includes("x-ok");
    });
    expect(names[names.length - 1]).toBe("x-ok");
    expect(names).not.toContain("x-undrawn");
  });

  it("goes to the next control from a roving item", () => {
    mount();
    open("r");
    const rove = focusButton("r-rove");
    expect(rove.tabIndex).toBe(-1);

    tab();
    // Not the top bar: the roving item is inside a window of the walk.
    expect(nameOf(document.activeElement)).toBe("r-1");
    focusButton("r-rove");
    shiftTab();
    expect(nameOf(document.activeElement)).toBe("Close");
  });

  it("restarts the walk from a control of a minimised window", () => {
    mount();
    open("m", "a");
    focusButton("m-1");
    act(() => os.windows.minimizeWindow("m"));
    // m-1 is still the active element, and is in no group of the walk.
    expect(document.activeElement?.textContent).toBe("m-1");
    tab();
    expect(nameOf(document.activeElement)).toBe("Activities");
  });

  it("keeps Tab inside the open App Grid", () => {
    mount();
    open("a");
    act(() => os.shell.setActivitiesOpen(true));
    const grid = document.querySelector("[data-app-grid]")!;
    const tiles = [
      ...grid.querySelectorAll<HTMLElement>("[data-app-grid-tile]"),
    ];
    expect(tiles.length).toBeGreaterThan(1);
    // The grid holds only its tiles (S4): its first control is the first tile,
    // which has focus on open.
    expect(grid.querySelector("input")).toBeNull();
    expect(document.activeElement).toBe(tiles[0]);
    const last = tiles[tiles.length - 1];

    act(() => last.focus());
    tab();
    expect(document.activeElement).toBe(tiles[0]);

    shiftTab();
    expect(document.activeElement).toBe(last);

    // From outside the grid, Tab goes to its first control.
    focusButton("Activities");
    tab();
    expect(document.activeElement).toBe(tiles[0]);
  });

  it("leaves other keys alone", () => {
    mount();
    open("a");
    const bar = focusButton("Activities");

    // Alt+Tab and Ctrl+Tab belong to the browser and the shortcuts.
    for (const over of [
      { altKey: true },
      { ctrlKey: true },
      { metaKey: true },
    ]) {
      const event = press(over);
      expect(event.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(bar);
    }

    // A Tab that something already handled.
    const handled = (e: Event) => e.preventDefault();
    bar.addEventListener("keydown", handled);
    press();
    bar.removeEventListener("keydown", handled);
    expect(document.activeElement).toBe(bar);

    // A menu or a popover handles its own Tab: the portal is not the desktop's.
    const inPortal = document.createElement("button");
    document.querySelector("[data-screen-portal]")!.append(inPortal);
    act(() => inPortal.focus());
    expect(press().defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(inPortal);

    // Nor is anything outside the screen.
    const outside = document.createElement("button");
    document.body.append(outside);
    act(() => outside.focus());
    expect(press().defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  describe("native media controls", () => {
    // The browser walks a <video controls>' own controls, which sit in a closed
    // shadow root: the page sees the <video> as the active element throughout,
    // sees no key there after the first Tab, and sees one focusin when focus
    // leaves, with the <video> as its relatedTarget. Open a (behind) and v (in
    // front); the browser then lands on Activities, which comes after the
    // windows in the DOM, and the desktop's order is what must win.
    const video = () => document.querySelector("video")!;

    function onVideo() {
      mount();
      open("a", "v");
      expect(focusedWindow(useOS.getState())?.id).toBe("v");
      act(() => video().focus());
      expect(document.activeElement).toBe(video());
    }
    // What the browser does when the Tab leaves the controls: a focusin on the
    // element it lands on, from the video. jsdom gives the same relatedTarget.
    const leaveTo = (name: string) => focusButton(name);
    const pointerDown = () =>
      act(() => {
        document.body.dispatchEvent(
          new Event("pointerdown", { bubbles: true }),
        );
      });

    it("leaves Tab on the video to the browser", () => {
      onVideo();
      const event = tab();
      expect(event.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(video());
      // Nor does Shift+Tab move it.
      const back = shiftTab();
      expect(back.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(video());
    });

    it("goes on to the next control in the desktop's order when focus leaves", () => {
      onVideo();
      tab();
      // The video is last in the front window, so the next control of the walk
      // is the first one of A, which is behind. The browser's own landing,
      // Activities, is not it.
      leaveTo("Activities");
      expect(groupOf(document.activeElement)).toBe("a");
      expect(nameOf(document.activeElement)).toBe("Minimise");
      expect(focusedWindow(useOS.getState())?.id).toBe("a");
    });

    it("waits for as long as the controls keep the focus", async () => {
      onVideo();
      tab();
      // Nothing the document sees happens while focus moves among the controls,
      // however long that takes: a timer that ends the wait would be too soon.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      leaveTo("Activities");
      expect(nameOf(document.activeElement)).toBe("Minimise");
    });

    it("goes back to the previous control with Shift+Tab", () => {
      onVideo();
      shiftTab();
      leaveTo("Activities");
      expect(nameOf(document.activeElement)).toBe("v-1");
    });

    it("ignores a focus that does not come from the video", () => {
      onVideo();
      tab();
      // A focusin from nowhere, or from another element, is not the way out.
      const activities = screen.getByRole("button", {
        name: "Activities",
        hidden: true,
      });
      act(() => {
        activities.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      });
      expect(document.activeElement).toBe(video());
      act(() => {
        activities.dispatchEvent(
          new FocusEvent("focusin", {
            bubbles: true,
            relatedTarget: screen.getByRole("button", {
              name: "v-1",
              hidden: true,
            }),
          }),
        );
      });
      expect(document.activeElement).toBe(video());
    });

    it("stops waiting at a click, which moves focus without Tab", () => {
      onVideo();
      tab();
      pointerDown();
      leaveTo("Activities");
      expect(nameOf(document.activeElement)).toBe("Activities");
      expect(focusedWindow(useOS.getState())?.id).toBe("v");
    });

    it("stops waiting at any key the document sees", () => {
      onVideo();
      tab();
      // Space on the video itself: focus is not in the controls any more.
      press({ key: " " }, video());
      leaveTo("Activities");
      expect(nameOf(document.activeElement)).toBe("Activities");
    });

    it("walks on from a video that took focus from the walk itself", () => {
      mount();
      open("a", "v");
      // Tab from v-1 lands on the video, as the walk does for any control, and
      // the next Tab is the browser's.
      focusButton("v-1");
      expect(tab().defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(video());
      expect(tab().defaultPrevented).toBe(false);
      leaveTo("Activities");
      expect(groupOf(document.activeElement)).toBe("a");
    });
  });

  it("stops on unmount", () => {
    // Every key and focus listener the desktop puts on the document comes off
    // again. The handler also checks its root, so a leaked listener would do
    // nothing visible after unmount: only the listener itself shows it.
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    const { unmount } = mount();
    const mine = added.mock.calls
      .filter(
        ([type]) =>
          type === "keydown" || type === "focusin" || type === "pointerdown",
      )
      .map(([, listener]) => listener);
    expect(mine.length).toBeGreaterThanOrEqual(3);
    unmount();
    for (const listener of mine) {
      expect(removed.mock.calls.some(([, l]) => l === listener)).toBe(true);
    }

    expect(document.activeElement).toBe(document.body);
    const event = tab();
    expect(event.defaultPrevented).toBe(false);
  });
});

describe("useFocusFollowsWindow", () => {
  // jsdom focuses what it is told to and nothing else, so every move here is the
  // hook's. A closed window's frame stays in the DOM, inert, while it exits
  // (stubFrames holds motion's frames), and jsdom leaves focus inside it.
  const close = (id: string) => act(() => void os.windows.closeWindow(id));
  const dockIcon = (id: string) =>
    document.querySelector(`[data-dock-app="${id}"]`);

  it("a new window takes focus", () => {
    mount();
    expect(document.activeElement).toBe(document.body);
    open("a");
    expect(groupOf(document.activeElement)).toBe("a");
  });

  it("opening over a window moves focus to the new one", () => {
    mount();
    open("a");
    focusButton("a-1");
    open("b");
    expect(groupOf(document.activeElement)).toBe("b");
  });

  it("a press inside a window leaves focus alone", () => {
    mount();
    open("b", "a");
    const first = focusButton("a-1");
    expect(focusedWindow(useOS.getState())?.id).toBe("a");

    // A press on the content of B, not on a button.
    const inside = document.querySelector(
      '[data-window-id="b"] [data-window-content] div',
    )!;
    expect(inside.closest("button")).toBeNull();
    fireEvent.pointerDown(inside);
    expect(focusedWindow(useOS.getState())?.id).toBe("b");
    expect(document.activeElement).toBe(first);
  });

  it("a restore takes focus", () => {
    mount();
    open("a");
    const bar = focusButton("Activities");
    act(() => os.windows.minimizeWindow("a"));
    expect(document.activeElement).toBe(bar);

    act(() => os.windows.restoreWindow("a"));
    expect(groupOf(document.activeElement)).toBe("a");
  });

  it("closing the focused window hands focus to the next", () => {
    mount();
    open("a", "b");
    focusButton("b-1");
    close("b");
    expect(focusedWindow(useOS.getState())?.id).toBe("a");
    expect(groupOf(document.activeElement)).toBe("a");
  });

  it("minimising from outside the windows leaves focus there", () => {
    mount();
    open("a", "b");
    const bar = focusButton("Activities");
    act(() => os.windows.minimizeWindow("b"));
    expect(focusedWindow(useOS.getState())?.id).toBe("a");
    expect(document.activeElement).toBe(bar);
  });

  it("minimising the window that holds focus hands it to the next", () => {
    mount();
    open("a", "b");
    focusButton("b-1");
    act(() => os.windows.minimizeWindow("b"));
    expect(groupOf(document.activeElement)).toBe("a");
  });

  it("the last window hands focus to its dock icon", () => {
    register({ id: "projects" });
    mount();
    open("projects");
    expect(groupOf(document.activeElement)).toBe("projects");

    close("projects");
    expect(useOS.getState().windows.items).toHaveLength(0);
    expect(dockIcon("projects")).not.toBeNull();
    expect(document.activeElement).toBe(dockIcon("projects"));
  });

  it("a press that empties the desktop leaves the dock alone", () => {
    register({ id: "projects" });
    mount();
    open("projects");
    const closeButton = screen.getByRole("button", {
      name: "Close",
      hidden: true,
    });
    fireEvent.pointerDown(closeButton);
    close("projects");
    // The dock's tooltip opens on any focus a press did not give: a click that
    // closed the last window must not pop it up.
    expect(document.activeElement).toBe(document.body);
  });

  it("a key then a press: the press decides", () => {
    register({ id: "projects" });
    mount();
    open("projects");
    act(
      () =>
        void document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })),
    );
    fireEvent.pointerDown(document.body);
    close("projects");
    expect(document.activeElement).toBe(document.body);
  });

  it("a press then a key: the key decides, and the dock icon gets focus", () => {
    register({ id: "projects" });
    mount();
    open("projects");
    fireEvent.pointerDown(document.body);
    fireEvent.keyDown(document.body, { key: "a" });
    close("projects");
    expect(document.activeElement).toBe(dockIcon("projects"));
  });

  it("a window with no dock icon blurs instead", () => {
    mount();
    open("a");
    focusButton("a-1");
    close("a");
    expect(document.activeElement).toBe(document.body);
  });

  it("a launch from the App Grid focuses the window", () => {
    register({ id: "hello" });
    mount();
    focusButton("Activities");
    act(() => os.shell.setActivitiesOpen(true));
    fireEvent.click(document.querySelector('[data-app-grid-tile="hello"]')!);
    expect(focusedWindow(useOS.getState())?.id).toBe("hello");
    expect(groupOf(document.activeElement)).toBe("hello");
  });

  it("a window open before the desktop mounts gets focus", () => {
    open("a");
    mount();
    expect(groupOf(document.activeElement)).toBe("a");
  });

  it("leaves a focus that is on the page's own control alone at mount", () => {
    open("a");
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    mount();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
});

describe("focusInto", () => {
  it("returns to the control that last had focus in the window", () => {
    mount();
    open("a", "b");
    focusButton("b-2");
    focusButton("Activities");
    expect(groupOf(document.activeElement)).toBe("topbar");

    act(() => focusInto("b"));
    expect(nameOf(document.activeElement)).toBe("b-2");
  });

  it("falls back to the window's first control, its Minimise button", () => {
    mount();
    open("a", "b");
    focusButton("Activities");
    act(() => focusInto("a"));
    expect(nameOf(document.activeElement)).toBe("Minimise");
    expect(groupOf(document.activeElement)).toBe("a");
  });

  it("leaves focus alone when it is already inside", () => {
    mount();
    open("a", "b");
    const second = focusButton("a-2");
    act(() => focusInto("a"));
    expect(document.activeElement).toBe(second);
  });

  it("blurs a window it cannot enter, so typing does not go to the old one", () => {
    register({ id: "c", chrome: "none" });
    mount();
    open("a", "c");
    focusButton("a-1");
    expect(groupOf(document.activeElement)).toBe("a");

    act(() => focusInto("c"));
    expect(document.activeElement).toBe(document.body);
  });

  it("returns to the last control of a window, never to its framed page", () => {
    mount();
    open("a", "f");
    focusButton("f-2");
    expect(tab().defaultPrevented).toBe(true);
    const framed = screen.getByTitle("framed");
    expect(document.activeElement).toBe(framed);
    // Chromium reports a frame that a script focused with a focusin; jsdom
    // does not.
    fireEvent.focusIn(framed);
    focusButton("Activities");

    act(() => focusInto("f"));
    expect(nameOf(document.activeElement)).toBe("f-2");
  });

  it("does not take a framed page as a window's first control", () => {
    mount();
    open("a");
    focusButton("a-1");
    open("g");
    expect(focusedWindow(useOS.getState())?.id).toBe("g");
    expect(document.activeElement).toBe(document.body);
  });

  it("does nothing for a window that is not there", () => {
    mount();
    open("a");
    const first = focusButton("a-1");
    act(() => focusInto("nope"));
    expect(document.activeElement).toBe(first);
  });
});
