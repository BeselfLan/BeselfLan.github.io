import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { topBar } from "@/os/apps/extensions";
import { appLookup, getApp } from "@/os/apps/registry";
import { installShortcuts } from "@/os/input/shortcuts";
import { Screen } from "@/os/screen/Screen";
import { os, useOS } from "@/os/store";
import { stubMedia } from "../../../tests/unit/helpers/browser";
import {
  setupBrowser,
  teardownBrowser,
} from "../../../tests/unit/window/mountLayer";
import { MEDIA_POLL_MS } from "./mediaStatus";
import { TopBar } from "./TopBar";
import { loadSearch } from "./topBarSearch";

// The network icon reads this variable through the mocked provider.
const mediaState = vi.hoisted(() => ({
  status: "unknown" as "unknown" | "online" | "offline",
}));
vi.mock("@/media/provider", () => ({
  media: {
    resolve: () => Promise.resolve(null),
    status: () => mediaState.status,
  },
}));

const unregisters: (() => void)[] = [];
// Shortcuts installed by a test come off in afterEach.
let uninstall: (() => void) | null = null;

beforeEach(() => {
  setupBrowser();
  // setupBrowser installs a test lookup; the real apps have the real names.
  os.windows.setAppLookup(appLookup);
  mediaState.status = "unknown";
});
afterEach(() => {
  // The tray registry is module level, so one test must not leak into the next.
  act(() => {
    for (const off of unregisters.splice(0)) off();
  });
  vi.useRealTimers();
  uninstall?.();
  uninstall = null;
  teardownBrowser();
});

function mount() {
  return render(
    <Screen>
      <TopBar />
    </Screen>,
  );
}

const q = (selector: string) => document.querySelector<HTMLElement>(selector);
// The tray button's name starts with "System menu" and then gives the battery,
// whose "87%" is its visible text (WCAG 2.5.3).
const SYSTEM_MENU = /^System menu, battery 87%$/;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const expanded = (el: HTMLElement) => el.getAttribute("aria-expanded");
const focusedName = () => q("[data-focused-app]")?.textContent;
const shell = () => useOS.getState().shell;

describe("TopBar", () => {
  it("holds the buttons and the clock", () => {
    mount();
    const bar = q("[data-topbar]")!;
    expect(bar.contains(button("Activities"))).toBe(true);
    expect(bar.contains(button(SYSTEM_MENU))).toBe(true);
    expect(bar.contains(q("[data-clock]"))).toBe(true);
  });

  it("shows the date and the time in the clock", () => {
    mount();
    const spans = q("[data-clock]")!.querySelectorAll("span");
    expect(spans).toHaveLength(2);
    expect(spans[0].textContent).toMatch(
      /^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2}$/,
    );
    expect(spans[1].textContent).toMatch(/^\d{2}:\d{2}$/);
    // The date is drawn on a laptop; only a phone hides it (#177).
    expect(spans[0].classList.contains("sr-only")).toBe(false);
  });

  describe("the focused app's name", () => {
    it("is empty with no window and follows the focus", () => {
      mount();
      expect(focusedName()).toBe("");

      act(() => void os.windows.openApp("hello"));
      expect(focusedName()).toBe(getApp("hello")!.name);

      act(() => void os.windows.openApp("about"));
      expect(focusedName()).toBe(getApp("about")!.name);
      expect(getApp("about")!.name).not.toBe(getApp("hello")!.name);

      // Not the first window opened: the focused one.
      act(() => os.windows.focusWindow("hello"));
      expect(focusedName()).toBe(getApp("hello")!.name);
    });

    it("is empty again when every window is minimised", () => {
      mount();
      act(() => void os.windows.openApp("hello"));
      act(() => void os.windows.openApp("about"));
      act(() => os.windows.minimizeWindow("hello"));
      act(() => os.windows.minimizeWindow("about"));
      expect(focusedName()).toBe("");
    });

    it("is hidden in fullscreen, where the title bar names the app", () => {
      teardownBrowser();
      setupBrowser({ fullscreen: true });
      os.windows.setAppLookup(appLookup);
      mount();
      act(() => void os.windows.openApp("hello"));
      // The window is open and focused; the bar still draws no name for it.
      expect(useOS.getState().windows.mode).toBe("fullscreen");
      expect(useOS.getState().windows.items.map((w) => w.appId)).toEqual([
        "hello",
      ]);
      expect(focusedName()).toBeUndefined();
      expect(q("[data-focused-app]")).toBeNull();
      expect(q("[data-topbar]")!.textContent).not.toContain(
        getApp("hello")!.name,
      );
    });
  });

  describe("the search field (#175)", () => {
    const combobox = () => screen.getByRole("combobox", { name: "Search" });
    // The first focus starts the real loader: land it inside act.
    const landed = () =>
      act(async () => {
        await loadSearch();
      });
    const follows = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    it("sits after Activities and before the focused app's name and the clock", () => {
      mount();
      act(() => void os.windows.openApp("hello"));
      const bar = q("[data-topbar]")!;
      const order = [
        button("Activities"),
        combobox(),
        q("[data-focused-app]")!,
        q("[data-clock]")!,
      ];
      for (const el of order) expect(bar.contains(el)).toBe(true);
      // A field after the name, or after the clock, fails here.
      for (let i = 0; i < order.length - 1; i++) {
        expect(follows(order[i], order[i + 1]), `step ${i}`).toBe(true);
      }
      // One group on the left, which the clock's guard caps.
      const left = q("[data-topbar-left]")!;
      for (const el of order.slice(0, 3)) expect(left.contains(el)).toBe(true);
      expect(left.contains(q("[data-clock]"))).toBe(false);
    });

    it("draws its dropdown in the bar and not in the screen's portal", () => {
      mount();
      const panel = q("[data-search-panel]")!;
      expect(q("[data-topbar]")!.contains(panel)).toBe(true);
      expect(q("[data-screen-portal]")).not.toBeNull();
      expect(panel.closest("[data-screen-portal]")).toBeNull();
    });

    it("is a Search button in fullscreen, and its keys open the sheet", async () => {
      teardownBrowser();
      setupBrowser({ fullscreen: true });
      os.windows.setAppLookup(appLookup);
      uninstall = installShortcuts();
      mount();
      expect(useOS.getState().windows.mode).toBe("fullscreen");
      // No laptop field, and no field at all until the sheet is open.
      expect(q("[data-search]")).toBeNull();
      expect(screen.queryByRole("combobox")).toBeNull();
      expect(button("Search").getAttribute("aria-expanded")).toBe("false");

      // Prevented: #175 left these keys alone on phones, and #177 takes them.
      expect(
        fireEvent.keyDown(document.body, { key: "k", ctrlKey: true }),
      ).toBe(false);
      expect(document.activeElement).toBe(combobox());
      expect(button("Search").getAttribute("aria-expanded")).toBe("true");

      // The field is empty, so the first Escape closes the sheet.
      expect(
        fireEvent.keyDown(document.activeElement!, { key: "Escape" }),
      ).toBe(false);
      expect(screen.queryByRole("combobox")).toBeNull();
      expect(document.activeElement).toBe(button("Search"));

      expect(fireEvent.keyDown(document.body, { key: "/" })).toBe(false);
      expect(document.activeElement).toBe(combobox());
      await landed();
    });

    it("takes focus from an open popover on Ctrl+K in fullscreen", async () => {
      teardownBrowser();
      setupBrowser({ fullscreen: true });
      os.windows.setAppLookup(appLookup);
      uninstall = installShortcuts();
      mount();
      const clock = q("[data-clock]")!;
      clock.focus();
      fireEvent.click(clock);
      expect(shell().openPopover).toBe("calendar");

      expect(
        fireEvent.keyDown(document.activeElement!, { key: "k", ctrlKey: true }),
      ).toBe(false);
      expect(shell().openPopover).toBeNull();
      // Without the flush, the popover's cleanup gives focus back to the clock
      // after the field took it.
      expect(document.activeElement).toBe(combobox());
      await landed();
    });

    it("takes focus from an open popover on Ctrl+K", async () => {
      uninstall = installShortcuts();
      mount();
      const clock = q("[data-clock]")!;
      clock.focus();
      fireEvent.click(clock);
      expect(shell().openPopover).toBe("calendar");
      const calendar = screen.getByRole("dialog", {
        name: "Calendar and notifications",
      });
      expect(calendar.contains(document.activeElement)).toBe(true);

      expect(
        fireEvent.keyDown(document.activeElement!, { key: "k", ctrlKey: true }),
      ).toBe(false);
      expect(shell().openPopover).toBeNull();
      // Without the flush, the popover's cleanup gives focus back to the clock
      // after the field took it.
      expect(document.activeElement).toBe(combobox());
      await landed();
    });
  });

  describe("fullscreen (#177)", () => {
    const combobox = () =>
      screen.getByRole<HTMLInputElement>("combobox", { name: "Search" });
    const landed = () =>
      act(async () => {
        await loadSearch();
      });
    const follows = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const mountPhone = () => {
      teardownBrowser();
      setupBrowser({ fullscreen: true });
      os.windows.setAppLookup(appLookup);
    };

    it("puts the Search button right after Activities, in the left group", () => {
      mountPhone();
      mount();
      const bar = q("[data-topbar]")!;
      const buttons = [...bar.querySelectorAll("button")];
      const at = buttons.indexOf(button("Activities") as HTMLButtonElement);
      expect(at).toBeGreaterThanOrEqual(0);
      // A button after the clock, or in the tray, fails here.
      expect(buttons[at + 1]).toBe(button("Search"));
      const left = q("[data-topbar-left]")!;
      expect(left.contains(button("Search"))).toBe(true);
      expect(left.contains(q("[data-clock]"))).toBe(false);
      expect(follows(button("Search"), q("[data-clock]")!)).toBe(true);
    });

    it("draws the sheet in the bar and not in the screen's portal", () => {
      mountPhone();
      mount();
      const sheet = q("[data-search-sheet]")!;
      expect(q("[data-topbar]")!.contains(sheet)).toBe(true);
      expect(q("[data-screen-portal]")).not.toBeNull();
      expect(sheet.closest("[data-screen-portal]")).toBeNull();
    });

    it("draws the time only, and keeps the date in the clock's name", () => {
      mountPhone();
      mount();
      const clock = q("[data-clock]")!;
      const spans = clock.querySelectorAll("span");
      expect(spans).toHaveLength(2);
      expect(spans[0].classList.contains("sr-only")).toBe(true);
      expect(spans[0].textContent).toMatch(
        /^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2}$/,
      );
      expect(spans[1].classList.contains("sr-only")).toBe(false);
      expect(spans[1].textContent).toMatch(/^\d{2}:\d{2}$/);
      // The visible text is in the name (WCAG 2.5.3), and so is the date.
      expect(button(/^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} \d{2}:\d{2}$/)).toBe(
        clock,
      );
    });

    it("has 8 px side padding on Activities, the clock and the System menu", () => {
      mountPhone();
      mount();
      // `px-2!`: a plain px-2 loses to Button's own px-3 (Tailwind's order).
      for (const el of [
        button("Activities"),
        q("[data-clock]")!,
        button(SYSTEM_MENU),
      ]) {
        expect(el.classList.contains("px-2!")).toBe(true);
      }
      // The Search button keeps Button's px-3: 40 px around a 16 px icon.
      expect(button("Search").classList.contains("px-2!")).toBe(false);
      expect(button("Search").classList.contains("px-3")).toBe(true);
      // And a 4 px gap between them, which 320 px needs.
      expect(q("[data-topbar-left]")!.classList.contains("gap-1")).toBe(true);
    });

    it("leaves the laptop bar as it was", () => {
      mount();
      expect(q("[data-clock]")!.classList.contains("px-2!")).toBe(false);
      expect(button("Activities").classList.contains("px-2!")).toBe(false);
      expect(button(SYSTEM_MENU).classList.contains("px-2!")).toBe(false);
      expect(q("[data-topbar-left]")!.className).toContain("gap-2");
      expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
    });

    it("starts over on a change of screen mode", async () => {
      mountPhone();
      // The same query the Screen reads, now with a handle on it.
      const media = stubMedia(true);
      mount();
      fireEvent.click(button("Search"));
      fireEvent.change(combobox(), { target: { value: "abc" } });
      expect(combobox().value).toBe("abc");

      act(() => media.set(false));
      expect(useOS.getState().windows.mode).toBe("laptop");
      expect(q("[data-search-sheet]")).toBeNull();
      expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
      const field = q("[data-search] input") as HTMLInputElement;
      expect(field.value).toBe("");
      expect(field.classList.contains("text-sm")).toBe(true);

      // Back on a phone: a new sheet, closed, with no text.
      act(() => media.set(true));
      expect(button("Search").getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(button("Search"));
      expect(combobox().value).toBe("");
      expect(combobox().classList.contains("text-base")).toBe(true);
      await landed();
    });
  });

  it("points Activities at the App Grid", () => {
    mount();
    expect(button("Activities").getAttribute("aria-controls")).toBe(
      "desktop-app-grid",
    );
  });

  it("drives Activities through the store", () => {
    mount();
    const activities = button("Activities");
    expect(expanded(activities)).toBe("false");

    fireEvent.click(activities);
    expect(shell().activitiesOpen).toBe(true);
    expect(expanded(activities)).toBe("true");

    act(() => os.shell.toggleActivities());
    expect(shell().activitiesOpen).toBe(false);
    expect(expanded(activities)).toBe("false");
  });

  describe("the popover triggers", () => {
    const triggers = [
      ["the clock", () => q("[data-clock]")!, "calendar"],
      ["the system menu", () => button(SYSTEM_MENU), "power"],
    ] as const;

    it.each(triggers)("%s toggles its popover in the store", (_, get, id) => {
      mount();
      const trigger = get();
      expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
      expect(expanded(trigger)).toBe("false");

      fireEvent.click(trigger);
      expect(shell().openPopover).toBe(id);
      expect(expanded(trigger)).toBe("true");

      fireEvent.click(trigger);
      expect(shell().openPopover).toBeNull();
      expect(expanded(trigger)).toBe("false");
    });

    it.each(triggers)("%s closes with the global Esc action", (_, get, id) => {
      mount();
      fireEvent.click(get());
      expect(shell().openPopover).toBe(id);

      act(() => os.shell.closeAll());
      expect(shell().openPopover).toBeNull();
      expect(expanded(get())).toBe("false");
    });

    it("moves from one popover to the other", () => {
      mount();
      fireEvent.click(q("[data-clock]")!);
      fireEvent.click(button(SYSTEM_MENU));
      expect(shell().openPopover).toBe("power");
      expect(expanded(q("[data-clock]")!)).toBe("false");
    });
  });

  describe("the popovers close", () => {
    // [label, trigger, store id, dialog name]
    const popovers = [
      [
        "the calendar",
        () => q("[data-clock]")!,
        "calendar",
        "Calendar and notifications",
      ],
      ["the system menu", () => button(SYSTEM_MENU), "power", "System menu"],
    ] as const;
    const dialogNamed = (name: string) =>
      screen.queryByRole("dialog", { name });

    // fireEvent.click does not move focus in jsdom, so focus the trigger the
    // way a press does; the focus-return checks mean nothing without it.
    function open(get: () => HTMLElement, id: string, name: string) {
      const trigger = get();
      trigger.focus();
      fireEvent.click(trigger);
      expect(shell().openPopover).toBe(id);
      expect(dialogNamed(name)).not.toBeNull();
      return trigger;
    }

    it.each(popovers)(
      "%s closes on Esc and returns the focus",
      (_, get, id, name) => {
        mount();
        const trigger = open(get, id, name);
        fireEvent.keyDown(document.activeElement!, { key: "Escape" });
        expect(shell().openPopover).toBeNull();
        expect(dialogNamed(name)).toBeNull();
        expect(document.activeElement).toBe(trigger);
      },
    );

    it.each(popovers)("%s closes on a press outside", (_, get, id, name) => {
      mount();
      open(get, id, name);
      fireEvent.pointerDown(document.body);
      expect(shell().openPopover).toBeNull();
      expect(dialogNamed(name)).toBeNull();
    });

    it.each(popovers)(
      "%s closes on its own button and stays closed",
      (_, get, id, name) => {
        mount();
        const trigger = open(get, id, name);
        // A real press is a pointerdown and then a click. Without triggerRef
        // the pointerdown counts as outside, and the click reopens it.
        fireEvent.pointerDown(trigger);
        fireEvent.click(trigger);
        expect(shell().openPopover).toBeNull();
        expect(dialogNamed(name)).toBeNull();
      },
    );

    it("holds one popover at a time", () => {
      mount();
      open(() => q("[data-clock]")!, "calendar", "Calendar and notifications");
      fireEvent.click(button(SYSTEM_MENU));
      expect(shell().openPopover).toBe("power");
      expect(dialogNamed("Calendar and notifications")).toBeNull();
      expect(dialogNamed("System menu")).not.toBeNull();
    });

    it("closes the menu on Esc when the focus is on the button, too", () => {
      mount();
      const trigger = button(SYSTEM_MENU);
      trigger.focus();
      fireEvent.click(trigger);
      trigger.focus();
      fireEvent.keyDown(trigger, { key: "Escape" });
      expect(shell().openPopover).toBeNull();
    });

    it.each(popovers)("%s stays open on a press inside", (_, get, id, name) => {
      mount();
      open(get, id, name);
      fireEvent.pointerDown(dialogNamed(name)!);
      expect(shell().openPopover).toBe(id);
      expect(dialogNamed(name)).not.toBeNull();
    });
  });

  describe("the network icon", () => {
    const status = () =>
      q("[data-network-status]")?.getAttribute("data-network-status");
    const strokes = () =>
      q("[data-network-status]")!.querySelectorAll("path, line").length;

    it.each(["unknown", "online", "offline"] as const)(
      "matches the media status %s",
      (value) => {
        mediaState.status = value;
        mount();
        expect(status()).toBe(value);
      },
    );

    it("draws a strike only when offline", () => {
      const strokesFor = (value: typeof mediaState.status): number => {
        mediaState.status = value;
        const { unmount } = mount();
        const n = strokes();
        unmount();
        return n;
      };
      const online = strokesFor("online");
      expect(strokesFor("offline")).toBe(online + 1);
      expect(strokesFor("unknown")).toBe(online);
    });

    it("reads the status again every 5 seconds", () => {
      expect(MEDIA_POLL_MS).toBe(5000);
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      mediaState.status = "online";
      mount();
      expect(status()).toBe("online");

      mediaState.status = "offline";
      act(() => void vi.advanceTimersByTime(MEDIA_POLL_MS - 1));
      expect(status()).toBe("online");
      act(() => void vi.advanceTimersByTime(1));
      expect(status()).toBe("offline");

      mediaState.status = "online";
      act(() => void vi.advanceTimersByTime(MEDIA_POLL_MS));
      expect(status()).toBe("online");
    });

    it("stops polling on unmount", () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const { unmount } = mount();
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("registered tray items", () => {
    it("render before the built-in icons and go away when unregistered", () => {
      mount();
      let off = () => {};
      act(() => {
        off = topBar.registerTrayItem({
          id: "t",
          label: "Test",
          render: () => <span data-testid="tray-t" />,
        });
        unregisters.push(off);
      });
      const item = screen.getByTestId("tray-t");
      expect(q("[data-topbar]")!.contains(item)).toBe(true);
      expect(
        Boolean(
          item.compareDocumentPosition(button(SYSTEM_MENU)) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      ).toBe(true);

      act(() => off());
      expect(screen.queryByTestId("tray-t")).toBeNull();
    });

    it("follow the item order", () => {
      mount();
      act(() => {
        unregisters.push(
          topBar.registerTrayItem({
            id: "b",
            label: "B",
            order: 2,
            render: () => <span data-testid="tray-b" />,
          }),
          topBar.registerTrayItem({
            id: "a",
            label: "A",
            order: 1,
            render: () => <span data-testid="tray-a" />,
          }),
        );
      });
      const ids = [...document.querySelectorAll("[data-tray-item]")].map((el) =>
        el.getAttribute("data-tray-item"),
      );
      expect(ids).toEqual(["a", "b"]);
    });
  });

  it("shows a static battery at 87%", () => {
    mount();
    expect(button(SYSTEM_MENU).textContent).toContain("87%");
  });

  describe("the slide-in", () => {
    it("starts above the screen", () => {
      mount();
      expect(q("[data-topbar]")!.style.transform).toContain("-32px");
    });

    it("starts in place when motion is reduced", () => {
      os.settings.update({ reducedMotion: "on" });
      mount();
      expect(q("[data-topbar]")!.style.transform).not.toContain("-32px");
    });
  });
});
