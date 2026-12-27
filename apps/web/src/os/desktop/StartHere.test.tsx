import { act, fireEvent, render, screen, within } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { staticContent } from "@/content/static";
import { installShortcuts } from "@/os/input/shortcuts";
import { Screen } from "@/os/screen/Screen";
import { focusedWindow, os, useOS } from "@/os/store";
import {
  register,
  setupBrowser,
  teardownBrowser,
  windowState,
} from "../../../tests/unit/window/mountLayer";
import {
  alphaOf,
  contrast,
  hex,
  over,
} from "../../../tests/unit/helpers/contrast";
import { Desktop } from "./Desktop";
import { START_HERE_HIDDEN_KEY } from "./startHere";

// The card inside the real desktop, over the store's own window rules. The
// windows are never drawn: the store holds what a click does, and the layer
// marker lets the paint order be read.

function mount() {
  return render(
    <Screen>
      <Desktop>
        <div data-testid="layer" />
      </Desktop>
    </Screen>,
  );
}

const card = () => document.querySelector<HTMLElement>("[data-start-here]");
const rowButton = (id: string) =>
  document.querySelector<HTMLElement>(`[data-start-here-row="${id}"]`)!;
const hideButton = () =>
  screen.getByRole("button", { name: "Hide Start here" });
const showApplications = () =>
  screen.getByRole("button", { name: "Show Applications" });
const focusedId = () => focusedWindow(useOS.getState())?.id;
const linkIn = (name: string) =>
  within(card()!).getByRole("link", { name }) as HTMLAnchorElement;

// Not the owner's addresses: a link typed into the component would show up.
const MADE_UP = {
  github: "https://github.example/someone",
  linkedin: "https://linkedin.example/in/someone",
  email: "someone@mail.example",
};
const spyProfile = (over: Partial<typeof MADE_UP> | { linkedin: undefined }) =>
  vi.spyOn(staticContent, "profile").mockReturnValue({
    ...staticContent.profile(),
    ...MADE_UP,
    ...over,
  });

beforeEach(() => {
  setupBrowser();
  sessionStorage.clear();
  register({ id: "projects" }, { id: "skills" }, { id: "about" }, { id: "a" });
});
afterEach(teardownBrowser);

describe("the Start here card", () => {
  it("is one complementary landmark with the title, the rows, the links and Hide, in order", () => {
    mount();
    const aside = screen.getByRole("complementary", { name: "Start here" });
    expect(aside).toBe(card());
    expect(
      within(aside).getByRole("heading", { name: "Start here", level: 2 }),
    ).toBeTruthy();

    // Read in document order, so a link placed after Hide fails.
    const controls = [...aside.querySelectorAll("button, a[href]")];
    expect(
      controls.map((c) => c.getAttribute("aria-label") ?? c.textContent),
    ).toEqual([
      "Projects What I've built, with demos and code",
      "Skills Languages, frameworks and tools I use",
      "Experience The roles I've held",
      "About Who I am, my education and how to reach me",
      "GitHub (opens in a new tab)",
      "LinkedIn (opens in a new tab)",
      "Email",
      "Hide Start here",
    ]);
    // The accessible name, as the role query computes it.
    for (const name of [
      "Projects What I've built, with demos and code",
      "Skills Languages, frameworks and tools I use",
      "Experience The roles I've held",
      "About Who I am, my education and how to reach me",
    ]) {
      expect(within(aside).getByRole("button", { name })).toBeTruthy();
    }
    const group = within(aside).getByRole("group", { name: "Links" });
    for (const name of [
      "GitHub (opens in a new tab)",
      "LinkedIn (opens in a new tab)",
      "Email",
    ]) {
      expect(within(group).getByRole("link", { name })).toBeTruthy();
    }
  });

  it("draws each row's dock icon as decoration", () => {
    mount();
    const images = [...card()!.querySelectorAll("img")];
    expect(images.map((i) => i.getAttribute("src"))).toEqual([
      "/icons/apps/projects.svg",
      "/icons/apps/skills.svg",
      "/icons/apps/projects.svg",
      "/icons/apps/about.svg",
    ]);
    for (const img of images) {
      expect(img.getAttribute("alt")).toBe("");
      expect(img.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("marks each row with the app it opens, not with the row's id", () => {
    mount();
    expect(
      ["projects", "skills", "experience", "about"].map(
        (id) => rowButton(id).dataset.opensApp,
      ),
    ).toEqual(["projects", "skills", "projects", "about"]);
  });

  it("has no button named Open, so the dock's tests still hold", () => {
    mount();
    expect(screen.queryAllByRole("button", { name: /^Open / })).toHaveLength(0);
  });

  it("opens nothing from a right-click, and the browser's menu does not show", () => {
    mount();
    for (const target of [card()!, rowButton("projects")]) {
      expect(fireEvent.contextMenu(target)).toBe(false);
      expect(useOS.getState().shell.contextMenu).toBeNull();
    }
  });

  it("leaves a link's right-click to the browser, and opens no desktop menu", () => {
    mount();
    expect(fireEvent.contextMenu(linkIn("Email"))).toBe(true);
    expect(useOS.getState().shell.contextMenu).toBeNull();
  });
});

describe("the links", () => {
  it("take their addresses from the content provider", () => {
    spyProfile({});
    mount();
    expect(
      [...card()!.querySelectorAll("a")].map((a) => a.getAttribute("href")),
    ).toEqual([
      MADE_UP.github,
      MADE_UP.linkedin,
      "mailto:someone@mail.example",
    ]);
  });

  it("leave LinkedIn out when the profile has none", () => {
    spyProfile({ linkedin: undefined });
    mount();
    expect(
      [...card()!.querySelectorAll("a")].map((a) => a.getAttribute("href")),
    ).toEqual([MADE_UP.github, "mailto:someone@mail.example"]);
  });

  it("open a new tab for the web pages, and not for Email", () => {
    mount();
    for (const name of [
      "GitHub (opens in a new tab)",
      "LinkedIn (opens in a new tab)",
    ]) {
      expect(linkIn(name).getAttribute("target")).toBe("_blank");
      expect(linkIn(name).getAttribute("rel")).toBe("noopener noreferrer");
    }
    expect(linkIn("Email").hasAttribute("target")).toBe(false);
    expect(linkIn("Email").hasAttribute("rel")).toBe(false);
  });
});

describe("the Experience row", () => {
  it("opens Projects on the Experience chip, from every state", () => {
    mount();

    // No window yet: Projects opens with the chip.
    fireEvent.click(rowButton("experience"));
    expect(windowState("projects")?.args).toEqual({ filter: "experience" });
    expect(focusedId()).toBe("projects");
    const first = windowState("projects")?.args;

    // The visitor chose another chip, opened another window, and minimised
    // Projects. The click restores it, in front, with new args. A dock-style
    // toggle would minimise it, and a plain focus would leave it hidden.
    act(() => void os.windows.openApp("projects", { filter: "all" }));
    act(() => void os.windows.openApp("a"));
    act(() => os.windows.minimizeWindow("projects"));
    expect(windowState("projects")?.status).toBe("minimized");

    fireEvent.click(rowButton("experience"));
    const win = windowState("projects");
    expect(win?.status).toBe("open");
    expect(focusedId()).toBe("projects");
    expect(win?.args).toEqual({ filter: "experience" });
    expect(win?.args).not.toBe(first);

    // A covered window comes forward on the chip too.
    act(() => void os.windows.openApp("projects", { filter: "all" }));
    act(() => void os.windows.openApp("a"));
    expect(focusedId()).toBe("a");
    fireEvent.click(rowButton("experience"));
    expect(focusedId()).toBe("projects");
    expect(windowState("projects")?.args).toEqual({ filter: "experience" });
  });

  it("does not minimise Projects when it is already in front", () => {
    mount();
    fireEvent.click(rowButton("experience"));
    fireEvent.click(rowButton("experience"));
    expect(windowState("projects")?.status).toBe("open");
    expect(focusedId()).toBe("projects");
  });
});

describe("the Projects row", () => {
  it("opens Projects on All, from every state", () => {
    mount();
    // Already open on another chip, then covered, then minimised.
    act(() => void os.windows.openApp("projects", { filter: "experience" }));
    act(() => void os.windows.openApp("a"));
    act(() => os.windows.minimizeWindow("projects"));
    expect(windowState("projects")?.status).toBe("minimized");

    fireEvent.click(rowButton("projects"));
    const first = windowState("projects")?.args;
    expect(windowState("projects")?.status).toBe("open");
    expect(focusedId()).toBe("projects");
    expect(first).toEqual({ filter: "all" });

    act(() => void os.windows.openApp("projects", { filter: "experience" }));
    act(() => void os.windows.openApp("a"));
    expect(focusedId()).toBe("a");
    fireEvent.click(rowButton("projects"));
    expect(focusedId()).toBe("projects");
    expect(windowState("projects")?.args).toEqual({ filter: "all" });
    expect(windowState("projects")?.args).not.toBe(first);
  });

  it("opens Projects on All when there is no window yet, and does not minimise it", () => {
    mount();
    fireEvent.click(rowButton("projects"));
    expect(windowState("projects")?.args).toEqual({ filter: "all" });
    fireEvent.click(rowButton("projects"));
    expect(windowState("projects")?.status).toBe("open");
    expect(focusedId()).toBe("projects");
  });
});

describe("the Skills and About rows", () => {
  it("open their apps", () => {
    mount();
    fireEvent.click(rowButton("skills"));
    expect(windowState("skills")?.status).toBe("open");
    expect(focusedId()).toBe("skills");
    fireEvent.click(rowButton("about"));
    expect(windowState("about")?.status).toBe("open");
    expect(focusedId()).toBe("about");
  });

  it("restore a minimised window to the top and keep its args", () => {
    mount();
    const args = { tab: "kept" };
    act(() => void os.windows.openApp("skills", args));
    act(() => void os.windows.openApp("a"));
    act(() => os.windows.minimizeWindow("skills"));
    expect(windowState("skills")?.status).toBe("minimized");

    fireEvent.click(rowButton("skills"));
    expect(windowState("skills")?.status).toBe("open");
    expect(focusedId()).toBe("skills");
    // No args are passed, so the stored ones are not replaced.
    expect(windowState("skills")?.args).toBe(args);
  });
});

describe("hiding", () => {
  it("removes the card, holds across a remount, and a new session shows it", () => {
    const first = mount();
    fireEvent.click(hideButton());
    expect(card()).toBeNull();
    expect(sessionStorage.getItem(START_HERE_HIDDEN_KEY)).toBe("1");

    // A reload in the same tab: a new desktop, the same session storage.
    first.unmount();
    const second = mount();
    expect(card()).toBeNull();

    // A new session.
    second.unmount();
    sessionStorage.clear();
    mount();
    expect(card()).not.toBeNull();
  });

  it("hands focus to Show Applications after a keyboard click, and not after a press", () => {
    const first = mount();
    fireEvent.click(hideButton(), { detail: 0 });
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(showApplications());

    first.unmount();
    sessionStorage.clear();
    mount();
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.click(hideButton(), { detail: 1 });
    expect(card()).toBeNull();
    expect(document.activeElement).not.toBe(showApplications());
  });
});

describe("where it sits", () => {
  it("paints after the signature and before the window layer, in the desktop root", () => {
    mount();
    const before = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const layer = document.querySelector('[data-testid="layer"]')!;
    const signature = document.querySelector("[data-signature]")!;
    expect(before(signature, card()!)).toBe(true);
    expect(before(card()!, layer)).toBe(true);
    expect(card()!.parentElement).toBe(layer.parentElement);
    // The card is under the bar, the dock, the toasts and the grid too.
    for (const sel of ["[data-topbar]", "[data-dock]", "[data-toasts]"]) {
      expect(before(card()!, document.querySelector(sel)!), sel).toBe(true);
    }
  });

  it("reports the laptop mode, and the fullscreen mode on a phone", () => {
    const laptop = mount();
    expect(card()!.getAttribute("data-mode")).toBe("laptop");
    laptop.unmount();
    teardownBrowser();

    setupBrowser({ fullscreen: true });
    sessionStorage.clear();
    mount();
    expect(card()!.getAttribute("data-mode")).toBe("fullscreen");
  });
});

describe("Alt+Tab", () => {
  it("ignores the card", () => {
    onTestFinished(installShortcuts());
    mount();
    act(() => {
      os.windows.openApp("a");
      os.windows.openApp("projects");
    });
    fireEvent.keyDown(document.body, { key: "Tab", altKey: true });
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(
      options.some((o) => (o.textContent ?? "").includes("Start here")),
    ).toBe(false);
  });
});

describe("contrast", () => {
  // The brightest stop of the wallpapers is #ff8a4d, in orange.svg, and axe
  // cannot measure text over an image. So the ratio is worked out here, from
  // the alphas in the card's own classes, with the panel over that backdrop.
  const BRIGHTEST = hex("#ff8a4d");
  const PANEL = hex("#1e1e1e");
  const FG = hex("#f7f7f7");

  it("reads at 4.5:1 over the brightest wallpaper", () => {
    mount();
    const aside = card()!;
    const alpha = alphaOf(aside.className, "bg-os-panel");
    expect(alpha, "no bg-os-panel/NN class on the card").not.toBe(null);
    const backdrop = over(PANEL, alpha!, BRIGHTEST);

    const texts = [
      aside.querySelector("h2")!,
      ...aside.querySelectorAll<HTMLElement>("button span span"),
      ...aside.querySelectorAll<HTMLElement>("a"),
    ];
    expect(texts).toHaveLength(1 + 4 * 2 + 3);
    for (const el of texts) {
      // No text-os-panel-fg/NN class means the full-strength colour.
      const own = alphaOf(el.className, "text-os-panel-fg") ?? 1;
      const ratio = contrast(over(FG, own, backdrop), backdrop);
      expect(
        ratio,
        `"${el.textContent}" is ${ratio.toFixed(2)}:1 over the brightest wallpaper`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("would fail with a see-through panel", () => {
    // The same maths at 20 percent: a line falls short, so the test above can fail.
    mount();
    const line = card()!.querySelector<HTMLElement>(
      "button span span:last-child",
    )!;
    const alpha = alphaOf(line.className, "text-os-panel-fg")!;
    const backdrop = over(PANEL, 0.2, BRIGHTEST);
    expect(contrast(over(FG, alpha, backdrop), backdrop)).toBeLessThan(4.5);
  });
});
