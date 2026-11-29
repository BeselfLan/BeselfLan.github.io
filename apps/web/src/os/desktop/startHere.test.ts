import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { os } from "@/os/store";
import {
  setupBrowser,
  teardownBrowser,
} from "../../../tests/unit/window/mountLayer";
import {
  hideStartHere,
  isStartHereHidden,
  openStartHereRow,
  START_HERE_HIDDEN_KEY,
  START_HERE_ROWS,
  START_HERE_TITLE,
  subscribeStartHere,
} from "./startHere";

// No DOM is mounted: the copy, the open calls and the flag are plain functions.
// The memory flag is module state, so the test that makes storage throw is the
// last one in this file, and no other file makes storage throw.

beforeEach(() => {
  setupBrowser();
  sessionStorage.clear();
});
afterEach(teardownBrowser);

describe("the copy", () => {
  it("is the three rows of D2, in order", () => {
    expect(START_HERE_TITLE).toBe("Start here");
    expect(
      START_HERE_ROWS.map((r) => [r.id, r.label, r.line, r.appId]),
    ).toEqual([
      ["skills", "Skills", "Languages, frameworks and tools I use", "skills"],
      ["experience", "Experience", "The roles I've held", "projects"],
      ["about", "About", "Who I am, my education and how to reach me", "about"],
    ]);
  });

  it("writes the apostrophe as a straight quote", () => {
    expect(START_HERE_ROWS[1].line).toContain("'");
    expect(START_HERE_ROWS[1].line).not.toContain("’");
  });
});

describe("opening a row", () => {
  it("calls openApp with the app, and the Experience chip for Experience", () => {
    const spy = vi.spyOn(os.windows, "openApp").mockReturnValue("x");
    for (const row of START_HERE_ROWS) openStartHereRow(row);
    expect(spy.mock.calls).toEqual([
      ["skills"],
      ["projects", { filter: "experience" }],
      ["about"],
    ]);
  });

  it("passes new args on every Experience click", () => {
    const spy = vi.spyOn(os.windows, "openApp").mockReturnValue("x");
    const experience = START_HERE_ROWS[1];
    openStartHereRow(experience);
    openStartHereRow(experience);
    const [first, second] = spy.mock.calls.map((call) => call[1]);
    expect(first).toEqual({ filter: "experience" });
    expect(second).toEqual({ filter: "experience" });
    expect(second).not.toBe(first);
  });

  it("passes no second argument for Skills and About", () => {
    const spy = vi.spyOn(os.windows, "openApp").mockReturnValue("x");
    openStartHereRow(START_HERE_ROWS[0]);
    openStartHereRow(START_HERE_ROWS[2]);
    expect(spy.mock.calls.map((call) => call.length)).toEqual([1, 1]);
  });
});

describe("the hidden flag", () => {
  it("is false until it is set, and reads only the value 1", () => {
    expect(isStartHereHidden()).toBe(false);
    sessionStorage.setItem(START_HERE_HIDDEN_KEY, "1");
    expect(isStartHereHidden()).toBe(true);
    sessionStorage.setItem(START_HERE_HIDDEN_KEY, "0");
    expect(isStartHereHidden()).toBe(false);
  });

  it("is kept under exactly beselfos:starthere-hidden", () => {
    expect(START_HERE_HIDDEN_KEY).toBe("beselfos:starthere-hidden");
    hideStartHere();
    expect(sessionStorage.getItem("beselfos:starthere-hidden")).toBe("1");
    expect(sessionStorage.length).toBe(1);
    expect(isStartHereHidden()).toBe(true);
  });

  it("does not use localStorage", () => {
    hideStartHere();
    expect(localStorage.getItem(START_HERE_HIDDEN_KEY)).toBeNull();
  });

  it("tells a subscriber once, and not after it unsubscribes", () => {
    const notify = vi.fn();
    const unsubscribe = subscribeStartHere(notify);
    hideStartHere();
    expect(notify).toHaveBeenCalledTimes(1);
    unsubscribe();
    hideStartHere();
    expect(notify).toHaveBeenCalledTimes(1);
  });
});

// Last in the file: hideStartHere() sets the memory flag for the whole file.
describe("when storage throws", () => {
  it("falls back to memory, and tells the subscribers", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const notify = vi.fn();
    const unsubscribe = subscribeStartHere(notify);

    expect(isStartHereHidden()).toBe(false);
    expect(() => hideStartHere()).not.toThrow();
    expect(isStartHereHidden()).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});
