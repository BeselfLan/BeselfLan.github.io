import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFramePresses, onFramePress } from "@/os/input/frames";
import { focusedWindow, os, useOS } from "@/os/store";
import type { WindowApp } from "@/os/store/windows";

// jsdom never tells the parent page about a press in a frame, so these tests
// focus the frame and dispatch the window's blur themselves; focusing a frame
// in jsdom fires no window event. jsdom's hasFocus() is false whenever the body
// is active, so it is stubbed. Its iframe.blur() does nothing, so the tests of
// the take-back watch the call.

const lookup = (id: string): WindowApp => ({
  id,
  name: id,
  window: { width: 400, height: 300 },
  capabilities: { maximize: false },
  singleton: true,
});

const shell = () => useOS.getState().shell;
const focusedId = () => focusedWindow(useOS.getState())?.id ?? null;

/** An element in the body, or in a stand-in for the frame of window `id`. */
function put<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  id?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (id === undefined) document.body.append(el);
  else {
    const frame = document.createElement("div");
    frame.dataset.windowId = id;
    frame.append(el);
    document.body.append(frame);
  }
  return el;
}

/** Window A behind B, with the calendar, the App Grid and a menu open. */
function twoWindows(): void {
  os.windows.openApp("a");
  os.windows.openApp("b");
  os.shell.setPopover("calendar");
  os.shell.setActivitiesOpen(true);
  os.shell.openContextMenu(1, 2, [{ id: "x", label: "x", onSelect: () => {} }]);
}

/** Moves focus to the body, which jsdom's iframe.blur() cannot. */
function toBody(): void {
  const button = put("button");
  button.focus();
  button.blur();
}

const blur = () => window.dispatchEvent(new FocusEvent("blur"));
const run = (ms = 0) => vi.advanceTimersByTime(ms);

let hasFocus: { mockReturnValue(value: boolean): unknown };
let uninstall: () => void;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  localStorage.clear();
  useOS.setState(useOS.getInitialState(), true);
  os.windows.setAppLookup(lookup);
  hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  uninstall = installFramePresses();
});
afterEach(() => {
  uninstall();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a press in a framed page", () => {
  it("raises its window and closes what is open", () => {
    twoWindows();
    expect(focusedId()).toBe("b");
    put("iframe", "a").focus();
    blur();
    run(0);
    expect(focusedId()).toBe("a");
    expect(shell().openPopover).toBeNull();
    expect(shell().contextMenu).toBeNull();
    expect(shell().activitiesOpen).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("changes nothing when the visitor leaves the tab", () => {
    twoWindows();
    put("iframe", "a").focus();
    hasFocus.mockReturnValue(false);
    const before = useOS.getState();
    blur();
    vi.runAllTimers();
    expect(useOS.getState()).toBe(before);
  });

  it("is noticed when the frame becomes active later, as in Firefox", () => {
    twoWindows();
    const frame = put("iframe", "a");
    hasFocus.mockReturnValue(false);
    blur();
    run(0);
    expect(focusedId()).toBe("b");
    frame.focus();
    hasFocus.mockReturnValue(true);
    run(49);
    expect(focusedId()).toBe("b");
    run(1);
    expect(focusedId()).toBe("a");
  });

  it("is looked for one last time at 200 ms, and not after", () => {
    twoWindows();
    const frame = put("iframe", "a");
    blur();
    run(199);
    expect(vi.getTimerCount()).toBe(1);
    frame.focus();
    run(1);
    expect(focusedId()).toBe("a");

    os.windows.focusWindow("b");
    toBody();
    blur();
    run(200);
    expect(vi.getTimerCount()).toBe(0);
    frame.focus();
    run(1000);
    expect(focusedId()).toBe("b");
  });

  it("is forgotten when the page has focus again before the check", () => {
    twoWindows();
    const frame = put("iframe", "a");
    blur();
    run(10);
    window.dispatchEvent(new FocusEvent("focus"));
    frame.focus();
    run(1000);
    expect(focusedId()).toBe("b");
    expect(shell().openPopover).toBe("calendar");
  });

  it.each([
    ["a button in a window", () => put("button", "a")],
    ["a frame outside any window", () => put("iframe")],
  ])("is not %s", (_name, make) => {
    twoWindows();
    make().focus();
    const before = useOS.getState();
    blur();
    vi.runAllTimers();
    expect(useOS.getState()).toBe(before);
    expect(shell().openPopover).toBe("calendar");
  });

  it("is not looked for after an element's own blur", () => {
    const input = put("input", "a");
    input.focus();
    input.blur();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("writes nothing for a window already in front with nothing open", () => {
    os.windows.openApp("a");
    put("iframe", "a").focus();
    const changed = vi.fn();
    const stop = useOS.subscribe(changed);
    blur();
    vi.runAllTimers();
    expect(changed).not.toHaveBeenCalled();
    stop();
  });
});

describe("onFramePress", () => {
  it("is called once for a press, with the window in front and nothing open", () => {
    os.windows.openApp("a");
    const heard = vi.fn();
    const stop = onFramePress(heard);
    put("iframe", "a").focus();
    blur();
    vi.runAllTimers();
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });

  it("is not called when the visitor leaves the tab", () => {
    os.windows.openApp("a");
    const heard = vi.fn();
    const stop = onFramePress(heard);
    hasFocus.mockReturnValue(false);
    put("iframe", "a").focus();
    blur();
    vi.runAllTimers();
    expect(heard).not.toHaveBeenCalled();
    stop();
  });

  it("is not called after its unsubscribe", () => {
    os.windows.openApp("a");
    const heard = vi.fn();
    onFramePress(heard)();
    put("iframe", "a").focus();
    blur();
    vi.runAllTimers();
    expect(heard).not.toHaveBeenCalled();
  });
});

describe("a press on the page", () => {
  it("takes the keyboard back from a frame", () => {
    const frame = put("iframe", "a");
    const other = put("div");
    frame.focus();
    expect(document.activeElement).toBe(frame);
    const taken = vi.spyOn(frame, "blur");
    // Stopped on its way, as a control that handles its own press does.
    other.addEventListener("pointerdown", (e) => e.stopPropagation());
    other.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(taken).toHaveBeenCalledTimes(1);
  });

  it("leaves the keyboard on a control", () => {
    const button = put("button", "a");
    button.focus();
    const taken = vi.spyOn(button, "blur");
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(taken).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);
  });

  it("cancels a check that is pending", () => {
    twoWindows();
    const frame = put("iframe", "a");
    blur();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    frame.focus();
    vi.runAllTimers();
    expect(focusedId()).toBe("b");
  });
});

describe("the uninstall", () => {
  it("removes the listeners and the pending checks", () => {
    twoWindows();
    const frame = put("iframe", "a");
    frame.focus();
    const taken = vi.spyOn(frame, "blur");
    blur();
    uninstall();
    expect(vi.getTimerCount()).toBe(0);
    blur();
    window.dispatchEvent(new FocusEvent("focus"));
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    vi.runAllTimers();
    expect(focusedId()).toBe("b");
    expect(taken).not.toHaveBeenCalled();
  });
});
