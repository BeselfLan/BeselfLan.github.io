import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PROMPT, type Block, type Line } from "./commands";
import { EntryView, type LogEntry } from "./TerminalOutput";

// The row markup, drawn from fixture entries: no engine and no content.

const lines = (...rows: Line[]): Block => ({ type: "lines", lines: rows });
const entry = (blocks: Block[], echo: string | null = null): LogEntry => ({
  id: 1,
  echo,
  blocks,
});

function draw(e: LogEntry, tabbable = true, onRun = vi.fn()) {
  const view = render(
    <EntryView entry={e} tabbable={tabbable} onRun={onRun} />,
  );
  return { ...view, onRun };
}

describe("a row", () => {
  it("keeps the height of one line when it is empty", () => {
    const { container } = draw(
      entry([
        lines([{ type: "text", text: "a" }], [], [{ type: "text", text: "b" }]),
      ]),
    );
    const rows = [...container.querySelectorAll("[data-terminal-line]")];
    expect(rows.map((r) => r.textContent)).toEqual(["a", "", "b"]);
    // Every row has the class, so a blank one is not squeezed to nothing.
    for (const row of rows) expect(row.classList).toContain("min-h-6");
  });

  it("keeps its spaces and wraps a long word", () => {
    const { container } = draw(
      entry([lines([{ type: "text", text: "a  b" }])]),
    );
    const row = container.querySelector("[data-terminal-line]");
    expect(row?.classList).toContain("whitespace-pre-wrap");
    expect(row?.classList).toContain("wrap-break-word");
  });

  it("draws the bold tone bold and the prompt tone green", () => {
    draw(
      entry([
        lines([
          { type: "text", text: "heading", tone: "bold" },
          { type: "text", text: "$", tone: "prompt" },
          { type: "text", text: "plain" },
        ]),
      ]),
    );
    expect(screen.getByText("heading").classList).toContain("font-bold");
    expect(screen.getByText("$").classList).toContain("text-green-400");
    const plain = screen.getByText("plain");
    expect(plain.classList).not.toContain("font-bold");
    expect(plain.classList).not.toContain("text-green-400");
  });
});

describe("a run", () => {
  const block = lines([
    { type: "run", label: "projects/", command: "ls projects" },
  ]);

  it("is a button named by its label that runs its command", () => {
    const { onRun } = draw(entry([block]));
    const button = screen.getByRole("button", { name: "projects/" });
    expect(button.getAttribute("type")).toBe("button");
    fireEvent.click(button);
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(onRun).toHaveBeenCalledWith("ls projects");
  });
});

describe("a link", () => {
  it("opens in a new tab and gives the page no opener", () => {
    draw(
      entry([
        lines([
          { type: "link", label: "github.com/x", href: "https://github.com/x" },
        ]),
      ]),
    );
    const link = screen.getByRole("link", { name: "github.com/x" });
    expect(link.getAttribute("href")).toBe("https://github.com/x");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });
});

describe("the Tab order (T4)", () => {
  const block = lines([
    { type: "run", label: "ls", command: "ls" },
    { type: "link", label: "site", href: "https://example.com/" },
  ]);
  const controls = () => [
    screen.getByRole("button", { name: "ls" }),
    screen.getByRole("link", { name: "site" }),
  ];

  it("takes a button and a link out of it when the entry is not the newest", () => {
    draw(entry([block]), false);
    for (const control of controls()) {
      expect(control.getAttribute("tabindex")).toBe("-1");
    }
  });

  it("leaves them alone when it is", () => {
    draw(entry([block]), true);
    for (const control of controls()) {
      expect(control.hasAttribute("tabindex")).toBe(false);
    }
  });
});

describe("the echo", () => {
  it("is absent when there is none", () => {
    const { container } = draw(entry([lines([])], null));
    expect(container.querySelector("[data-terminal-echo]")).toBeNull();
  });

  it("is the prompt in green, then the line as typed", () => {
    const { container } = draw(entry([], "ls"));
    const echo = container.querySelector("[data-terminal-echo]");
    expect(echo?.textContent).toBe("beself@beselfos:~$ ls");
    expect(echo?.textContent).toBe(`${PROMPT}ls`);
    expect(screen.getByText(PROMPT.trim()).classList).toContain(
      "text-green-400",
    );
  });

  it("keeps the trailing space of a blank line's prompt", () => {
    const { container } = draw(entry([], ""));
    expect(container.querySelector("[data-terminal-echo]")?.textContent).toBe(
      PROMPT,
    );
  });
});

describe("neofetch", () => {
  const block: Block = {
    type: "neofetch",
    logo: ["L1", "L2"],
    info: [[{ type: "text", text: "info line" }]],
  };

  it("hides the logo from a screen reader and keeps its lines", () => {
    const { container } = draw(entry([block]));
    const logo = container.querySelector("pre");
    expect(logo?.getAttribute("aria-hidden")).toBe("true");
    expect(logo?.textContent).toBe("L1\nL2");
    expect(logo?.classList).toContain("text-green-400");
  });

  it("puts the info rows outside the logo, in a row that stacks when narrow", () => {
    const { container } = draw(entry([block]));
    const info = screen.getByText("info line").closest("[data-terminal-line]");
    expect(info).not.toBeNull();
    expect(container.querySelector("pre")?.contains(info)).toBe(false);
    const row = container.querySelector("[data-terminal-neofetch]");
    expect(row?.contains(info)).toBe(true);
    expect(row?.classList).toContain("flex");
    expect(row?.classList).toContain("@max-[480px]:flex-col");
  });
});
