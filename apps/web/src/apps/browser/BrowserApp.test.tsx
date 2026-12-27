import type { Entry } from "@beself/content";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { staticContent } from "@/content/static";
import BrowserApp from "./BrowserApp";
import type { BrowserArgs } from "./index";
import { fakeAppApi } from "../../../tests/unit/helpers/appApi";

// Fixture entries on `.test` hosts, so nothing can reach a real site.

function entry(id: string, site: string, embed?: Entry["embed"]): Entry {
  return {
    id,
    kind: "project",
    title: `The ${id} app`,
    period: { start: "2026" },
    tech: [],
    summary: `About ${id}. More.`,
    bullets: [],
    links: { site },
    embed,
    icon: `/icons/entries/${id}.svg`,
    featured: true,
    order: 1,
  };
}

const ENTRIES = [
  entry("one", "https://one.test/", {}),
  entry("two", "https://two.test/", { note: "A note." }),
  entry("plain", "https://plain.test/"),
  entry("own", `${window.location.origin}/`, {}),
];

function setup(args: BrowserArgs = {}) {
  const { api, mocks } = fakeAppApi({
    content: { ...staticContent, entries: () => ENTRIES },
  });
  const ui = (a: BrowserArgs) => (
    <BrowserApp windowId="browser" args={a} api={api} />
  );
  const view = render(ui(args));
  return { ...mocks, rerender: (a: BrowserArgs) => view.rerender(ui(a)) };
}

const frame = () => document.querySelector("iframe");
const status = () => screen.getByRole("status").textContent;
const button = (name: string) => screen.getByRole("button", { name });
const link = () => screen.getByRole("link", { name: "Open in a new tab" });
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const violate = (effectiveDirective: string) =>
  act(() => {
    const e = new Event("securitypolicyviolation");
    Object.assign(e, { effectiveDirective });
    document.dispatchEvent(e);
  });

afterEach(() => vi.useRealTimers());

describe("the start page", () => {
  it("has a card for each framed site, with its name and intro", () => {
    setup();
    expect(
      screen.getByRole("heading", { name: "Project websites" }),
    ).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(2);
    const card = button("The one app");
    const intro = card.getAttribute("aria-describedby")!;
    expect(document.getElementById(intro)?.textContent).toBe("About one.");
    expect(screen.queryByRole("link")).toBeNull();
    expect(frame()).toBeNull();
  });

  it.each([
    ["an unknown id", "nope"],
    ["an entry without embed", "plain"],
    ["a site on our own origin", "own"],
  ])("shows for %s, with no frame", (_n, site) => {
    setup({ site });
    expect(button("The one app")).toBeTruthy();
    expect(frame()).toBeNull();
  });

  it("opens a card's site through the window's args", () => {
    const { openApp } = setup();
    fireEvent.click(button("The two app"));
    expect(openApp.mock.calls).toEqual([["browser", { site: "two" }]]);
  });
});

describe("a site", () => {
  it("has its address, note, link and frame", () => {
    const { setTitle } = setup({ site: "two" });
    expect(screen.getByText("two.test")).toBeTruthy();
    expect(screen.getByText("A note.")).toBeTruthy();
    expect(link().getAttribute("href")).toBe("https://two.test/");
    expect(link().getAttribute("target")).toBe("_blank");
    expect(link().getAttribute("rel")).toBe("noopener noreferrer");
    expect(frame()?.getAttribute("src")).toBe("https://two.test/");
    expect(frame()?.getAttribute("title")).toBe("The two app");
    // Written out, so a change to what a framed site may do fails here.
    expect(frame()?.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox",
    );
    expect(frame()?.hasAttribute("allow")).toBe(false);
    expect(setTitle).toHaveBeenLastCalledWith("The two app -- Browser");
  });

  it("opens the start page with no args on Home", () => {
    const { openApp } = setup({ site: "one" });
    fireEvent.click(button("Home"));
    expect(openApp.mock.calls).toEqual([["browser", {}]]);
  });

  it("keeps its frame on a re-open with equal args", () => {
    const { rerender } = setup({ site: "one" });
    const first = frame();
    rerender({ site: "one" });
    expect(frame()).toBe(first);
  });

  it("gets a new frame on Reload and on another site", () => {
    const { rerender, setTitle } = setup({ site: "one" });
    const first = frame();
    fireEvent.click(button("Reload"));
    const second = frame();
    expect(second).not.toBe(first);
    rerender({ site: "two" });
    expect(frame()).not.toBe(second);
    rerender({});
    expect(setTitle).toHaveBeenLastCalledWith("Browser");
  });
});

describe("focus", () => {
  it("is parked on Home after a card, and on the heading after Home", () => {
    const { rerender } = setup();
    fireEvent.click(button("The one app"));
    rerender({ site: "one" });
    expect(document.activeElement).toBe(button("Home"));
    fireEvent.click(button("Home"));
    rerender({});
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "Project websites" }),
    );
  });

  it("is left alone when something else opens a site", () => {
    const { rerender } = setup();
    rerender({ site: "one" });
    expect(document.activeElement).toBe(document.body);
  });
});

describe("the frame's line", () => {
  const LOADING = "Loading The one app...";
  const SLOW = "Still loading. You can open it in a new tab.";
  const LEFT = "That link leaves The one app. Reload to go back.";
  const BLOCKED = "This site cannot be shown here. Open it in a new tab.";

  function start() {
    vi.useFakeTimers();
    setup({ site: "one" });
  }
  const load = () => fireEvent.load(frame()!);

  it("turns into the slow sentence at 8 seconds", () => {
    start();
    advance(7999);
    expect(status()).toBe(LOADING);
    advance(1);
    expect(status()).toBe(SLOW);
    load();
    expect(status()).toBe("");
  });

  it("is gone for good after a load", () => {
    start();
    load();
    advance(10_000);
    expect(status()).toBe("");
  });

  it("says a link left the site, until Reload", () => {
    start();
    load();
    advance(500);
    violate("frame-src");
    expect(status()).toBe(LEFT);
    load();
    advance(10_000);
    expect(status()).toBe(LEFT);
    fireEvent.click(button("Reload"));
    expect(status()).toBe(LOADING);
  });

  it("says a site blocked before it loaded cannot be shown", () => {
    start();
    violate("frame-src");
    expect(status()).toBe(BLOCKED);
    load();
    advance(10_000);
    expect(status()).toBe(BLOCKED);
  });

  // Chromium's order for a site blocked before it loads: `load`, then the
  // violation a few ms later.
  it("says the same for a violation just after the first load", () => {
    start();
    load();
    advance(499);
    violate("frame-src");
    expect(status()).toBe(BLOCKED);
  });

  it("ignores other violations", () => {
    start();
    load();
    violate("img-src");
    expect(status()).toBe("");
  });
});
