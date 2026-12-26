import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { staticContent } from "@/content/static";
import * as search from "@/lib/search";
import { appLookup } from "@/os/apps/registry";
import { installFramePresses } from "@/os/input/frames";
import { installShortcuts } from "@/os/input/shortcuts";
import { os, useOS } from "@/os/store";
import {
  setupBrowser,
  teardownBrowser,
} from "../../../tests/unit/window/mountLayer";
import { SearchSheet } from "./SearchSheet";
import { createSearchEngine, type SearchEngine } from "./topBarSearch";

// The phone's Search button and results sheet (#177) over the real index. Like
// SearchField.test.tsx, nothing pins a row past [0] except through
// `engine.rows(q)`. jsdom has no layout, so every claim about geometry is in
// desktop.spec.ts; this file reads attributes, classes and `style.maxHeight`.

const engine = createSearchEngine({ search, content: staticContent });
const ready = () => Promise.resolve(engine);

beforeEach(() => {
  setupBrowser();
  // setupBrowser installs a test lookup; these tests open the real apps.
  os.windows.setAppLookup(appLookup);
});
afterEach(() => {
  teardownBrowser();
});

/** A loader the test settles by hand. */
function deferred() {
  let resolve!: (e: SearchEngine) => void;
  const promise = new Promise<SearchEngine>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function mount(load: () => Promise<SearchEngine> = ready) {
  return render(
    <>
      <button type="button">outside</button>
      <SearchSheet load={load} />
    </>,
  );
}

const searchButton = () => screen.getByRole("button", { name: "Search" });
const outside = () => screen.getByRole("button", { name: "outside" });
const sheet = () => document.querySelector<HTMLElement>("[data-search-sheet]")!;
const combobox = () =>
  screen.getByRole<HTMLInputElement>("combobox", { name: "Search" });
const options = () => screen.queryAllByRole("option");
const keys = () => options().map((o) => o.getAttribute("data-search-key"));
const selected = () =>
  options().filter((o) => o.getAttribute("aria-selected") === "true");
const expanded = () => searchButton().getAttribute("aria-expanded");

// A loader that resolves lands in a microtask: settle it inside act.
const settle = () => act(async () => {});
async function openSheet() {
  fireEvent.click(searchButton());
  await settle();
}
async function typeText(text: string) {
  fireEvent.change(combobox(), { target: { value: text } });
  await settle();
}
const key = (k: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(combobox(), { key: k, ...init });
function spyOpen() {
  return vi.spyOn(os.windows, "openApp").mockReturnValue("x");
}

describe("closed", () => {
  it("has a Search button, no field, and a hidden sheet that aria-controls names", () => {
    const load = vi.fn(ready);
    mount(load);
    // No input while closed: a field in the DOM would be a Tab stop and a
    // second "Search" in the accessibility tree.
    expect(screen.queryByRole("combobox", { hidden: true })).toBeNull();
    expect(screen.queryAllByRole("option", { hidden: true })).toHaveLength(0);

    const button = searchButton();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("aria-keyshortcuts")).toBe("Control+K Meta+K /");
    const named = document.getElementById(
      button.getAttribute("aria-controls")!,
    );
    expect(named).toBe(sheet());
    expect(named?.hidden).toBe(true);
    // The magnifier is decoration inside a named button.
    expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
    // Mounting loads nothing (D6): the field's focus does.
    expect(load).not.toHaveBeenCalled();
  });
});

describe("the tap", () => {
  it("puts focus in the field before the click reaches the document", async () => {
    mount();
    // What the document sees when the click bubbles to it: React's handler, on
    // the root, has run by then. iOS raises the keyboard only for a focus
    // inside this handler, so a focus moved in an effect fails here.
    let seen: Element | null = null;
    const record = () => {
      seen = document.activeElement;
    };
    document.addEventListener("click", record);
    try {
      fireEvent.click(searchButton());
    } finally {
      document.removeEventListener("click", record);
    }
    expect(seen).not.toBeNull();
    expect(seen).toBe(combobox());
    expect(expanded()).toBe("true");
    expect(sheet().hidden).toBe(false);
    await settle();
  });

  it("shows the Try: chips, none selected", async () => {
    mount();
    await openSheet();
    const list = screen.getByRole("listbox", { name: "Try:" });
    expect(
      within(list)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Python", "React", "C", "PostgreSQL"]);
    expect(selected()).toHaveLength(0);
    expect(combobox().getAttribute("aria-expanded")).toBe("true");
    expect(combobox().hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("starts the engine's load on the field's focus, once", async () => {
    const load = vi.fn(ready);
    mount(load);
    await openSheet();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("closes the App Grid", async () => {
    mount();
    act(() => os.shell.setActivitiesOpen(true));
    await openSheet();
    expect(useOS.getState().shell.activitiesOpen).toBe(false);
    expect(document.activeElement).toBe(combobox());
  });
});

describe("the field", () => {
  it("has the phone attributes: 16 px, and no capitals, correction or spellcheck", async () => {
    mount();
    await openSheet();
    const input = combobox();
    expect(input.type).toBe("text");
    expect(input.getAttribute("aria-autocomplete")).toBe("list");
    expect(input.getAttribute("autocapitalize")).toBe("off");
    expect(input.getAttribute("autocorrect")).toBe("off");
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(input.getAttribute("enterkeyhint")).toBe("go");
    expect(input.placeholder).toBe("Search projects, skills, experience");
    // iOS zooms the page for a field under 16 px.
    expect(input.classList.contains("text-base")).toBe(true);
    expect(input.classList.contains("text-sm")).toBe(false);
  });
});

describe("the rows", () => {
  it('opens the best match of "python" on Enter, and the sheet closes', async () => {
    const open = spyOpen();
    mount();
    await openSheet();
    await typeText("python");

    const rows = engine.rows("python");
    expect(keys()[0]).toBe(rows[0].key);
    expect(selected()).toEqual([options()[0]]);
    expect(combobox().getAttribute("aria-activedescendant")).toBe(
      options()[0].id,
    );

    expect(key("ArrowDown")).toBe(false);
    expect(selected()).toEqual([options()[1]]);
    expect(combobox().getAttribute("aria-activedescendant")).toBe(
      options()[1].id,
    );
    expect(key("ArrowUp")).toBe(false);
    expect(selected()).toEqual([options()[0]]);

    expect(key("Enter")).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0][0]).toBe(rows[0].result.target.appId);
    expect(sheet().hidden).toBe(true);
    expect(screen.queryByRole("combobox", { hidden: true })).toBeNull();
    expect(expanded()).toBe("false");
  });

  it("opens a tapped row", async () => {
    const open = spyOpen();
    mount();
    await openSheet();
    await typeText("a");
    const target = engine.rows("a")[2].result.target;
    fireEvent.click(options()[2]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0][0]).toBe(target.appId);
    expect(sheet().hidden).toBe(true);
  });

  it("fills the field from a chip and keeps the sheet open", async () => {
    const open = spyOpen();
    mount();
    await openSheet();
    fireEvent.click(screen.getByRole("option", { name: "PostgreSQL" }));
    await settle();
    expect(combobox().value).toBe("PostgreSQL");
    expect(keys()[0]).toBe("skill:postgresql");
    expect(sheet().hidden).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("keeps the field focused on a press of a chip or a row", async () => {
    mount();
    await openSheet();
    // Prevented, so the press does not move focus off the field.
    expect(
      fireEvent.mouseDown(screen.getByRole("option", { name: "React" })),
    ).toBe(false);
    expect(document.activeElement).toBe(combobox());
  });

  it("ignores an Enter that picks an IME candidate", async () => {
    const open = spyOpen();
    mount();
    await openSheet();
    await typeText("python");
    expect(key("Enter", { isComposing: true })).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(combobox().value).toBe("python");
  });
});

describe("Escape", () => {
  it("clears the text first, and then closes the sheet and focuses the magnifier", async () => {
    mount();
    await openSheet();
    await typeText("abc");

    // Prevented, so the kernel's closeAll() never also runs.
    expect(key("Escape")).toBe(false);
    expect(combobox().value).toBe("");
    expect(sheet().hidden).toBe(false);

    expect(key("Escape")).toBe(false);
    expect(sheet().hidden).toBe(true);
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(searchButton());
  });

  it("closes the sheet from the magnifier, and is prevented only then", async () => {
    mount();
    await openSheet();
    act(() => searchButton().focus());
    expect(fireEvent.keyDown(searchButton(), { key: "Escape" })).toBe(false);
    expect(sheet().hidden).toBe(true);
    expect(expanded()).toBe("false");

    // Closed: the key is left to the kernel.
    expect(fireEvent.keyDown(searchButton(), { key: "Escape" })).toBe(true);
  });
});

describe("when the sheet closes", () => {
  it("stays open when the field blurs to nothing, as the keyboard's dismissal does", async () => {
    mount();
    await openSheet();
    await typeText("py");
    act(() => combobox().blur());
    expect(sheet().hidden).toBe(false);
    expect(options().length).toBeGreaterThan(0);
    expect(expanded()).toBe("true");
  });

  it("closes when focus moves to another element", async () => {
    mount();
    await openSheet();
    act(() => outside().focus());
    expect(sheet().hidden).toBe(true);
    expect(expanded()).toBe("false");
    // Focus stays where the visitor put it.
    expect(document.activeElement).toBe(outside());
  });

  it("closes on a press outside, and not on a press inside", async () => {
    mount();
    await openSheet();
    fireEvent.pointerDown(sheet());
    fireEvent.pointerDown(screen.getByRole("option", { name: "Python" }));
    fireEvent.pointerDown(combobox());
    expect(sheet().hidden).toBe(false);

    fireEvent.pointerDown(document.body);
    expect(sheet().hidden).toBe(true);
    expect(expanded()).toBe("false");
  });

  it("closes on a press on another control", async () => {
    mount();
    await openSheet();
    fireEvent.pointerDown(outside());
    expect(sheet().hidden).toBe(true);
  });

  it("stops listening for presses once closed", async () => {
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    mount();
    await openSheet();
    const added = add.mock.calls.filter(([type]) => type === "pointerdown");
    expect(added).toHaveLength(1);
    fireEvent.pointerDown(document.body);
    const removed = remove.mock.calls.filter(
      ([type]) => type === "pointerdown",
    );
    expect(removed.map(([, fn]) => fn)).toContain(added[0][1]);
  });

  it("closes on a second tap, in the browser's real order", async () => {
    mount();
    await openSheet();
    const button = searchButton();
    // A pressed button takes focus in Chromium. If the magnifier counted as
    // outside in either rule, the sheet would close here and the click would
    // open it again.
    fireEvent.pointerDown(button);
    expect(sheet().hidden).toBe(false);
    act(() => button.focus());
    expect(sheet().hidden).toBe(false);
    fireEvent.click(button);
    expect(sheet().hidden).toBe(true);
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(button);
  });

  it("drops an Enter that was waiting for the engine", async () => {
    const open = spyOpen();
    const d = deferred();
    mount(() => d.promise);
    await openSheet();
    await typeText("python");
    expect(key("Enter")).toBe(false);

    fireEvent.pointerDown(document.body);
    expect(sheet().hidden).toBe(true);
    await act(async () => d.resolve(engine));
    expect(open).not.toHaveBeenCalled();
  });

  it("keeps the text, selected, for the next open", async () => {
    mount();
    await openSheet();
    await typeText("abc");
    fireEvent.pointerDown(document.body);
    expect(sheet().hidden).toBe(true);

    await openSheet();
    expect(combobox().value).toBe("abc");
    expect(combobox().selectionStart).toBe(0);
    expect(combobox().selectionEnd).toBe(3);
    expect(document.activeElement).toBe(combobox());
  });
});

describe("the shortcuts", () => {
  let uninstall: (() => void) | null = null;
  beforeEach(() => {
    uninstall = installShortcuts();
  });
  afterEach(() => {
    uninstall?.();
    uninstall = null;
  });

  // fireEvent returns false when the event was prevented.
  const press = (target: Element, k: string, init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(target, { key: k, ...init });

  it.each([
    ["Ctrl+K", { ctrlKey: true }],
    ["Meta+K", { metaKey: true }],
  ])(
    "%s opens the sheet and focuses the field, and is prevented",
    async (_, init) => {
      mount();
      expect(press(document.body, "k", init)).toBe(false);
      await settle();
      expect(sheet().hidden).toBe(false);
      expect(document.activeElement).toBe(combobox());
    },
  );

  it("opens on / from the body, and then Escape closes it", async () => {
    mount();
    expect(press(document.body, "/")).toBe(false);
    await settle();
    expect(sheet().hidden).toBe(false);
    expect(document.activeElement).toBe(combobox());
    expect(combobox().value).toBe("");

    expect(key("Escape")).toBe(false);
    expect(sheet().hidden).toBe(true);
    expect(document.activeElement).toBe(searchButton());
  });

  it("takes / where it needs Shift", async () => {
    mount();
    expect(press(document.body, "/", { shiftKey: true })).toBe(false);
    await settle();
    expect(document.activeElement).toBe(combobox());
  });

  it("selects the text on a repeated Ctrl+K", async () => {
    mount();
    await openSheet();
    await typeText("abc");
    combobox().setSelectionRange(3, 3);
    expect(press(combobox(), "k", { ctrlKey: true })).toBe(false);
    await settle();
    expect(document.activeElement).toBe(combobox());
    expect(combobox().selectionStart).toBe(0);
    expect(combobox().selectionEnd).toBe(3);
  });

  it("stops handling the keys when the sheet unmounts", () => {
    const { unmount } = mount();
    unmount();
    expect(press(document.body, "k", { ctrlKey: true })).toBe(true);
    expect(press(document.body, "/")).toBe(true);
  });
});

describe("the height cap", () => {
  it("follows the store's work area", async () => {
    mount();
    act(() =>
      os.windows.setScreen({
        mode: "fullscreen",
        workArea: { x: 0, y: 32, w: 390, h: 748 },
      }),
    );
    await openSheet();
    expect(sheet().style.maxHeight).toBe("748px");

    // A landscape phone: 844x390, a work area 294 px tall.
    act(() =>
      os.windows.setScreen({
        mode: "fullscreen",
        workArea: { x: 0, y: 32, w: 844, h: 294 },
      }),
    );
    expect(sheet().style.maxHeight).toBe("294px");
  });

  it("scrolls a long list inside the sheet", async () => {
    mount();
    await openSheet();
    await typeText("a");
    const list = screen.getByRole("listbox", { name: "Search results" });
    const scroller = list.parentElement!;
    expect(scroller.classList.contains("overflow-y-auto")).toBe(true);
    expect(scroller.classList.contains("min-h-0")).toBe(true);
    expect(sheet().contains(scroller)).toBe(true);
  });
});

describe("a press in a framed page (#197)", () => {
  let uninstall: () => void;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    uninstall = installFramePresses();
  });
  afterEach(() => {
    uninstall();
    document.querySelector("[data-window-id]")?.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** What the page sees of a press in a frame: its own blur, the frame active. */
  async function pressInFrame(pageHasFocus: boolean) {
    mount();
    await openSheet();
    // The field blurs to nothing first, so its own blur rule keeps the sheet:
    // jsdom would report focus moving from the field to the frame.
    act(() => combobox().blur());
    const stand = document.createElement("div");
    stand.dataset.windowId = "browser";
    const frame = document.createElement("iframe");
    stand.append(frame);
    document.body.append(stand);
    act(() => frame.focus());
    expect(expanded()).toBe("true");
    vi.spyOn(document, "hasFocus").mockReturnValue(pageHasFocus);
    act(() => {
      window.dispatchEvent(new window.FocusEvent("blur"));
      vi.runAllTimers();
    });
  }

  it("closes the sheet", async () => {
    await pressInFrame(true);
    expect(expanded()).toBe("false");
  });

  it("keeps the sheet when the visitor leaves the tab", async () => {
    await pressInFrame(false);
    expect(expanded()).toBe("true");
  });
});
