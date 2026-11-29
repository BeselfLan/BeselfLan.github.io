// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  EntryKindSchema,
  type Certification,
  type Entry,
  type EntryKind,
  type Profile,
  type Skill,
  type SkillCategory,
} from "@beself/content";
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

// Fixtures, for the rules the real data cannot pin.
function entry(id: string, kind: EntryKind, order: number, title = id): Entry {
  return {
    id,
    kind,
    title,
    period: { start: "2024" },
    tech: [],
    summary: "A summary.",
    bullets: [],
    links: {},
    icon: "box",
    featured: false,
    order,
  };
}
function skill(id: string, category: SkillCategory, name = id): Skill {
  return {
    id,
    name,
    category,
    icon: "box",
    color: "#123456",
    description: "d",
  };
}
/** The real content, with the named parts replaced. */
function envWith(
  over: {
    entries?: Entry[];
    skills?: Skill[];
    certifications?: Certification[];
    profile?: Partial<Profile>;
  } = {},
): TerminalEnv {
  const content = { ...staticContent };
  if (over.entries) {
    const entries = over.entries;
    // Setup, not an expected value: every kind is present, each sorted by order.
    const byKind = Object.fromEntries(
      EntryKindSchema.options.map((kind) => [
        kind,
        entries
          .filter((e) => e.kind === kind)
          .sort((a, b) => a.order - b.order),
      ]),
    ) as Record<EntryKind, Entry[]>;
    content.entries = () => entries;
    content.entriesByKind = () => byKind;
  }
  if (over.skills) {
    const skills = over.skills;
    content.skills = () => skills;
  }
  if (over.certifications) {
    const certifications = over.certifications;
    content.certifications = () => certifications;
  }
  if (over.profile) {
    const profile = { ...staticContent.profile(), ...over.profile };
    content.profile = () => profile;
  }
  return { content };
}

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

describe("help", () => {
  // usage, then the description; the usage is padded to 20 characters.
  const TABLE = [
    ["help", "show this list"],
    ["ls [folder]", "list the folders, or what is in one"],
    ["cat <id>", "show a project, a skill or about.txt"],
    ["open <id or words>", "open the best match in its app"],
    ["search <words>", "list up to 8 matches"],
    ["whoami", "show who I am"],
    ["contact", "show my email and GitHub"],
    ["neofetch", "show a summary with counts"],
    ["clear", "clear the screen"],
    ["exit", "close the terminal"],
  ] as const;

  it("prints ten rows, in order, with the descriptions in one column", async () => {
    const result = await execute("help", real);
    expect(printed(result)).toEqual(
      TABLE.map(([usage, description]) => usage.padEnd(20) + description),
    );
    for (const line of printed(result)) {
      expect(line.slice(20)).not.toMatch(/^\s/);
      expect(line[19]).toBe(" ");
    }
    expect(result.effect).toBeUndefined();
  });

  it("makes ls, whoami, contact and neofetch buttons that run the bare command", async () => {
    const rows = linesOf(await execute("help", real));
    expect(runsOf(rows)).toEqual([
      ["ls", "ls"],
      ["whoami", "whoami"],
      ["contact", "contact"],
      ["neofetch", "neofetch"],
    ]);
    // The button is the command word at the start of its row.
    for (const row of rows) {
      const [first] = row;
      if (first.type === "run")
        expect(lineText(row).startsWith(first.label)).toBe(true);
    }
    expect(only(rows, "link")).toEqual([]);
  });

  it("does not mention sudo or history", async () => {
    for (const line of printed(await execute("help", real))) {
      expect(line).not.toMatch(/sudo|history/i);
    }
  });

  it("lists every command that is not an easter egg, in COMMANDS order", async () => {
    const words = printed(await execute("help", real)).map(
      (l) => l.split(" ")[0],
    );
    expect(words).toEqual(COMMANDS.filter((c) => c !== "sudo"));
  });

  it("ignores arguments", async () => {
    expect(await execute("HELP me", real)).toEqual(await execute("help", real));
  });
});

describe("whoami", () => {
  it("prints the name in bold, then the tagline", async () => {
    const { name, tagline } = staticContent.profile();
    const result = await execute("whoami", real);
    expect(printed(result)).toEqual([name, tagline]);
    expect(linesOf(result)).toEqual([
      [{ type: "text", text: name, tone: "bold" }],
      [{ type: "text", text: tagline }],
    ]);
  });

  it("reads the profile from env.content", async () => {
    const env = envWith({
      profile: { name: "Ada Lovelace", tagline: "Analyst." },
    });
    expect(printed(await execute("whoami now", env))).toEqual([
      "Ada Lovelace",
      "Analyst.",
    ]);
  });
});

describe("contact", () => {
  it("prints the email and the GitHub link", async () => {
    const { email, github } = staticContent.profile();
    const rows = linesOf(await execute("contact", real));
    expect(rows).toHaveLength(2);
    const [first, second] = rows;
    expect(first[0]).toEqual({ type: "text", text: "Email:  " });
    expect(first.slice(1)).toEqual([
      { type: "link", label: email, href: `mailto:${email}` },
    ]);
    expect(second[0]).toEqual({ type: "text", text: "GitHub: " });
    expect(second).toHaveLength(2);
    const label = (second[1] as { label: string }).label;
    expect(second[1]).toMatchObject({ type: "link", href: github });
    // The bare URL: no protocol, no trailing slash.
    expect(label).not.toContain("://");
    expect(label).not.toMatch(/\/$/);
    expect(github).toContain(label);
  });

  it("strips a trailing slash from the label and leaves the href alone", async () => {
    const env = envWith({
      profile: {
        github: "https://github.com/someone/",
        email: "me@example.org",
      },
    });
    const rows = linesOf(await execute("contact", env));
    expect(rows.map(lineText)).toEqual([
      "Email:  me@example.org",
      "GitHub: github.com/someone",
    ]);
    expect(rows[1][1]).toEqual({
      type: "link",
      label: "github.com/someone",
      href: "https://github.com/someone/",
    });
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
