import { StrictMode } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appLookup } from "@/os/apps/registry";
import { installShortcuts } from "@/os/input/shortcuts";
import { Screen } from "@/os/screen/Screen";
import { focusedWindow, os, useOS } from "@/os/store";
import {
  setupBrowser,
  teardownBrowser,
} from "../../../tests/unit/window/mountLayer";
import { AppGrid, type AppGridMode } from "./AppGrid";

// Shortcuts installed by a test come off in afterEach.
let uninstall: (() => void) | null = null;

beforeEach(() => {
  setupBrowser();
  // setupBrowser installs a test lookup; these tests open the real apps.
  os.windows.setAppLookup(appLookup);
});
afterEach(() => {
  uninstall?.();
  uninstall = null;
  teardownBrowser();
});

function mount(mode?: AppGridMode, strict = false) {
  const tree = (
    <Screen>
      <button type="button">outside</button>
      <AppGrid mode={mode} />
    </Screen>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

const root = () => document.getElementById("desktop-app-grid")!;
const shell = () => useOS.getState().shell;
const openIds = () => useOS.getState().windows.items.map((w) => w.id);
const setOpen = (open: boolean) => act(() => os.shell.setActivitiesOpen(open));
const dialog = () => screen.getByRole("dialog", { name: "Applications" });
const tile = (id: string) =>
  dialog().querySelector<HTMLElement>(`[data-app-grid-tile="${id}"]`)!;
const tiles = () => [
  ...dialog().querySelectorAll<HTMLElement>("[data-app-grid-tile]"),
];
const focusedTile = () =>
  document.activeElement?.getAttribute("data-app-grid-tile");
// A key to whatever has focus. It returns false when the key was prevented.
const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement!, { key, ...init });
const tileNames = () =>
  within(dialog())
    .getAllByRole("button")
    .map((b) => b.textContent);
const outside = () => screen.getByRole("button", { name: "outside" });

describe("AppGrid", () => {
  it("is closed until Activities opens it", () => {
    mount();
    expect(root()).not.toBeNull();
    expect(root().hidden).toBe(true);
    expect(root().hasAttribute("data-app-grid")).toBe(true);
    // Nothing is mounted behind the hidden root.
    expect(root().childElementCount).toBe(0);
    expect(screen.queryByRole("searchbox")).toBeNull();

    setOpen(true);
    expect(root().hidden).toBe(false);
    expect(dialog().getAttribute("aria-modal")).toBe("true");
    expect(root().contains(dialog())).toBe(true);
    // The first tile has focus, so the arrow keys and Enter need no click. The
    // grid has no search field of its own: the top bar's finds apps too.
    expect(document.activeElement).toBe(tile("projects"));
    expect(within(dialog()).queryByRole("searchbox")).toBeNull();
    expect(within(dialog()).queryByRole("textbox")).toBeNull();
    expect(tileNames()).toEqual([
      "Projects",
      "Skills",
      "About",
      "Hello",
      "Terminal",
      "Browser",
    ]);
  });

  it("draws one tile per app with its icon and its name", () => {
    mount();
    setOpen(true);
    for (const id of [
      "projects",
      "skills",
      "about",
      "hello",
      "terminal",
      "browser",
    ]) {
      const tile = dialog().querySelector<HTMLElement>(
        `[data-app-grid-tile="${id}"]`,
      )!;
      expect(tile.tagName).toBe("BUTTON");
      const img = tile.querySelector("img")!;
      expect(img.getAttribute("src")).toBe(`/icons/apps/${id}.svg`);
      expect(img.getAttribute("width")).toBe("72");
    }
    // The video player is not an app of the grid.
    expect(screen.queryByRole("button", { name: "Video Player" })).toBeNull();
  });

  it("marks each tile with the app it opens, for the early fetch", () => {
    mount();
    setOpen(true);
    for (const t of tiles()) {
      expect(t.dataset.opensApp).toBe(t.dataset.appGridTile);
    }
  });

  it("moves between the tiles with the arrow keys, Home and End", () => {
    mount();
    setOpen(true);
    expect(focusedTile()).toBe("projects");
    const last = tiles().at(-1)!.getAttribute("data-app-grid-tile");

    // Every one of these keys is prevented, so the browser does not scroll.
    expect(press("ArrowRight")).toBe(false);
    expect(focusedTile()).toBe("skills");
    expect(press("ArrowDown")).toBe(false);
    expect(focusedTile()).toBe("about");
    expect(press("ArrowLeft")).toBe(false);
    expect(focusedTile()).toBe("skills");
    expect(press("ArrowUp")).toBe(false);
    expect(focusedTile()).toBe("projects");

    // Both ends wrap.
    expect(press("ArrowLeft")).toBe(false);
    expect(focusedTile()).toBe(last);
    expect(press("ArrowRight")).toBe(false);
    expect(focusedTile()).toBe("projects");
    expect(press("ArrowUp")).toBe(false);
    expect(focusedTile()).toBe(last);
    expect(press("ArrowDown")).toBe(false);
    expect(focusedTile()).toBe("projects");

    expect(press("End")).toBe(false);
    expect(focusedTile()).toBe(last);
    expect(press("Home")).toBe(false);
    expect(focusedTile()).toBe("projects");
  });

  it("ignores the arrow keys with a modifier or an IME, and other keys", () => {
    mount();
    setOpen(true);
    for (const init of [
      { altKey: true },
      { ctrlKey: true },
      { metaKey: true },
      { isComposing: true },
    ]) {
      expect(press("ArrowRight", init), JSON.stringify(init)).toBe(true);
      expect(focusedTile()).toBe("projects");
    }
    expect(press("a")).toBe(true);
    expect(focusedTile()).toBe("projects");
    expect(openIds()).toEqual([]);
    expect(shell().activitiesOpen).toBe(true);
  });

  it("launches the focused tile on Enter and closes", async () => {
    const user = userEvent.setup();
    mount();
    setOpen(true);

    // A real Enter on a button is a click; jsdom does not make one from a
    // dispatched keydown.
    await user.keyboard("{ArrowRight}{Enter}");
    expect(openIds()).toEqual(["skills"]);
    expect(shell().activitiesOpen).toBe(false);
    expect(root().hidden).toBe(true);
  });

  it("launches and closes on a tile click", () => {
    mount();
    setOpen(true);
    fireEvent.click(screen.getByRole("button", { name: "About" }));
    expect(openIds()).toEqual(["about"]);
    expect(focusedWindow(useOS.getState())?.appId).toBe("about");
    expect(shell().activitiesOpen).toBe(false);
    expect(root().hidden).toBe(true);
  });

  it("closes on a backdrop press without launching", () => {
    mount();
    setOpen(true);
    fireEvent.click(dialog());
    expect(openIds()).toEqual([]);
    expect(shell().activitiesOpen).toBe(false);

    // The gap between the tiles is backdrop.
    setOpen(true);
    const gap = screen.getByRole("button", {
      name: "Projects",
    }).parentElement!;
    fireEvent.click(gap);
    expect(shell().activitiesOpen).toBe(false);
    expect(openIds()).toEqual([]);
  });

  it("closes on Esc from a tile", () => {
    uninstall = installShortcuts();
    mount();
    setOpen(true);
    expect(document.activeElement).toBe(tile("projects"));
    press("Escape");
    expect(shell().activitiesOpen).toBe(false);
    expect(root().hidden).toBe(true);
  });

  it("closes on Super from a tile", () => {
    uninstall = installShortcuts();
    mount();
    setOpen(true);
    press("Meta", { metaKey: true });
    fireEvent.keyUp(document.activeElement!, { key: "Meta" });
    expect(shell().activitiesOpen).toBe(false);
  });

  it("starts every open on the first tile", () => {
    mount();
    setOpen(true);
    press("ArrowRight");
    expect(focusedTile()).toBe("skills");

    setOpen(false);
    setOpen(true);
    expect(focusedTile()).toBe("projects");
    expect(tileNames()).toEqual([
      "Projects",
      "Skills",
      "About",
      "Hello",
      "Terminal",
      "Browser",
    ]);
  });

  it.each([false, true])(
    "gives focus back to what had it, strict mode %s",
    (strict) => {
      uninstall = installShortcuts();
      mount(undefined, strict);
      outside().focus();
      expect(document.activeElement).toBe(outside());

      setOpen(true);
      expect(document.activeElement).toBe(tile("projects"));

      press("Escape");
      expect(shell().activitiesOpen).toBe(false);
      expect(document.activeElement).toBe(outside());
    },
  );

  it("leaves focus where it is when something outside took it", () => {
    mount();
    outside().focus();
    setOpen(true);
    expect(document.activeElement).toBe(tile("projects"));

    // The top bar's search field takes focus and closes the grid. The grid must
    // not pull focus back to what had it before.
    const field = document.createElement("input");
    document.body.append(field);
    try {
      field.focus();
      setOpen(false);
      expect(shell().activitiesOpen).toBe(false);
      expect(document.activeElement).toBe(field);
    } finally {
      field.remove();
    }
  });

  it("shows the apps grid in windows mode until thumbnails exist", () => {
    mount("windows");
    setOpen(true);
    expect(root().getAttribute("data-mode")).toBe("windows");
    expect(tileNames()).toEqual([
      "Projects",
      "Skills",
      "About",
      "Hello",
      "Terminal",
      "Browser",
    ]);
  });
});
