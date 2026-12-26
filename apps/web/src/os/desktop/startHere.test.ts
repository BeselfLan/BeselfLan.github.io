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
  startHereLinks,
  subscribeStartHere,
} from "./startHere";

// No DOM is mounted: the copy, the open calls and the flag are plain functions.
// The memory flag is module state, so the test that makes storage throw is the
// last one in this file, and no other file makes storage throw.

const byId = (id: string) => START_HERE_ROWS.find((r) => r.id === id)!;

beforeEach(() => {
  setupBrowser();
  sessionStorage.clear();
});
afterEach(teardownBrowser);

describe("the copy", () => {
  it("is the four rows, in order", () => {
    expect(START_HERE_TITLE).toBe("Start here");
    expect(
      START_HERE_ROWS.map((r) => [r.id, r.label, r.line, r.appId]),
    ).toEqual([
      [
        "projects",
        "Projects",
        "What I've built, with demos and code",
        "projects",
      ],
      ["skills", "Skills", "Languages, frameworks and tools I use", "skills"],
      ["experience", "Experience", "The roles I've held", "projects"],
      ["about", "About", "Who I am, my education and how to reach me", "about"],
    ]);
  });

  it("writes the apostrophe as a straight quote", () => {
    for (const id of ["projects", "experience"]) {
      expect(byId(id).line).toContain("'");
      expect(byId(id).line).not.toContain("’");
    }
  });
});

describe("opening a row", () => {
  it("calls openApp with the app, and the chip for Projects and Experience", () => {
    const spy = vi.spyOn(os.windows, "openApp").mockReturnValue("x");
    for (const row of START_HERE_ROWS) openStartHereRow(row);
    expect(spy.mock.calls).toEqual([
      ["projects", { filter: "all" }],
      ["skills"],
      ["projects", { filter: "experience" }],
      ["about"],
    ]);
  });

  it.each([
    ["projects", "all"],
    ["experience", "experience"],
  ])("passes new args on every %s click", (id, filter) => {
    const spy = vi.spyOn(os.windows, "openApp").mockReturnValue("x");
    openStartHereRow(byId(id));
    openStartHereRow(byId(id));
    const [first, second] = spy.mock.calls.map((call) => call[1]);
    expect(first).toEqual({ filter });
    expect(second).toEqual({ filter });
    expect(second).not.toBe(first);
  });

  it("passes no second argument for Skills and About", () => {
    const spy = vi.spyOn(os.windows, "openApp").mockReturnValue("x");
    openStartHereRow(byId("skills"));
    openStartHereRow(byId("about"));
    expect(spy.mock.calls.map((call) => call.length)).toEqual([1, 1]);
  });
});

describe("the links", () => {
  const made = {
    github: "https://github.example/someone",
    linkedin: "https://linkedin.example/in/someone",
    email: "someone@mail.example",
  };

  it("are GitHub, LinkedIn and Email, with the profile's addresses", () => {
    expect(startHereLinks(made)).toEqual([
      { id: "github", label: "GitHub", href: made.github, newTab: true },
      { id: "linkedin", label: "LinkedIn", href: made.linkedin, newTab: true },
      {
        id: "email",
        label: "Email",
        href: "mailto:someone@mail.example",
        newTab: false,
      },
    ]);
  });

  it("leave LinkedIn out when the profile has none", () => {
    const links = startHereLinks({ github: made.github, email: made.email });
    expect(links.map((l) => l.id)).toEqual(["github", "email"]);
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
