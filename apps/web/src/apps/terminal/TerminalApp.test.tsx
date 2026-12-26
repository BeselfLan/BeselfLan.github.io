import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { staticContent } from "@/content/static";
import type { AppApi } from "@/os/apps/types";
import {
  execute,
  lineText,
  PROMPT,
  type Block,
  type SearchFn,
  type TerminalEnv,
} from "./commands";
import { clearHistory } from "./history";
import TerminalApp from "./TerminalApp";

// The panel, drawn in jsdom with the real engine and the real search loader.
// The loader is wrapped so a test can hold a search shut, as SkillsApp.test.tsx
// wraps its stage loop: with `gate.shut` null every call goes straight through,
// and `gate.calls` collects each call the panel made.
const gate = vi.hoisted(() => ({
  shut: null as Promise<void> | null,
  calls: [] as Promise<unknown>[],
}));
vi.mock("./searchLoader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./searchLoader")>();
  return {
    ...actual,
    createTerminalSearch: (
      ...args: Parameters<typeof actual.createTerminalSearch>
    ): SearchFn => {
      const search = actual.createTerminalSearch(...args);
      return (query, limit) => {
        const call = (async () => {
          if (gate.shut) await gate.shut;
          return search(query, limit);
        })();
        gate.calls.push(call);
        return call;
      };
    },
  };
});

// The api is made of vi.fn()s, as tests/unit/apps/hello.test.tsx does it.

type Content = AppApi["content"];

function makeApi(content: Content = staticContent) {
  const mocks = {
    close: vi.fn(),
    minimize: vi.fn(),
    focus: vi.fn(),
    setTitle: vi.fn(),
    openApp: vi.fn(() => "window"),
    notify: vi.fn(),
  };
  const api = {
    ...mocks,
    content,
    media: { status: () => "unknown" },
  } as unknown as AppApi;
  return { api, mocks };
}

function mount(content?: Content) {
  const made = makeApi(content);
  const view = render(
    <TerminalApp windowId="terminal" args={{}} api={made.api} />,
  );
  return { ...made, ...view };
}

const log = () => screen.getByRole("log");
const input = () => screen.getByLabelText<HTMLInputElement>("Terminal command");
const root = () => document.querySelector<HTMLElement>("[data-terminal]")!;
const entries = () => [...log().querySelectorAll("[data-terminal-entry]")];
const entryText = (el: Element) => el.textContent ?? "";
const rowsOf = (el: Element) =>
  [...el.querySelectorAll("[data-terminal-line]")].map((r) => r.textContent);
const buttonsIn = (el: Element) =>
  within(el as HTMLElement).queryAllByRole("button");

function type(text: string) {
  fireEvent.change(input(), { target: { value: text } });
}
function enter() {
  return fireEvent.keyDown(input(), { key: "Enter" });
}
/** Types a line and presses Enter. The output comes later: await `entriesCount`. */
function submit(line: string) {
  type(line);
  enter();
}
/** Waits until the log has `n` entries. The first search load can be slow. */
const entriesCount = (n: number) =>
  waitFor(() => expect(entries()).toHaveLength(n), { timeout: 5000 });

/** The engine's own rows for a line: what the panel must show. */
async function engineRows(line: string): Promise<string[]> {
  const env: TerminalEnv = {
    content: staticContent,
    search: () => Promise.reject(new Error("not used")),
  };
  const { blocks } = await execute(line, env);
  return blocks.flatMap((b: Block) =>
    b.type === "lines" ? b.lines.map(lineText) : [],
  );
}

beforeEach(() => {
  clearHistory();
  gate.shut = null;
  gate.calls.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the first render", () => {
  it("shows the banner and nothing else", () => {
    mount();
    expect(log().textContent).toBe(
      "BeselfOS terminal. Type help to see what you can do, ls to look around, or cat bash-shell to read about the Unix-style shell I wrote in C.",
    );
    expect(entries()).toHaveLength(1);
  });

  it("has a button for help, ls and cat bash-shell, in that order", () => {
    mount();
    expect(buttonsIn(log()).map((b) => b.textContent)).toEqual([
      "help",
      "ls",
      "cat bash-shell",
    ]);
  });

  it("is a polite log that does not hold the input", () => {
    mount();
    expect(log().getAttribute("aria-live")).toBe("polite");
    expect(log().getAttribute("aria-label")).toBe("Terminal output");
    expect(log().contains(input())).toBe(false);
    expect(root().contains(input())).toBe(true);
  });

  it("puts the prompt before the input and hides it from a screen reader", () => {
    mount();
    const prompt = input().previousElementSibling;
    expect(prompt?.textContent).toBe(PROMPT);
    expect(prompt?.getAttribute("aria-hidden")).toBe("true");
    expect(prompt?.classList).toContain("text-green-400");
  });
});

describe("the input", () => {
  it("is a labelled text field that a phone leaves alone", () => {
    mount();
    const field = input();
    expect(field.getAttribute("type")).toBe("text");
    expect(field.getAttribute("aria-label")).toBe("Terminal command");
    expect(field.getAttribute("autocapitalize")).toBe("off");
    expect(field.getAttribute("autocorrect")).toBe("off");
    expect(field.getAttribute("spellcheck")).toBe("false");
    expect(field.getAttribute("autocomplete")).toBe("off");
    // 16 px, so that iOS does not zoom when it takes focus.
    expect(field.classList).toContain("text-base");
  });
});

describe("a banner button", () => {
  it("runs its command and prints the echo and the folders", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "ls" }));
    await entriesCount(2);
    const [, ls] = entries();
    expect(entryText(ls).startsWith("beself@beselfos:~$ ls")).toBe(true);
    expect(ls.querySelector("[data-terminal-echo]")?.textContent).toBe(
      "beself@beselfos:~$ ls",
    );
    expect(buttonsIn(ls).map((b) => b.textContent)).toEqual([
      "projects/",
      "hackathons/",
      "experience/",
      "volunteer/",
      "skills/",
      "about.txt",
    ]);
  });
});

describe("typing a line", () => {
  it("runs it on Enter, prints the engine's rows and empties the input", async () => {
    mount();
    submit("cat trivia-knockouts");
    expect(input().value).toBe("");
    await entriesCount(2);
    const [, cat] = entries();
    const rows = rowsOf(cat);
    expect(rows).toEqual(await engineRows("cat trivia-knockouts"));
    expect(rows).toContain(staticContent.entry("trivia-knockouts")!.summary);
    expect(rows).toContain("");
    // A blank row keeps its line (#180 verdict).
    const blanks = [...cat.querySelectorAll("[data-terminal-line]")].filter(
      (r) => r.textContent === "",
    );
    expect(blanks.length).toBeGreaterThan(0);
    for (const row of blanks) expect(row.classList).toContain("min-h-6");
  });

  it("prints only the prompt for a blank line", async () => {
    mount();
    enter();
    await entriesCount(2);
    const [, blank] = entries();
    expect(entryText(blank)).toBe("beself@beselfos:~$ ");
    expect(rowsOf(blank)).toEqual([]);
  });

  it("keeps the old output above the new", async () => {
    mount();
    submit("whoami");
    await entriesCount(2);
    submit("ls");
    await entriesCount(3);
    const [, who, ls] = entries();
    expect(entryText(who)).toContain("whoami");
    expect(entryText(ls)).toContain("ls");
  });
});

describe("the Tab order of the buttons (T4)", () => {
  it("keeps only the newest entry's buttons tabbable", async () => {
    mount();
    submit("ls");
    await entriesCount(2);
    submit("ls hackathons");
    await entriesCount(3);

    const [banner, first, newest] = entries();
    for (const old of [banner, first]) {
      expect(buttonsIn(old).length).toBeGreaterThan(0);
      for (const b of buttonsIn(old)) {
        expect(b.getAttribute("tabindex")).toBe("-1");
      }
    }
    expect(buttonsIn(newest).length).toBeGreaterThan(0);
    for (const b of buttonsIn(newest)) {
      expect(b.hasAttribute("tabindex")).toBe(false);
    }
  });

  it("leaves the banner's buttons tabbable until the first run", () => {
    mount();
    for (const b of buttonsIn(log())) {
      expect(b.hasAttribute("tabindex")).toBe(false);
    }
  });
});

describe("links", () => {
  it("open in a new tab with no opener", async () => {
    mount();
    submit("contact");
    await entriesCount(2);
    const [, contact] = entries();
    const links = within(contact as HTMLElement).getAllByRole("link");
    expect(links).toHaveLength(3);
    const profile = staticContent.profile();
    expect(links[0].getAttribute("href")).toBe(`mailto:${profile.email}`);
    expect(links[1].getAttribute("href")).toBe(profile.github);
    expect(links[2].getAttribute("href")).toBe(
      "https://www.linkedin.com/in/beselflan/",
    );
    for (const link of links) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });
});

describe("the effects", () => {
  it("open python opens Skills on python and says so", async () => {
    const { mocks } = mount();
    submit("open python");
    await entriesCount(2);
    expect(mocks.openApp).toHaveBeenCalledTimes(1);
    expect(mocks.openApp).toHaveBeenCalledWith("skills", { item: "python" });
    expect(log().textContent).toContain("Opening Python...");
  });

  it("opens an app that takes no args with exactly one argument", async () => {
    const { mocks } = mount();
    submit("open utm");
    await entriesCount(2);
    expect(mocks.openApp.mock.calls).toEqual([["about"]]);
  });

  it("exit closes the window once and opens nothing", async () => {
    const { mocks } = mount();
    submit("exit");
    await entriesCount(2);
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(mocks.openApp).not.toHaveBeenCalled();
  });

  it("clear empties the log, the banner included", async () => {
    mount();
    submit("whoami");
    await entriesCount(2);
    submit("clear");
    await entriesCount(0);
    expect(log().children).toHaveLength(0);
    expect(log().textContent).toBe("");
  });

  it("goes on printing after a clear", async () => {
    mount();
    submit("clear");
    await entriesCount(0);
    submit("whoami");
    await entriesCount(1);
    expect(entryText(entries()[0])).toContain("whoami");
  });
});

describe("the queue", () => {
  it("prints each run in the order it was submitted", async () => {
    mount();
    // `open` waits for the search to load; `whoami` needs no wait.
    submit("open python");
    submit("whoami");
    await entriesCount(3);
    const [, open, who] = entries();
    expect(entryText(open)).toContain("Opening Python...");
    expect(entryText(who)).toContain("whoami");
  });
});

describe("a window closed while a run waits", () => {
  /** Shuts the search, and gives back the function that lets it go. */
  function shutGate(): () => void {
    let release!: () => void;
    gate.shut = new Promise<void>((resolve) => {
      release = resolve;
    });
    return release;
  }

  it("applies no effect and prints nothing", async () => {
    const release = shutGate();
    const { mocks, unmount } = mount();
    submit("open python");
    // The run is waiting for the search: that is the case under test.
    await waitFor(() => expect(gate.calls).toHaveLength(1));
    unmount();
    release();
    await Promise.allSettled(gate.calls);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.openApp).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it("starts no run that was queued behind it", async () => {
    const release = shutGate();
    const { mocks, unmount } = mount();
    submit("open python");
    submit("search java");
    await waitFor(() => expect(gate.calls).toHaveLength(1));
    unmount();
    release();
    await Promise.allSettled(gate.calls);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The queued search never called the search, and the open never ran.
    expect(gate.calls).toHaveLength(1);
    expect(mocks.openApp).not.toHaveBeenCalled();
  });
});

describe("a run that fails", () => {
  it("prints a failure line when api.openApp throws, then runs the next line", async () => {
    const { mocks } = mount();
    mocks.openApp.mockImplementationOnce(() => {
      throw new Error("unknown app");
    });
    submit("open python");
    submit("ls");
    await entriesCount(3);
    const [, open, ls] = entries();
    expect(entryText(open)).toContain("open: something went wrong. Try again.");
    expect(log().textContent).not.toContain("Opening Python...");
    expect(buttonsIn(ls)).toHaveLength(6);
  });

  it("prints a failure line when the content throws, then runs the next line", async () => {
    mount({
      ...staticContent,
      profile: () => {
        throw new Error("boom");
      },
    });
    submit("whoami");
    submit("ls");
    await entriesCount(3);
    const [, who, ls] = entries();
    expect(rowsOf(who)).toEqual(["whoami: something went wrong. Try again."]);
    expect(buttonsIn(ls)).toHaveLength(6);
  });
});

describe("scrolling", () => {
  function stubBox() {
    Object.defineProperty(root(), "scrollHeight", {
      configurable: true,
      value: 1000,
    });
    Object.defineProperty(root(), "clientHeight", {
      configurable: true,
      value: 200,
    });
  }

  it("follows the output while the visitor is at the bottom", async () => {
    mount();
    stubBox();
    submit("whoami");
    await entriesCount(2);
    expect(root().scrollTop).toBe(1000);
  });

  it("stays where it is after the visitor scrolled up", async () => {
    mount();
    stubBox();
    root().scrollTop = 0;
    fireEvent.scroll(root());
    submit("whoami");
    await entriesCount(2);
    expect(root().scrollTop).toBe(0);
  });

  it("counts a few pixels from the bottom as the bottom", async () => {
    mount();
    stubBox();
    root().scrollTop = 795;
    fireEvent.scroll(root());
    submit("whoami");
    await entriesCount(2);
    expect(root().scrollTop).toBe(1000);
  });

  it("follows again once the visitor scrolls back down", async () => {
    mount();
    stubBox();
    root().scrollTop = 0;
    fireEvent.scroll(root());
    root().scrollTop = 800;
    fireEvent.scroll(root());
    submit("whoami");
    await entriesCount(2);
    expect(root().scrollTop).toBe(1000);
  });
});

/** A keydown on the input. False when the page's default was prevented. */
function key(k: string, init: KeyboardEventInit = {}) {
  return fireEvent.keyDown(input(), { key: k, ...init });
}

describe("Tab (T1)", () => {
  it("completes the last word and prevents the browser's Tab", () => {
    mount();
    type("cat tri");
    expect(key("Tab")).toBe(false);
    expect(input().value).toBe("cat trivia-knockouts ");
  });

  it("completes a first word", () => {
    mount();
    type("neo");
    expect(key("Tab")).toBe(false);
    expect(input().value).toBe("neofetch ");
  });

  it.each([
    ["an empty input", ""],
    ["a word with no single completion", "c"],
    ["a word nothing starts with", "zzz"],
    ["a line that ends in a space", "cat trivia-knockouts "],
  ])("does not trap focus on %s", (_, line) => {
    mount();
    type(line);
    expect(key("Tab")).toBe(true);
    expect(input().value).toBe(line);
  });

  it("is never captured with Shift, Ctrl, Alt or Meta", () => {
    mount();
    type("cat tri");
    for (const init of [
      { shiftKey: true },
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
    ]) {
      expect(key("Tab", init)).toBe(true);
      expect(input().value).toBe("cat tri");
    }
  });

  it("leaves Tab to the browser when the caret is not at the end", () => {
    mount();
    type("cat tri");
    input().setSelectionRange(0, 0);
    expect(key("Tab")).toBe(true);
    expect(input().value).toBe("cat tri");
  });

  it("leaves Tab to the browser when text is selected", () => {
    mount();
    type("cat tri");
    input().setSelectionRange(4, 7);
    expect(key("Tab")).toBe(true);
    expect(input().value).toBe("cat tri");
  });

  it("lets the next Tab through once the word is complete", () => {
    mount();
    type("cat tri");
    expect(key("Tab")).toBe(false);
    expect(key("Tab")).toBe(true);
    expect(input().value).toBe("cat trivia-knockouts ");
  });

  it("does not stop the key reaching the desktop's listeners", () => {
    mount();
    // The desktop's focusOrder listens on `document`, and it skips a Tab that
    // was prevented, so it must hear the key and see that.
    const seen: { key: string; prevented: boolean }[] = [];
    const heard = (e: KeyboardEvent) =>
      seen.push({ key: e.key, prevented: e.defaultPrevented });
    document.addEventListener("keydown", heard);
    try {
      type("cat tri");
      key("Tab");
      key("ArrowUp");
      expect(seen).toEqual([
        { key: "Tab", prevented: true },
        { key: "ArrowUp", prevented: true },
      ]);
    } finally {
      document.removeEventListener("keydown", heard);
    }
  });
});

describe("the history", () => {
  it("walks back with Up, forward with Down, and returns to the draft", async () => {
    mount();
    submit("whoami");
    await entriesCount(2);
    submit("ls");
    await entriesCount(3);
    type("dr");

    expect(key("ArrowUp")).toBe(false);
    expect(input().value).toBe("ls");
    key("ArrowUp");
    expect(input().value).toBe("whoami");
    // At the oldest line it stays.
    key("ArrowUp");
    expect(input().value).toBe("whoami");

    expect(key("ArrowDown")).toBe(false);
    expect(input().value).toBe("ls");
    key("ArrowDown");
    expect(input().value).toBe("dr");
    // Past the newest line it stays on the draft.
    key("ArrowDown");
    expect(input().value).toBe("dr");
  });

  it("does nothing with Up and Down while it is empty", () => {
    mount();
    type("dr");
    key("ArrowUp");
    expect(input().value).toBe("dr");
    key("ArrowDown");
    expect(input().value).toBe("dr");
  });

  it("is kept when the window is closed and opened again", async () => {
    const first = mount();
    submit("ls");
    await entriesCount(2);
    first.unmount();

    mount();
    expect(entries()).toHaveLength(1);
    key("ArrowUp");
    expect(input().value).toBe("ls");
  });

  it("gets a line that a button ran, and leaves the input's text alone", async () => {
    mount();
    type("dr");
    fireEvent.click(screen.getByRole("button", { name: "help" }));
    await entriesCount(2);
    expect(input().value).toBe("dr");
    key("ArrowUp");
    expect(input().value).toBe("help");
  });

  it("starts again from the newest line after a button run", async () => {
    mount();
    submit("whoami");
    await entriesCount(2);
    submit("ls");
    await entriesCount(3);
    key("ArrowUp");
    expect(input().value).toBe("ls");

    fireEvent.click(screen.getByRole("button", { name: "help" }));
    await entriesCount(4);
    key("ArrowUp");
    expect(input().value).toBe("help");
  });

  it("starts again from the newest line after Enter", async () => {
    mount();
    submit("whoami");
    await entriesCount(2);
    key("ArrowUp");
    expect(input().value).toBe("whoami");
    enter();
    await entriesCount(3);
    expect(input().value).toBe("");
    // A line is stored as typed, so the same line is there twice.
    key("ArrowUp");
    key("ArrowUp");
    expect(input().value).toBe("whoami");
  });

  it("has no entry for a blank line", async () => {
    mount();
    enter();
    await entriesCount(2);
    key("ArrowUp");
    expect(input().value).toBe("");
  });

  it("does not move with a modifier held", async () => {
    mount();
    submit("ls");
    await entriesCount(2);
    for (const k of ["ArrowUp", "ArrowDown"]) {
      for (const init of [
        { shiftKey: true },
        { ctrlKey: true },
        { altKey: true },
        { metaKey: true },
      ]) {
        expect(key(k, init)).toBe(true);
        expect(input().value).toBe("");
      }
    }
  });
});

describe("the other keys", () => {
  it("handles no Ctrl+C, no Ctrl+L and no Escape (T2)", () => {
    mount();
    type("ls");
    for (const k of ["c", "l", "Escape"]) {
      expect(key(k, k === "Escape" ? {} : { ctrlKey: true })).toBe(true);
    }
    expect(input().value).toBe("ls");
  });

  it("ignores a key while an IME composes", async () => {
    mount();
    type("whoami");
    key("Enter", { isComposing: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(entries()).toHaveLength(1);
    expect(input().value).toBe("whoami");

    type("c");
    expect(key("Tab", { isComposing: true })).toBe(true);
    type("cat tri");
    expect(key("Tab", { isComposing: true })).toBe(true);
    expect(input().value).toBe("cat tri");
  });

  it("takes the Enter that runs a line, so a keypress cannot reach the next focus", () => {
    // `exit` closes the window and moves focus to the dock icon before the
    // browser sends the keypress. Prevented, the keypress never fires, so it
    // cannot press that icon and open the Terminal again (#182).
    mount();
    type("whoami");
    expect(key("Enter")).toBe(false);
    // An Enter that runs nothing is left to the browser.
    type("whoami");
    expect(key("Enter", { ctrlKey: true })).toBe(true);
    expect(key("Enter", { isComposing: true })).toBe(true);
  });

  it("does not run on Enter with Ctrl, Alt or Meta", async () => {
    mount();
    type("whoami");
    for (const init of [
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
    ]) {
      key("Enter", init);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(entries()).toHaveLength(1);
    expect(input().value).toBe("whoami");
  });
});

// The fullscreen query matches on a phone (D4); on a laptop it does not.
function stubScreen(fullscreen: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: fullscreen })),
  );
}
const bannerText = () => screen.getByText(/^BeselfOS terminal\. Type/);
const focused = () => document.activeElement;

describe("focus on open (T3)", () => {
  it("goes to the input on a laptop, without scrolling", () => {
    stubScreen(false);
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    mount();
    expect(focused()).toBe(input());
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("stays off the input on a phone, so no keyboard opens", () => {
    stubScreen(true);
    mount();
    expect(focused()).not.toBe(input());
  });

  it("stays off the input, and does not throw, with no matchMedia", () => {
    expect(typeof window.matchMedia).toBe("undefined");
    expect(() => mount()).not.toThrow();
    expect(focused()).not.toBe(input());
  });
});

describe("a click on the panel", () => {
  it("focuses the input on a laptop, from the output text or the padding", () => {
    stubScreen(false);
    mount();
    input().blur();
    expect(focused()).not.toBe(input());

    fireEvent.click(bannerText());
    expect(focused()).toBe(input());

    input().blur();
    fireEvent.click(root());
    expect(focused()).toBe(input());
  });

  it("leaves the focus alone while text is selected, so it can be copied (T2)", () => {
    stubScreen(false);
    mount();
    input().blur();
    vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: false,
    } as Selection);
    fireEvent.click(bannerText());
    expect(focused()).not.toBe(input());
  });

  it("focuses it again once the selection is gone", () => {
    stubScreen(false);
    mount();
    input().blur();
    const selection = vi
      .spyOn(window, "getSelection")
      .mockReturnValue({ isCollapsed: false } as Selection);
    fireEvent.click(bannerText());
    expect(focused()).not.toBe(input());

    selection.mockReturnValue({ isCollapsed: true } as Selection);
    fireEvent.click(bannerText());
    expect(focused()).toBe(input());
  });

  it("does not focus the input on a phone: a tap on the output opens no keyboard", async () => {
    stubScreen(true);
    mount();
    expect(focused()).not.toBe(input());
    await userEvent.click(bannerText());
    expect(focused()).not.toBe(input());
    fireEvent.click(root());
    expect(focused()).not.toBe(input());
  });

  it("focuses the input on a phone only when the input itself is tapped", async () => {
    stubScreen(true);
    mount();
    await userEvent.click(bannerText());
    expect(focused()).not.toBe(input());
    await userEvent.click(input());
    expect(focused()).toBe(input());
  });

  it("runs a button on a laptop and leaves the focus on that button", async () => {
    stubScreen(false);
    mount();
    expect(focused()).toBe(input());
    const ls = screen.getByRole("button", { name: "ls" });
    await userEvent.click(ls);
    await entriesCount(2);
    expect(entries()[1].textContent).toContain("beself@beselfos:~$ ls");
    expect(focused()).toBe(ls);
    expect(focused()).not.toBe(input());
  });

  it("runs a button on a phone and leaves the focus on that button", async () => {
    stubScreen(true);
    mount();
    const ls = screen.getByRole("button", { name: "ls" });
    await userEvent.click(ls);
    await entriesCount(2);
    expect(focused()).toBe(ls);
  });

  it("does not take a click on a link", async () => {
    stubScreen(false);
    mount();
    submit("contact");
    await entriesCount(2);
    const link = screen.getAllByRole("link")[0];
    // jsdom does not navigate; the click must still not move focus to the input.
    link.addEventListener("click", (e) => e.preventDefault());
    input().blur();
    fireEvent.click(link);
    expect(focused()).not.toBe(input());
  });
});

describe("neofetch", () => {
  it("stacks the logo above the info in a narrow panel and hides the logo", async () => {
    mount();
    submit("neofetch");
    await entriesCount(2);
    const [, fetch] = entries();

    const { blocks } = await execute("neofetch", {
      content: staticContent,
      search: () => Promise.reject(new Error("not used")),
    });
    const block = blocks[0];
    if (block.type !== "neofetch") throw new Error("expected a neofetch block");

    const logo = fetch.querySelector("pre");
    expect(logo?.getAttribute("aria-hidden")).toBe("true");
    expect(logo?.textContent).toBe(block.logo.join("\n"));

    const rows = rowsOf(fetch);
    expect(rows).toEqual(block.info.map(lineText));
    expect(rows[0]).toBe("beself@beselfos");
    for (const row of fetch.querySelectorAll("[data-terminal-line]")) {
      expect(logo?.contains(row)).toBe(false);
    }

    const flex = fetch.querySelector("[data-terminal-neofetch]");
    expect(flex?.classList).toContain("@max-[480px]:flex-col");
    // The container the query measures.
    expect(root().classList).toContain("@container");
  });
});
