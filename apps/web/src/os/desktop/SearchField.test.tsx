import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { staticContent } from "@/content/static";
import * as search from "@/lib/search";
import { appLookup } from "@/os/apps/registry";
import { installShortcuts } from "@/os/input/shortcuts";
import { os, useOS } from "@/os/store";
import {
  setupBrowser,
  teardownBrowser,
} from "../../../tests/unit/window/mountLayer";
import { AppGrid } from "./AppGrid";
import { SearchField } from "./SearchField";
import { createSearchEngine, type SearchEngine } from "./topBarSearch";

// The top bar's search field (#175) over the real index, which is built from
// the real content and the real registry. Nothing pins `index.size` or a row
// past [0] except through `engine.rows(q)`: #178 changed lib/search and later
// work will again.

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
  let reject!: (reason: unknown) => void;
  const promise = new Promise<SearchEngine>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mount(load: () => Promise<SearchEngine> = ready) {
  return render(
    <>
      <button type="button">before</button>
      <SearchField load={load} />
    </>,
  );
}

const field = () =>
  screen.getByRole<HTMLInputElement>("combobox", { name: "Search" });
const before = () => screen.getByRole("button", { name: "before" });
const root = () => document.querySelector<HTMLElement>("[data-search]")!;
const panel = () => document.querySelector<HTMLElement>("[data-search-panel]")!;
const hint = () => document.querySelector("[data-search-hint]");
const options = () => screen.queryAllByRole("option");
const keys = () => options().map((o) => o.getAttribute("data-search-key"));
const names = () => options().map((o) => o.textContent);
const selected = () =>
  options().filter((o) => o.getAttribute("aria-selected") === "true");
// Hidden is allowed: the panel is not drawn while the engine is pending.
const status = () => screen.getByRole("status", { hidden: true });
const expanded = () => field().getAttribute("aria-expanded");

// A loader that resolves lands in a microtask: settle it inside act.
const settle = () => act(async () => {});
async function focusField() {
  act(() => field().focus());
  await settle();
}
async function typeText(text: string) {
  fireEvent.change(field(), { target: { value: text } });
  await settle();
}
const key = (k: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(field(), { key: k, ...init });
const rowsFor = (q: string) => engine.rows(q);

function spyOpen() {
  return vi.spyOn(os.windows, "openApp").mockReturnValue("x");
}

describe("roles and copy", () => {
  it("is a text combobox named Search with the decided placeholder", () => {
    const load = vi.fn(ready);
    mount(load);
    const input = field();
    expect(input.type).toBe("text");
    expect(input.getAttribute("aria-autocomplete")).toBe("list");
    expect(expanded()).toBe("false");
    expect(input.getAttribute("aria-keyshortcuts")).toBe("Control+K Meta+K /");
    // A literal, so copy drift in topBarSearch.ts fails here too.
    expect(input.placeholder).toBe("Search projects, skills, experience");
    // Mounting loads nothing (D6).
    expect(load).not.toHaveBeenCalled();
  });

  it("names a listbox in aria-controls even while closed", () => {
    mount();
    const list = document.getElementById(
      field().getAttribute("aria-controls")!,
    );
    expect(list?.getAttribute("role")).toBe("listbox");
    expect(
      screen.getAllByRole("listbox", { hidden: true }).includes(list!),
    ).toBe(true);
    // A closed box puts no option in the DOM: the Alt+Tab strip's own options
    // are read with the desktop mounted.
    expect(screen.queryAllByRole("option", { hidden: true })).toHaveLength(0);
    expect(panel().hidden).toBe(true);
  });

  it("has a magnifier that is decoration", () => {
    mount();
    const icon = root().querySelector("svg")!;
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("the shortcut hint", () => {
  it("reads Ctrl K, and the Apple one on an Apple platform", () => {
    const { unmount } = mount();
    expect(hint()?.textContent).toBe("Ctrl K");
    expect(hint()?.getAttribute("aria-hidden")).toBe("true");
    unmount();

    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    mount();
    expect(hint()?.textContent).toBe("⌘K");
  });

  it("is gone while the field is focused and while it holds text", async () => {
    mount();
    expect(hint()).not.toBeNull();
    await focusField();
    expect(hint()).toBeNull();

    await typeText("abc");
    act(() => field().blur());
    expect(field().value).toBe("abc");
    expect(hint()).toBeNull();

    await typeText("");
    expect(hint()).not.toBeNull();
  });
});

describe("the example chips", () => {
  it("show when the empty field takes focus, none selected", async () => {
    mount();
    await focusField();
    expect(expanded()).toBe("true");
    const list = screen.getByRole("listbox", { name: "Try:" });
    expect(
      within(list)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Python", "React", "C", "PostgreSQL"]);
    // No app links, and no preselected chip.
    expect(screen.queryByRole("link")).toBeNull();
    expect(selected()).toHaveLength(0);
    expect(field().hasAttribute("aria-activedescendant")).toBe(false);
    expect(panel().hidden).toBe(false);
  });

  it("are reached with the arrow keys, which wrap", async () => {
    mount();
    await focusField();
    expect(key("ArrowDown")).toBe(false);
    expect(names()[0]).toBe("Python");
    expect(selected().map((o) => o.textContent)).toEqual(["Python"]);
    expect(field().getAttribute("aria-activedescendant")).toBe(
      selected()[0].id,
    );

    expect(key("ArrowUp")).toBe(false);
    expect(selected().map((o) => o.textContent)).toEqual(["PostgreSQL"]);
    expect(field().getAttribute("aria-activedescendant")).toBe(
      selected()[0].id,
    );
  });

  it("fill the field on Enter and open nothing", async () => {
    const open = spyOpen();
    mount();
    await focusField();
    key("ArrowDown");
    key("ArrowDown");
    expect(selected().map((o) => o.textContent)).toEqual(["React"]);

    expect(key("Enter")).toBe(false);
    expect(field().value).toBe("React");
    expect(keys()).toEqual(rowsFor("React").map((r) => r.key));
    expect(keys().length).toBeGreaterThan(0);
    // Row 0 is preselected, so a second Enter would open it.
    expect(selected()).toHaveLength(1);
    expect(options()[0].getAttribute("aria-selected")).toBe("true");
    expect(open).not.toHaveBeenCalled();
  });

  it("fill the field on a click and keep the focus in it", async () => {
    const open = spyOpen();
    mount();
    await focusField();
    fireEvent.click(screen.getByRole("option", { name: "PostgreSQL" }));
    await settle();
    expect(field().value).toBe("PostgreSQL");
    expect(document.activeElement).toBe(field());
    expect(options()[0].getAttribute("data-search-key")).toBe(
      "skill:postgresql",
    );
    expect(open).not.toHaveBeenCalled();
  });

  it("run before the engine lands, and show its rows when it does", async () => {
    const d = deferred();
    mount(() => d.promise);
    await focusField();
    // The chips need no engine; the search they run waits for it.
    fireEvent.click(screen.getByRole("option", { name: "Python" }));
    expect(field().value).toBe("Python");
    expect(options()).toHaveLength(0);
    await act(async () => d.resolve(engine));
    expect(options()[0].getAttribute("data-search-key")).toBe("skill:python");
  });
});

describe("the rows (one flat list)", () => {
  it('lists "a" in rank order with no headings and row 0 selected', async () => {
    mount();
    await focusField();
    await typeText("a");
    const expected = rowsFor("a").map((r) => r.key);
    expect(expected).toHaveLength(8);
    expect(keys()).toEqual(expected);
    expect(expanded()).toBe("true");
    // Fails with groups, a re-sort or no preselect.
    expect(
      panel().querySelector('[role="group"], [role="heading"], h1, h2, h3'),
    ).toBeNull();
    expect(selected()).toEqual([options()[0]]);
    expect(field().getAttribute("aria-activedescendant")).toBe(options()[0].id);
    expect(screen.getByRole("listbox").getAttribute("aria-label")).toBe(
      "Search results",
    );
  });

  it('opens the best match of "python" on Enter, with no arrow key', async () => {
    const open = spyOpen();
    mount();
    await focusField();
    await typeText("python");
    expect(keys()[0]).toBe("skill:python");

    expect(key("Enter")).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]).toEqual(["skills", { item: "python" }]);
    expect(field().value).toBe("");
    expect(expanded()).toBe("false");
  });

  it("marks each row with the app it opens, for the early fetch", async () => {
    mount();
    await focusField();
    await typeText("python");
    const rows = rowsFor("python");
    expect(rows[0].result.source).toBe("skill");
    expect(options()[0].getAttribute("data-opens-app")).toBe("skills");
    expect(options().map((o) => o.getAttribute("data-opens-app"))).toEqual(
      rows.map((r) => r.result.target.appId),
    );
  });

  it("draws an icon, the title and the detail of every row", async () => {
    mount();
    await focusField();
    await typeText("a");
    const rows = rowsFor("a");
    options().forEach((option, i) => {
      const img = option.querySelector("img");
      const ring = option.querySelector<HTMLElement>("[data-search-ring]");
      expect(img !== null || ring !== null, rows[i].key).toBe(true);
      if (img) expect(img.getAttribute("alt")).toBe("");
      expect(option.textContent).toContain(rows[i].title);
      expect(option.textContent).toContain(rows[i].detail);
    });
  });

  it("draws a skill as a ring in its own colour", async () => {
    mount();
    await focusField();
    await typeText("python");
    const ring = options()[0].querySelector<HTMLElement>("[data-search-ring]")!;
    expect(ring).not.toBeNull();
    expect(ring.getAttribute("aria-hidden")).toBe("true");
    // jsdom stores a colour as rgb(), so compare through a probe element.
    const probe = document.createElement("span");
    probe.style.borderColor = staticContent.skill("python")!.color;
    expect(probe.style.borderColor).not.toBe("");
    expect(ring.style.borderColor).toBe(probe.style.borderColor);
    // An image row has an image and no ring.
    await typeText("trivia");
    expect(options()[0].querySelector("[data-search-ring]")).toBeNull();
    expect(options()[0].querySelector("img")).not.toBeNull();
  });

  it("bolds the matching part of the title", async () => {
    mount();
    await focusField();
    await typeText("triv");
    const option = options().find(
      (o) => o.getAttribute("data-search-key") === "entry:trivia-knockouts",
    )!;
    const bold = option.querySelectorAll("b");
    expect([...bold].map((b) => b.textContent)).toEqual(["Triv"]);
  });
});

describe("keys and pointer", () => {
  it("moves with the arrow keys and wraps at both ends", async () => {
    mount();
    await focusField();
    await typeText("a");
    const idOf = (i: number) => options()[i].id;
    const at = () => field().getAttribute("aria-activedescendant");
    expect(at()).toBe(idOf(0));

    expect(key("ArrowUp")).toBe(false);
    expect(at()).toBe(idOf(7));
    expect(key("ArrowDown")).toBe(false);
    expect(at()).toBe(idOf(0));
    expect(key("ArrowDown")).toBe(false);
    expect(at()).toBe(idOf(1));
    // Shift keeps the caret keys of the field.
    expect(key("ArrowDown", { shiftKey: true })).toBe(true);
    expect(at()).toBe(idOf(1));
  });

  it("selects an option on hover and keeps the focus on a press", async () => {
    mount();
    await focusField();
    await typeText("a");
    fireEvent.mouseMove(options()[3]);
    expect(selected()).toEqual([options()[3]]);
    expect(field().getAttribute("aria-activedescendant")).toBe(options()[3].id);

    // Prevented, so the field does not blur and the dropdown stays.
    expect(fireEvent.mouseDown(options()[3])).toBe(false);
    expect(fireEvent.mouseDown(panel())).toBe(false);
    expect(document.activeElement).toBe(field());
    expect(expanded()).toBe("true");
  });

  it("opens the clicked row", async () => {
    const open = spyOpen();
    mount();
    await focusField();
    await typeText("a");
    const target = rowsFor("a")[2].result.target;
    fireEvent.click(options()[2]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0][0]).toBe(target.appId);
    if (target.args !== undefined) {
      expect(open.mock.calls[0][1]).toEqual(target.args);
    }
    expect(field().value).toBe("");
    expect(expanded()).toBe("false");
  });

  it("ignores an Enter that picks an IME candidate", async () => {
    const open = spyOpen();
    mount();
    await focusField();
    await typeText("python");
    expect(key("Enter", { isComposing: true })).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(field().value).toBe("python");
  });

  it("opens a closed list again on an arrow key", async () => {
    mount();
    await focusField();
    await typeText("a");
    key("Escape");
    key("Escape");
    expect(expanded()).toBe("false");
    expect(options()).toHaveLength(0);

    expect(key("ArrowDown")).toBe(false);
    expect(expanded()).toBe("true");
    // It opens and does not also move the highlight.
    expect(selected()).toHaveLength(0);
  });

  it("opens a closed list again on a click", async () => {
    mount();
    await focusField();
    key("Escape");
    expect(expanded()).toBe("false");
    fireEvent.click(field());
    expect(expanded()).toBe("true");
  });
});

// The eight kinds of row that open an app: option 0 of each query is the one
// Enter opens (#174's table).
const KINDS = [
  ["trivia", "entry:trivia-knockouts"],
  ["competitive programming", "entry:competitive-programming"],
  ["emberhacks", "entry:emberhacks"],
  ["kortright", "entry:kortright-volunteer"],
  ["computer programming club", "entry:thornhill-cs-club"],
  ["python", "skill:python"],
  ["skills", "app:skills"],
  ["utm", "education:utm"],
] as const;

describe("every kind, through the field", () => {
  it.each(KINDS)("%j opens option 0, %s", async (query, rowKey) => {
    const open = spyOpen();
    mount();
    await focusField();
    await typeText(query);
    expect(keys()[0]).toBe(rowKey);

    key("Enter");
    expect(open).toHaveBeenCalledTimes(1);
    const { target } = rowsFor(query)[0].result;
    expect(open.mock.calls[0][0]).toBe(target.appId);
    if (target.args === undefined) {
      // One argument: not `{}` and not an explicit `undefined`.
      expect(open.mock.calls[0]).toHaveLength(1);
    } else {
      expect(open.mock.calls[0][1]).toEqual(target.args);
    }
  });
});

describe("no results", () => {
  it("says so outside the listbox and opens nothing on Enter", async () => {
    const open = spyOpen();
    mount();
    await focusField();
    await typeText("zzzz");
    expect(status().textContent).toBe(
      'No matches for "zzzz". Try a project name or a language like Python.',
    );
    expect(options()).toHaveLength(0);
    expect(expanded()).toBe("false");
    expect(panel().hidden).toBe(false);
    // The listbox is hidden and empty, and the status is not inside it.
    const list = document.getElementById(
      field().getAttribute("aria-controls")!,
    )!;
    expect(list.hidden).toBe(true);
    expect(list.contains(status())).toBe(false);

    expect(key("Enter")).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });

  it("clears the status when the text matches again", async () => {
    mount();
    await focusField();
    await typeText("zzzz");
    expect(status().textContent).not.toBe("");
    await typeText("python");
    expect(status().textContent).toBe("");
  });
});

describe("loading", () => {
  it("starts once, on a hover or a focus, and shows nothing while pending", async () => {
    const d = deferred();
    const load = vi.fn(() => d.promise);
    mount(load);
    fireEvent.pointerEnter(root());
    fireEvent.pointerEnter(root());
    act(() => field().focus());
    expect(load).toHaveBeenCalledTimes(1);

    await typeText("python");
    expect(options()).toHaveLength(0);
    expect(status().textContent).toBe("");
    expect(expanded()).toBe("false");
    expect(panel().hidden).toBe(true);

    await act(async () => d.resolve(engine));
    expect(options()[0].getAttribute("data-search-key")).toBe("skill:python");
    expect(selected()).toEqual([options()[0]]);
    expect(expanded()).toBe("true");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("opens the top row when the load lands after an Enter", async () => {
    const open = spyOpen();
    const d = deferred();
    mount(() => d.promise);
    await focusField();
    await typeText("python");
    expect(key("Enter")).toBe(false);
    expect(open).not.toHaveBeenCalled();

    await act(async () => d.resolve(engine));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]).toEqual(["skills", { item: "python" }]);
    expect(field().value).toBe("");
  });

  it("opens nothing if the text changed before the load landed", async () => {
    const open = spyOpen();
    const d = deferred();
    mount(() => d.promise);
    await focusField();
    await typeText("python");
    key("Enter");
    await typeText("pytho");
    await act(async () => d.resolve(engine));
    expect(open).not.toHaveBeenCalled();
    // The text it holds now is searched, and nothing is opened.
    expect(field().value).toBe("pytho");
    expect(options().length).toBeGreaterThan(0);
  });

  it("opens nothing if the field lost focus before the load landed", async () => {
    const open = spyOpen();
    const d = deferred();
    mount(() => d.promise);
    await focusField();
    await typeText("python");
    key("Enter");
    act(() => field().blur());
    await act(async () => d.resolve(engine));
    expect(open).not.toHaveBeenCalled();
    expect(field().value).toBe("python");
  });

  it("shows nothing for a failed load and tries again on the next focus", async () => {
    const first = deferred();
    const load = vi
      .fn<() => Promise<SearchEngine>>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(engine);
    mount(load);
    await focusField();
    await typeText("python");
    await act(async () => first.reject(new Error("offline")));
    expect(load).toHaveBeenCalledTimes(1);
    expect(options()).toHaveLength(0);
    expect(status().textContent).toBe("");
    expect(expanded()).toBe("false");

    // The failure is forgotten: a blur and a new focus load again.
    act(() => field().blur());
    await focusField();
    expect(load).toHaveBeenCalledTimes(2);
    expect(options()[0].getAttribute("data-search-key")).toBe("skill:python");
  });

  it("tries again on a change of text after a failure, and not before", async () => {
    const first = deferred();
    const load = vi
      .fn<() => Promise<SearchEngine>>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(engine);
    mount(load);
    await focusField();
    await typeText("py");
    await typeText("pyt");
    // Still loading: the keys did not start a second load.
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => first.reject(new Error("offline")));

    await typeText("pyth");
    expect(load).toHaveBeenCalledTimes(2);
    expect(options().length).toBeGreaterThan(0);
  });
});

describe("Escape", () => {
  it("clears the text, then closes the list, then gives focus back", async () => {
    mount();
    act(() => before().focus());
    await focusField();
    await typeText("abc");
    expect(document.activeElement).toBe(field());

    // Every step is prevented, so the kernel's closeAll() never also runs.
    expect(key("Escape")).toBe(false);
    expect(field().value).toBe("");
    expect(expanded()).toBe("true");
    expect(screen.getByRole("listbox", { name: "Try:" })).not.toBeNull();

    expect(key("Escape")).toBe(false);
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(field());

    expect(key("Escape")).toBe(false);
    expect(document.activeElement).toBe(before());
  });

  it("leaves focus on the body when the field was focused out of it", async () => {
    mount();
    (document.activeElement as HTMLElement | null)?.blur();
    await focusField();
    await typeText("abc");
    key("Escape");
    key("Escape");
    key("Escape");
    expect(document.activeElement).toBe(document.body);
  });

  it("blurs the field when what had focus before it is gone", async () => {
    // Outside React's tree, so removing it does not upset the unmount.
    const gone = document.createElement("button");
    document.body.append(gone);
    mount();
    act(() => gone.focus());
    await focusField();
    await typeText("abc");
    gone.remove();
    key("Escape");
    key("Escape");
    expect(document.activeElement).toBe(field());
    key("Escape");
    expect(document.activeElement).toBe(document.body);
  });
});

describe("the App Grid", () => {
  it("closes when the field takes focus, and keeps the focus", async () => {
    render(
      <>
        <button type="button">before</button>
        <SearchField load={ready} />
        <AppGrid />
      </>,
    );
    act(() => before().focus());
    act(() => os.shell.setActivitiesOpen(true));
    expect(document.activeElement?.getAttribute("data-app-grid-tile")).toBe(
      "projects",
    );

    await focusField();
    expect(useOS.getState().shell.activitiesOpen).toBe(false);
    // Not pulled back to the button that had it before the grid, which is what
    // the grid's old give-back, which always ran, would do.
    expect(document.activeElement).toBe(field());
    expect(expanded()).toBe("true");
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
  ])("%s from a button focuses the field and is prevented", async (_, init) => {
    mount();
    act(() => before().focus());
    expect(press(before(), "k", init)).toBe(false);
    await settle();
    expect(document.activeElement).toBe(field());
    // The focus opens the list, with the chips.
    expect(expanded()).toBe("true");
  });

  it("focuses the field on / from the body, and types nothing", async () => {
    mount();
    (document.activeElement as HTMLElement | null)?.blur();
    expect(press(document.body, "/")).toBe(false);
    await settle();
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe("");
  });

  it("takes / where it needs Shift, and not the ? above it", async () => {
    mount();
    expect(press(document.body, "/", { shiftKey: true })).toBe(false);
    await settle();
    expect(document.activeElement).toBe(field());

    act(() => field().blur());
    expect(press(document.body, "?", { shiftKey: true })).toBe(true);
    expect(document.activeElement).not.toBe(field());
  });

  it("leaves / to another text field", () => {
    mount();
    const input = document.createElement("input");
    const area = document.createElement("textarea");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    document.body.append(input, area, editable);
    try {
      for (const el of [input, area, editable]) {
        expect(press(el, "/"), el.tagName).toBe(true);
        expect(document.activeElement).not.toBe(field());
      }
    } finally {
      input.remove();
      area.remove();
      editable.remove();
    }
  });

  it("takes Ctrl+K from inside another text field", async () => {
    mount();
    const input = document.createElement("input");
    document.body.append(input);
    try {
      act(() => input.focus());
      expect(press(input, "k", { ctrlKey: true })).toBe(false);
      await settle();
      expect(document.activeElement).toBe(field());
    } finally {
      input.remove();
    }
  });

  it("closes the App Grid and a popover, and selects the text", async () => {
    mount();
    await focusField();
    await typeText("abc");
    act(() => field().blur());
    act(() => {
      os.shell.setActivitiesOpen(true);
      os.shell.setPopover("calendar");
    });

    expect(press(document.body, "k", { ctrlKey: true })).toBe(false);
    await settle();
    expect(useOS.getState().shell.activitiesOpen).toBe(false);
    expect(useOS.getState().shell.openPopover).toBeNull();
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe("abc");
    expect(field().selectionStart).toBe(0);
    expect(field().selectionEnd).toBe(3);
  });

  it("selects the typed text again on a repeated Ctrl+K", async () => {
    mount();
    await focusField();
    await typeText("abc");
    field().setSelectionRange(3, 3);

    expect(press(field(), "k", { ctrlKey: true })).toBe(false);
    await settle();
    expect(document.activeElement).toBe(field());
    expect(field().selectionStart).toBe(0);
    expect(field().selectionEnd).toBe(3);
  });

  it("reopens a list that Escape closed", async () => {
    mount();
    await focusField();
    key("Escape");
    expect(expanded()).toBe("false");

    // The field already has focus, so no focus event reopens it.
    press(field(), "k", { ctrlKey: true });
    await settle();
    expect(expanded()).toBe("true");
  });

  it("closes a real App Grid and moves focus to the field", async () => {
    render(
      <>
        <button type="button">before</button>
        <SearchField load={ready} />
        <AppGrid />
      </>,
    );
    act(() => before().focus());
    act(() => os.shell.setActivitiesOpen(true));
    const tile = document.querySelector('[data-app-grid-tile="projects"]');
    expect(document.activeElement).toBe(tile);

    expect(press(document.activeElement!, "k", { ctrlKey: true })).toBe(false);
    await settle();
    expect(useOS.getState().shell.activitiesOpen).toBe(false);
    expect(document.activeElement).toBe(field());
  });

  it("stops handling the keys when the field unmounts", () => {
    const { unmount } = mount();
    unmount();
    expect(press(document.body, "k", { ctrlKey: true })).toBe(true);
    expect(press(document.body, "/")).toBe(true);
  });
});
