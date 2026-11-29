// @vitest-environment node
import { describe, expect, it } from "vitest";
import { staticContent } from "@/content/static";
import {
  BANNER,
  blockText,
  COMMANDS,
  execute,
  FOLDERS,
  lineText,
  parse,
  PROMPT,
  type CommandResult,
  type Line,
  type Segment,
  type TerminalEnv,
} from "./commands";

// No DOM in this file: the engine is pure, and a call to `window` fails here.

const real: TerminalEnv = { content: staticContent };

/** The lines of a result that has exactly one `lines` block. */
function linesOf(result: CommandResult): readonly Line[] {
  expect(result.blocks).toHaveLength(1);
  const [block] = result.blocks;
  if (block.type !== "lines") throw new Error("expected a lines block");
  return block.lines;
}
const printed = (result: CommandResult): string[] =>
  linesOf(result).map(lineText);
const only = <T extends Segment["type"]>(
  lines: readonly Line[],
  type: T,
): Extract<Segment, { type: T }>[] =>
  lines.flatMap((l) =>
    l.filter((s): s is Extract<Segment, { type: T }> => s.type === type),
  );
/** The buttons of some lines as `[label, command]`. */
const runsOf = (lines: readonly Line[]): [string, string][] =>
  only(lines, "run").map((s) => [s.label, s.command]);

describe("the constants", () => {
  it("name the prompt, the commands and the folders", () => {
    expect(PROMPT).toBe("beself@beselfos:~$ ");
    expect(COMMANDS).toEqual([
      "help",
      "ls",
      "cat",
      "open",
      "search",
      "whoami",
      "contact",
      "neofetch",
      "clear",
      "exit",
      "sudo",
    ]);
    expect(FOLDERS).toEqual([
      "projects",
      "hackathons",
      "experience",
      "volunteer",
      "skills",
    ]);
  });
});

describe("the banner", () => {
  it("is T6's sentence, word for word", () => {
    expect(lineText(BANNER)).toBe(
      "BeselfOS terminal. Type help to see what you can do, ls to look around, or cat bash-shell to read about the Unix-style shell I wrote in C.",
    );
  });

  it("has three buttons: help, ls and cat bash-shell", () => {
    expect(runsOf([BANNER])).toEqual([
      ["help", "help"],
      ["ls", "ls"],
      ["cat bash-shell", "cat bash-shell"],
    ]);
    // Everything else is plain text: no link, no tone.
    expect(only([BANNER], "link")).toEqual([]);
    for (const s of only([BANNER], "text")) expect(s.tone).toBeUndefined();
  });

  it("offers a project that exists", () => {
    expect(staticContent.entry("bash-shell")).toBeDefined();
  });
});

describe("parse", () => {
  it("lowercases the name, keeps the word and the arguments as typed", () => {
    expect(parse("  LS   Projects/ ")).toEqual({
      name: "ls",
      word: "LS",
      args: ["Projects/"],
    });
    expect(parse("help")).toEqual({ name: "help", word: "help", args: [] });
  });

  it("splits on a tab as well as a space", () => {
    expect(parse("cat\tbash-shell  x")).toEqual({
      name: "cat",
      word: "cat",
      args: ["bash-shell", "x"],
    });
  });

  it("does not treat quotes as special", () => {
    expect(parse('search "a b"')?.args).toEqual(['"a', 'b"']);
  });

  it("gives null for a blank line", () => {
    expect(parse("")).toBeNull();
    expect(parse("   ")).toBeNull();
    expect(parse(" \t ")).toBeNull();
  });
});

describe("lineText and blockText", () => {
  it("join the segments, a button or a link by its label", () => {
    const line: Line = [
      { type: "text", text: "a ", tone: "bold" },
      { type: "run", label: "b", command: "ignored" },
      { type: "text", text: " c " },
      { type: "link", label: "d", href: "https://example.com/ignored" },
    ];
    expect(lineText(line)).toBe("a b c d");
    expect(lineText([])).toBe("");
  });

  it("put a line break between the lines of a block", () => {
    const one: Line = [{ type: "text", text: "one" }];
    const two: Line = [
      { type: "text", text: "t" },
      { type: "run", label: "wo", command: "two" },
    ];
    expect(blockText({ type: "lines", lines: [one, two] })).toBe("one\ntwo");
    expect(blockText({ type: "lines", lines: [] })).toBe("");
  });
});

describe("sudo", () => {
  const SUDO =
    "beself is not in the sudoers file. This incident will be reported.";

  it.each(["sudo", "sudo rm -rf /", "SUDO ls"])(
    "%s prints the line",
    async (input) => {
      const result = await execute(input, real);
      expect(printed(result)).toEqual([SUDO]);
      expect(result.effect).toBeUndefined();
      expect(runsOf(linesOf(result))).toEqual([]);
    },
  );
});

describe("a command that is not found", () => {
  it("echoes the first word as typed and offers help as a button", async () => {
    const result = await execute("foo", real);
    expect(printed(result)).toEqual([
      "foo: command not found. Type help to see the commands.",
    ]);
    expect(linesOf(result)).toEqual([
      [
        { type: "text", text: "foo: command not found. Type " },
        { type: "run", label: "help", command: "help" },
        { type: "text", text: " to see the commands." },
      ],
    ]);
    expect(result.effect).toBeUndefined();
  });

  it("keeps the case of the word, and ignores the rest of the line", async () => {
    expect(printed(await execute("Foo bar baz", real))).toEqual([
      "Foo: command not found. Type help to see the commands.",
    ]);
  });

  it.each([
    "history",
    "constructor",
    "toString",
    "__proto__",
    "hasOwnProperty",
  ])("%s is not a command", async (word) => {
    expect(printed(await execute(word, real))).toEqual([
      `${word}: command not found. Type help to see the commands.`,
    ]);
  });
});

describe("a blank line, clear and exit", () => {
  it.each(["", "   ", " \t "])(
    "%j prints nothing and has no effect",
    async (input) => {
      // toStrictEqual: an `effect: undefined` key would fail.
      expect(await execute(input, real)).toStrictEqual({ blocks: [] });
    },
  );

  it.each(["clear", "CLEAR", "clear now"])(
    "%s clears the screen",
    async (input) => {
      expect(await execute(input, real)).toStrictEqual({
        blocks: [],
        effect: { type: "clear" },
      });
    },
  );

  it.each(["exit", "Exit", "exit now"])(
    "%s closes the terminal",
    async (input) => {
      expect(await execute(input, real)).toStrictEqual({
        blocks: [],
        effect: { type: "exit" },
      });
    },
  );
});
