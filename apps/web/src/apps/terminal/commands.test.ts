// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { buildSearchIndex, type SearchResult } from "@/lib/search";
import {
  content as packageContent,
  skillsWithUsage,
  type Certification,
  type Education,
  type Entry,
  type EntryKind,
  type Hobby,
  type Profile,
  type Skill,
  type SkillCategory,
} from "@beself/content";
import { EntryKindSchema, SkillCategorySchema } from "@beself/content/schema";
import { staticContent } from "@/content/static";
import {
  BANNER,
  blockText,
  COMMANDS,
  complete,
  execute,
  FOLDERS,
  lineText,
  parse,
  PROMPT,
  type CommandResult,
  type Line,
  type Segment,
  type SearchFn,
  type TerminalEnv,
} from "./commands";
import { createTerminalSearch } from "./searchLoader";

// No DOM in this file: the engine is pure, and a call to `window` fails here.

// The real content and the real search, through the real loader.
const real: TerminalEnv = {
  content: staticContent,
  search: createTerminalSearch(staticContent),
};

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
    education?: Education[];
    hobbies?: Hobby[];
    profile?: Partial<Profile>;
    search?: SearchFn;
  } = {},
): TerminalEnv {
  const content = { ...staticContent };
  if (over.entries || over.skills) {
    // Setup, not an expected value: `entry`, `skill` and `skillsWithUsage`
    // follow the fixture lists, so `cat` reads the fixtures and not the real
    // content. `skillsWithUsage` is the content package's own function.
    const entries = over.entries ?? staticContent.entries();
    const skills = over.skills ?? staticContent.skills();
    content.entry = (id) => entries.find((e) => e.id === id);
    content.skill = (id) => skills.find((s) => s.id === id);
    const usage = skillsWithUsage({
      ...packageContent,
      entries: [...entries],
      skills: [...skills],
    });
    content.skillsWithUsage = () => usage;
  }
  if (over.education) {
    const education = over.education;
    content.education = () => education;
  }
  if (over.hobbies) {
    const hobbies = over.hobbies;
    content.hobbies = () => hobbies;
  }
  if (over.entries) {
    const entries = over.entries;
    // Setup, not an expected value: every kind is present, each sorted by
    // order. The lists are frozen, as the provider says apps must treat them:
    // a command that sorts one in place throws.
    const byKind = Object.fromEntries(
      EntryKindSchema.options.map((kind) => [
        kind,
        Object.freeze(
          entries
            .filter((e) => e.kind === kind)
            .sort((a, b) => a.order - b.order),
        ),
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
  return { content, search: over.search ?? createTerminalSearch(content) };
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
    ["contact", "show my email, GitHub and LinkedIn"],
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
  it("prints the email, GitHub and LinkedIn links in one column", async () => {
    const { email, github } = staticContent.profile();
    const rows = linesOf(await execute("contact", real));
    expect(rows.map(lineText)).toEqual([
      `Email:    ${email}`,
      "GitHub:   github.com/BeselfLan",
      "LinkedIn: linkedin.com/in/beselflan",
    ]);
    expect(rows.map((row) => row[1])).toEqual([
      { type: "link", label: email, href: `mailto:${email}` },
      { type: "link", label: "github.com/BeselfLan", href: github },
      {
        type: "link",
        label: "linkedin.com/in/beselflan",
        href: "https://www.linkedin.com/in/beselflan/",
      },
    ]);
  });

  it("strips a trailing slash from the label and leaves the href alone", async () => {
    const env = envWith({
      profile: {
        github: "https://github.com/someone/",
        linkedin: undefined,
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

describe("ls", () => {
  it("prints the folders and about.txt on one line", async () => {
    const result = await execute("ls", real);
    expect(printed(result)).toEqual([
      "projects/  hackathons/  experience/  volunteer/  skills/  about.txt",
    ]);
    expect(result.effect).toBeUndefined();
  });

  it("makes each name a button", async () => {
    expect(runsOf(linesOf(await execute("ls", real)))).toEqual([
      ["projects/", "ls projects"],
      ["hackathons/", "ls hackathons"],
      ["experience/", "ls experience"],
      ["volunteer/", "ls volunteer"],
      ["skills/", "ls skills"],
      ["about.txt", "cat about.txt"],
    ]);
  });

  it("has a folder button for every folder in FOLDERS", async () => {
    const commands = runsOf(linesOf(await execute("ls", real))).map(
      ([, command]) => command,
    );
    expect(commands.slice(0, -1)).toEqual(FOLDERS.map((f) => `ls ${f}`));
  });
});

/** The ids, labels and printed titles of an `ls <folder>` listing. */
async function listing(input: string, env: TerminalEnv = real) {
  const rows = linesOf(await execute(input, env));
  const ids = runsOf(rows);
  return {
    rows,
    ids: ids.map(([label]) => label),
    commands: ids.map(([, c]) => c),
  };
}
const byOrder = (a: Entry, b: Entry): number => a.order - b.order;

describe("ls projects", () => {
  // From the raw entries, not from entriesByKind, so the test does not repeat
  // the engine's path. The Projects chip lists projects and competitions.
  const expected = staticContent
    .entries()
    .filter((e) => e.kind === "project" || e.kind === "competition")
    .sort(byOrder);

  it("lists projects and competitions, sorted by order", async () => {
    const { ids } = await listing("ls projects");
    expect(ids).toEqual(expected.map((e) => e.id));
    expect(ids).toContain("competitive-programming");
    expect(ids).toContain("bash-shell");
    expect(ids).toContain("pong");
    expect(staticContent.entry("bash-shell")?.featured).toBe(true);
    expect(staticContent.entry("pong")?.featured).toBe(false);
  });

  it("makes each id a button that runs cat <id>", async () => {
    const { ids, commands } = await listing("ls projects");
    expect(commands).toEqual(ids.map((id) => `cat ${id}`));
  });

  it("starts every title in one column, two after the longest id", async () => {
    const { rows } = await listing("ls projects");
    const col = Math.max(...expected.map((e) => e.id.length)) + 2;
    expect(rows).toHaveLength(expected.length);
    rows.forEach((row, i) => {
      const { id, title } = expected[i];
      expect(lineText(row).slice(col)).toBe(title);
      expect(lineText(row).slice(id.length, col)).toMatch(/^ +$/);
      expect(row).toHaveLength(2);
    });
  });

  it("sorts by order and not by title, and aligns on its own longest id", async () => {
    const env = envWith({
      entries: [
        entry("zeta", "project", 2, "Aardvark"),
        entry("alpha-long-id", "competition", 1, "Zebra"),
        entry("mid", "project", 3, "Middle"),
      ],
    });
    const { rows, ids } = await listing("ls projects", env);
    expect(ids).toEqual(["alpha-long-id", "zeta", "mid"]);
    expect(rows.map(lineText)).toEqual([
      "alpha-long-id  Zebra",
      "zeta           Aardvark",
      "mid            Middle",
    ]);
  });

  it("puts a project before a competition of the same order", async () => {
    const env = envWith({
      entries: [
        entry("comp", "competition", 1),
        entry("proj-a", "project", 1),
        entry("proj-b", "project", 1),
      ],
    });
    expect((await listing("ls projects", env)).ids).toEqual([
      "proj-a",
      "proj-b",
      "comp",
    ]);
  });
});

describe("the other folders", () => {
  it.each(["hackathon", "experience", "volunteer"] as const)(
    "ls %s lists the entries of that kind",
    async (kind) => {
      const folder = kind === "hackathon" ? "hackathons" : kind;
      const want = staticContent.entriesByKind()[kind];
      expect(want.length).toBeGreaterThan(0);
      const { ids, commands, rows } = await listing(`ls ${folder}`);
      expect(ids).toEqual(want.map((e) => e.id));
      expect(commands).toEqual(want.map((e) => `cat ${e.id}`));
      const col = Math.max(...want.map((e) => e.id.length)) + 2;
      rows.forEach((row, i) =>
        expect(lineText(row).slice(col)).toBe(want[i].title),
      );
    },
  );

  it("keeps experience and volunteer apart", async () => {
    const experience = (await listing("ls experience")).ids;
    const volunteer = (await listing("ls volunteer")).ids;
    expect(experience.filter((id) => volunteer.includes(id))).toEqual([]);
  });

  it("prints nothing for a folder with no entries", async () => {
    const env = envWith({ entries: [entry("only", "project", 1)] });
    expect(await execute("ls hackathons", env)).toStrictEqual({ blocks: [] });
    expect(await execute("ls experience", env)).toStrictEqual({ blocks: [] });
  });

  it("does not sort or change the lists the provider hands out", async () => {
    // The fixture's lists are frozen: a sort in place would throw.
    const env = envWith({
      entries: [
        entry("b", "competition", 2),
        entry("a", "project", 3),
        entry("c", "project", 1),
      ],
    });
    const before = env.content.entriesByKind().project.map((e) => e.id);
    expect((await listing("ls projects", env)).ids).toEqual(["c", "b", "a"]);
    expect(env.content.entriesByKind().project.map((e) => e.id)).toEqual(
      before,
    );
  });
});

describe("ls skills", () => {
  const HEADING: Record<SkillCategory, string> = {
    language: "Languages",
    framework: "Frameworks",
    library: "Libraries",
    tool: "Tools",
    practice: "Practices",
  };
  /** The printed groups: each bold heading with the ids under it. */
  async function groups(env: TerminalEnv) {
    const out: { heading: string; ids: string[]; rows: Line[] }[] = [];
    for (const row of linesOf(await execute("ls skills", env))) {
      const [first] = row;
      if (row.length === 1 && first.type === "text" && first.tone === "bold") {
        out.push({ heading: first.text, ids: [], rows: [] });
      } else {
        const group = out[out.length - 1];
        const [, button] = row;
        if (button.type !== "run") throw new Error("expected a button");
        group.ids.push(button.label);
        group.rows.push(row);
      }
    }
    return out;
  }

  it("groups the real skills under the schema's headings, in content order", async () => {
    const skills = staticContent.skills();
    const want = SkillCategorySchema.options
      .map((category) => ({
        heading: HEADING[category],
        ids: skills.filter((s) => s.category === category).map((s) => s.id),
      }))
      .filter((g) => g.ids.length > 0);
    const got = await groups(real);
    expect(got.map(({ heading, ids }) => ({ heading, ids }))).toEqual(want);
    const buttons = runsOf(linesOf(await execute("ls skills", real)));
    expect(buttons).toHaveLength(skills.length);
    for (const [label, command] of buttons)
      expect(command).toBe(`cat ${label}`);
  });

  it("indents each skill and starts the names in one column", async () => {
    const skills = staticContent.skills();
    const col = 2 + Math.max(...skills.map((s) => s.id.length)) + 2;
    for (const { rows, ids } of await groups(real)) {
      rows.forEach((row, i) => {
        const skill = staticContent.skill(ids[i]);
        expect(row).toHaveLength(3);
        expect(row[0]).toEqual({ type: "text", text: "  " });
        expect(lineText(row).slice(col)).toBe(skill?.name);
        expect(lineText(row).slice(2 + ids[i].length, col)).toMatch(/^ +$/);
      });
    }
  });

  it("prints a heading only for a category that has skills", async () => {
    const env = envWith({
      skills: [skill("git", "tool"), skill("c", "language")],
    });
    const got = await groups(env);
    expect(got.map((g) => g.heading)).toEqual(["Languages", "Tools"]);
  });

  it("follows the schema's order, not the order skills first appear", async () => {
    const env = envWith({
      skills: [
        skill("git", "tool"),
        skill("python", "language"),
        skill("react", "framework"),
        skill("java", "language"),
      ],
    });
    expect(await groups(env)).toEqual([
      {
        heading: "Languages",
        ids: ["python", "java"],
        rows: expect.any(Array),
      },
      { heading: "Frameworks", ids: ["react"], rows: expect.any(Array) },
      { heading: "Tools", ids: ["git"], rows: expect.any(Array) },
    ]);
    // The column is set by the longest id overall: "python" is 6 characters.
    expect(printed(await execute("ls skills", env))).toEqual([
      "Languages",
      "  python  python",
      "  java    java",
      "Frameworks",
      "  react   react",
      "Tools",
      "  git     git",
    ]);
  });

  it("prints nothing when there are no skills", async () => {
    expect(await execute("ls skills", envWith({ skills: [] }))).toStrictEqual({
      blocks: [],
    });
  });
});

describe("the argument of ls", () => {
  it.each([
    "LS Projects/",
    "ls PROJECTS",
    "ls projects//",
    "ls projects skills",
  ])("%s lists projects", async (input) => {
    const want = await execute("ls projects", real);
    expect(want.blocks.length).toBeGreaterThan(0);
    expect((await execute(input, real)).blocks).toEqual(want.blocks);
  });

  it.each(["ls SKILLS/", "Ls Skills"])("%s lists skills", async (input) => {
    expect((await execute(input, real)).blocks).toEqual(
      (await execute("ls skills", real)).blocks,
    );
  });

  it.each(["ls about.txt", "ls About.TXT"])(
    "%s prints about.txt as a button",
    async (input) => {
      const result = await execute(input, real);
      expect(linesOf(result)).toEqual([
        [{ type: "run", label: "about.txt", command: "cat about.txt" }],
      ]);
    },
  );

  it("says so when there is no such folder", async () => {
    expect(printed(await execute("ls zzz", real))).toEqual([
      "ls: cannot access 'zzz': No such file or directory",
    ]);
  });

  it("echoes the argument as typed, with its case and its slash", async () => {
    expect(printed(await execute("ls Zzz/", real))).toEqual([
      "ls: cannot access 'Zzz/': No such file or directory",
    ]);
    expect(printed(await execute("ls /", real))).toEqual([
      "ls: cannot access '/': No such file or directory",
    ]);
  });

  it.each(["constructor", "__proto__", "toString", "hasOwnProperty"])(
    "ls %s is an error and not an object lookup",
    async (name) => {
      expect(printed(await execute(`ls ${name}`, real))).toEqual([
        `ls: cannot access '${name}': No such file or directory`,
      ]);
    },
  );
});

// The lines `cat` prints, as segments.
const tx = (value: string): Segment => ({ type: "text", text: value });
const bd = (value: string): Segment => ({
  type: "text",
  text: value,
  tone: "bold",
});
const btn = (label: string, command = `cat ${label}`): Segment => ({
  type: "run",
  label,
  command,
});
const anchor = (label: string, href: string): Segment => ({
  type: "link",
  label,
  href,
});

/** The record of a key in the real search index, which has no apps here. */
function recordOf(key: string) {
  const record = buildSearchIndex(staticContent, []).records.find(
    (r) => r.key === key,
  );
  if (!record) throw new Error(`no record ${key}`);
  return record;
}

describe("cat an entry, with fixtures", () => {
  const alpha = skill("alpha", "language", "Alpha");
  const beta = skill("beta", "tool", "Beta");
  // The links sit in an order that is not the printed one.
  const full: Entry = {
    ...entry("full-entry", "project", 1, "Full Entry"),
    period: { start: "2025-03", end: "present" },
    summary: "A fine summary.",
    bullets: ["First bullet.", "Second bullet."],
    tech: ["alpha", "beta"],
    links: {
      site: "https://full.example.org",
      github: "https://github.com/x/full",
      demo: "https://demo.example.com/full/",
    },
  };
  const unknownStart: Entry = {
    ...entry("old-one", "hackathon", 2, "Old One"),
    period: { start: "unknown" },
  };
  const sameYear: Entry = {
    ...entry("quick", "project", 3, "Quick"),
    period: { start: "2025-02", end: "2025-11" },
  };
  const env = envWith({
    entries: [full, unknownStart, sameYear],
    skills: [alpha, beta],
  });
  const lines = async (input: string) => linesOf(await execute(input, env));

  it("prints every part in order, with tech buttons and bare links", async () => {
    expect(await lines("cat full-entry")).toEqual([
      [bd("Full Entry")],
      [tx("Project · 2025–present")],
      [],
      [tx("A fine summary.")],
      [],
      [tx("- First bullet.")],
      [tx("- Second bullet.")],
      [],
      [tx("Tech: "), btn("alpha"), tx("  "), btn("beta")],
      [
        tx("GitHub: "),
        anchor("github.com/x/full", "https://github.com/x/full"),
      ],
      [
        tx("Demo: "),
        anchor("demo.example.com/full", "https://demo.example.com/full/"),
      ],
      [tx("Site: "), anchor("full.example.org", "https://full.example.org")],
    ]);
  });

  it("prints only the kind when the start is unknown, and nothing after the summary", async () => {
    expect(await lines("cat old-one")).toEqual([
      [bd("Old One")],
      [tx("Hackathon")],
      [],
      [tx("A summary.")],
    ]);
  });

  it("collapses a range inside one year to the year", async () => {
    const rows = await lines("cat quick");
    expect(lineText(rows[1])).toBe("Project · 2025");
    expect(lineText(rows[1])).not.toContain("–");
  });

  it.each([
    [{ start: "2026" }, "2026"],
    [{ start: "2021-06", end: "2024-08" }, "2021–2024"],
    [{ start: "2024", end: "present" }, "2024–present"],
    [{ start: "2024-01", end: "2024" }, "2024"],
  ] as const)("prints the period %j as %s", async (period, years) => {
    const e = { ...entry("p", "experience", 1), period };
    const rows = linesOf(await execute("cat p", envWith({ entries: [e] })));
    expect(lineText(rows[1])).toBe(`Experience · ${years}`);
  });

  it.each([
    ["project", "Project"],
    ["competition", "Competition"],
    ["hackathon", "Hackathon"],
    ["experience", "Experience"],
    ["volunteer", "Volunteer"],
  ] as const)("names the kind %s as %s", async (kind, label) => {
    const e = entry("k", kind, 1);
    const rows = linesOf(await execute("cat k", envWith({ entries: [e] })));
    expect(lineText(rows[1])).toBe(`${label} · 2024`);
  });

  it("leaves out the Tech row when there is no tech, and keeps the links", async () => {
    const e: Entry = {
      ...entry("only-demo", "project", 1),
      links: { demo: "https://d.example.org/" },
    };
    const rows = linesOf(
      await execute("cat only-demo", envWith({ entries: [e] })),
    );
    expect(rows.slice(4)).toEqual([
      [],
      [tx("Demo: "), anchor("d.example.org", "https://d.example.org/")],
    ]);
  });

  it("leaves out the links when there are none, and keeps the Tech row", async () => {
    const e: Entry = { ...entry("only-tech", "project", 1), tech: ["alpha"] };
    const rows = linesOf(
      await execute(
        "cat only-tech",
        envWith({ entries: [e], skills: [alpha] }),
      ),
    );
    expect(rows.slice(4)).toEqual([[], [tx("Tech: "), btn("alpha")]]);
  });

  it("prints a tech id that is not a skill as plain text, not a button", async () => {
    const e: Entry = {
      ...entry("odd-tech", "project", 1),
      tech: ["alpha", "ghost"],
    };
    const rows = linesOf(
      await execute("cat odd-tech", envWith({ entries: [e], skills: [alpha] })),
    );
    expect(rows.at(-1)).toEqual([
      tx("Tech: "),
      btn("alpha"),
      tx("  "),
      tx("ghost"),
    ]);
  });

  it("prints no link that is a phone link", async () => {
    const { hrefs } = printedLines(await execute("cat full-entry", env));
    expect(hrefs).toHaveLength(3);
    for (const href of hrefs) expect(href).toMatch(/^https:\/\//);
  });
});

describe("cat an entry, with the real content", () => {
  it("prints trivia-knockouts as its title, kind and years, and summary", async () => {
    const e = staticContent.entry("trivia-knockouts");
    if (!e) throw new Error("trivia-knockouts is missing");
    const rows = linesOf(await execute("cat trivia-knockouts", real));
    expect(rows[0]).toEqual([bd(e.title)]);
    expect(lineText(rows[1])).toBe("Project · 2026–present");
    expect(rows[2]).toEqual([]);
    expect(rows[3]).toEqual([tx(e.summary)]);
    expect(e.tech.length).toBeGreaterThan(0);
    const techRow = rows.find(
      (r) => r[0]?.type === "text" && r[0].text === "Tech: ",
    );
    expect(techRow && runsOf([techRow])).toEqual(
      e.tech.map((id) => [id, `cat ${id}`]),
    );
    expect(rows.filter((r) => lineText(r).startsWith("- "))).toHaveLength(
      e.bullets.length,
    );
  });

  it("prints a title, a detail and a summary for every entry", async () => {
    for (const e of staticContent.entries()) {
      const rows = linesOf(await execute(`cat ${e.id}`, real));
      expect(rows[0], e.id).toEqual([bd(e.title)]);
      expect(rows[3], e.id).toEqual([tx(e.summary)]);
    }
  });

  it("prints the same detail line as the search does, for every entry and skill", async () => {
    // The search and the Terminal word the line from lib/labels. This ties them.
    for (const e of staticContent.entries()) {
      const rows = linesOf(await execute(`cat ${e.id}`, real));
      expect(lineText(rows[1]), e.id).toBe(recordOf(`entry:${e.id}`).detail);
    }
    for (const s of staticContent.skills()) {
      const rows = linesOf(await execute(`cat ${s.id}`, real));
      expect(lineText(rows[1]), s.id).toBe(recordOf(`skill:${s.id}`).detail);
    }
  });

  it("shows an entry that shares its id with a hobby", async () => {
    const e = staticContent.entry("competitive-programming");
    expect(e).toBeDefined();
    expect(printed(await execute("cat competitive-programming", real))[0]).toBe(
      e?.title,
    );
  });
});

describe("cat a skill", () => {
  const shared: Skill = {
    ...skill("shared", "tool", "Shared"),
    description: "Shared description.",
    howIUsedIt: "Used it daily.",
  };
  const lonely = skill("lonely", "language", "Lonely");
  // `late` comes first in the list and has the higher order.
  const late: Entry = { ...entry("late", "project", 2), tech: ["shared"] };
  const early: Entry = { ...entry("early", "project", 1), tech: ["shared"] };
  const env = envWith({ entries: [late, early], skills: [shared, lonely] });

  it("prints the name, the category, the description, how I used it, and who uses it", async () => {
    expect(linesOf(await execute("cat shared", env))).toEqual([
      [bd("Shared")],
      [tx("Tool")],
      [],
      [tx("Shared description.")],
      [],
      [bd("How I've used it: "), tx("Used it daily.")],
      [],
      [tx("Used in: "), btn("early"), tx("  "), btn("late")],
    ]);
  });

  it("prints no How-I-used-it line and no Used-in line for a skill with neither", async () => {
    expect(linesOf(await execute("cat lonely", env))).toEqual([
      [bd("Lonely")],
      [tx("Language")],
      [],
      [tx("d")],
    ]);
  });

  it("prints python from the real content, with its users in order", async () => {
    const python = staticContent.skill("python");
    if (!python?.howIUsedIt) throw new Error("python needs howIUsedIt");
    const users = staticContent
      .skillsWithUsage()
      .find((s) => s.id === "python")?.usedIn;
    expect(users?.length).toBeGreaterThan(1);
    const rows = linesOf(await execute("cat python", real));
    expect(rows[0]).toEqual([bd("Python")]);
    expect(rows[1]).toEqual([tx("Language")]);
    expect(rows[3]).toEqual([tx(python.description)]);
    expect(rows).toContainEqual([
      bd("How I've used it: "),
      tx(python.howIUsedIt),
    ]);
    const usedIn = rows.at(-1);
    expect(usedIn?.[0]).toEqual(tx("Used in: "));
    expect(runsOf(rows)).toEqual(
      (users ?? []).map((e) => [e.id, `cat ${e.id}`]),
    );
  });

  it("prints no How-I-used-it line for a real skill without one", async () => {
    const bare = staticContent.skills().find((s) => s.howIUsedIt === undefined);
    expect(bare).toBeDefined();
    const rows = printed(await execute(`cat ${bare?.id}`, real));
    expect(rows.some((l) => l.startsWith("How I've used it"))).toBe(false);
    expect(rows[0]).toBe(bare?.name);
  });

  it("makes every id of Used in a button that runs cat <id>", async () => {
    for (const s of staticContent.skillsWithUsage()) {
      const rows = linesOf(await execute(`cat ${s.id}`, real));
      expect(runsOf(rows), s.id).toEqual(
        s.usedIn.map((e) => [e.id, `cat ${e.id}`]),
      );
    }
  });
});

describe("cat about.txt", () => {
  const profile = staticContent.profile();
  const yearsOf = (key: string): string => recordOf(key).detail.split(" · ")[1];

  /** The expected lines, built from the content. Years come from the search records. */
  function expected(): Line[] {
    const rows: Line[] = [[bd(profile.name)], [tx(profile.tagline)]];
    rows.push([], [bd("Education")]);
    for (const s of staticContent.education()) {
      rows.push(
        [tx(`  ${s.school}`)],
        [tx(`    ${s.program}, ${yearsOf(`education:${s.id}`)}`)],
      );
    }
    rows.push([], [bd("Certifications")]);
    for (const c of staticContent.certifications()) {
      rows.push([tx(`  ${c.name}, ${c.issuer}${c.year ? `, ${c.year}` : ""}`)]);
    }
    rows.push([], [bd("Hobbies")]);
    for (const h of staticContent.hobbies()) {
      rows.push([tx(`  ${h.name}, ${yearsOf(`hobby:${h.id}`)}`)]);
    }
    return rows;
  }

  it("prints the name, the tagline, education, certifications and hobbies", async () => {
    expect(staticContent.education().length).toBeGreaterThan(0);
    expect(staticContent.certifications().length).toBeGreaterThan(0);
    expect(staticContent.hobbies().length).toBeGreaterThan(0);
    expect(linesOf(await execute("cat about.txt", real))).toEqual(expected());
  });

  it("has a bold heading for each section, in order", async () => {
    const rows = linesOf(await execute("cat about.txt", real));
    const headings = rows
      .filter(
        (r) => r.length === 1 && r[0].type === "text" && r[0].tone === "bold",
      )
      .map(lineText);
    expect(headings).toEqual([
      profile.name,
      "Education",
      "Certifications",
      "Hobbies",
    ]);
  });

  it("is the same for any case, and reads only the first argument", async () => {
    const want = await execute("cat about.txt", real);
    expect(await execute("CAT About.TXT", real)).toEqual(want);
    expect(await execute("cat about.txt extra", real)).toEqual(want);
  });

  it("leaves out the location, the GPA and the highlights", async () => {
    const env = envWith({ profile: { location: "Zzzville" } });
    const text = printed(await execute("cat about.txt", env)).join("\n");
    expect(text).not.toContain("Zzzville");
    for (const s of staticContent.education()) {
      if (s.gpa) expect(text).not.toContain(s.gpa);
    }
  });

  it("adds the year of a certification that has one, and no trailing comma otherwise", async () => {
    const env = envWith({
      certifications: [
        { name: "One", issuer: "A" },
        { name: "Two", issuer: "B", year: "2024" },
      ],
    });
    const rows = printed(await execute("cat about.txt", env));
    expect(rows).toContain("  One, A");
    expect(rows).toContain("  Two, B, 2024");
  });

  it.each<[string, Parameters<typeof envWith>[0]]>([
    ["Certifications", { certifications: [] }],
    ["Education", { education: [] }],
    ["Hobbies", { hobbies: [] }],
  ])(
    "leaves out %s, with its heading and its blank row, when it is empty",
    async (heading, over) => {
      const all = printed(await execute("cat about.txt", real));
      const rows = printed(await execute("cat about.txt", envWith(over)));
      expect(rows).not.toContain(heading);
      // A section is its blank row, its heading and its rows, up to the next
      // blank row or the end.
      const start = all.indexOf(heading) - 1;
      const next = all.indexOf("", start + 2);
      const end = next === -1 ? all.length : next;
      expect(rows).toEqual([...all.slice(0, start), ...all.slice(end)]);
    },
  );

  it("prints only the name and the tagline when every section is empty", async () => {
    const env = envWith({ certifications: [], education: [], hobbies: [] });
    expect(printed(await execute("cat about.txt", env))).toEqual([
      profile.name,
      profile.tagline,
    ]);
  });
});

describe("the path of cat", () => {
  const entryBlock = async () =>
    (await execute("cat trivia-knockouts", real)).blocks;

  it("reads the same entry as a bare id, a folder path and any case", async () => {
    const want = await entryBlock();
    expect(printed({ blocks: want })[0]).toBe("Trivia Game (knockouts)");
    expect(
      (await execute("cat projects/trivia-knockouts", real)).blocks,
    ).toEqual(want);
    expect((await execute("CAT Trivia-Knockouts", real)).blocks).toEqual(want);
    expect(
      (await execute("cat PROJECTS/Trivia-Knockouts", real)).blocks,
    ).toEqual(want);
  });

  it("reads a skill as a bare id and as skills/<id>", async () => {
    const want = (await execute("cat python", real)).blocks;
    expect(printed({ blocks: want })[0]).toBe("Python");
    expect((await execute("cat skills/python", real)).blocks).toEqual(want);
    expect((await execute("cat Skills/PYTHON", real)).blocks).toEqual(want);
  });

  it("reads only the first argument", async () => {
    expect((await execute("cat python trivia-knockouts", real)).blocks).toEqual(
      (await execute("cat python", real)).blocks,
    );
  });

  it("says there is no such file for an id in the wrong folder", async () => {
    expect(printed(await execute("cat projects/python", real))).toEqual([
      "cat: projects/python: No such file or directory",
    ]);
    expect(printed(await execute("cat skills/trivia-knockouts", real))).toEqual(
      ["cat: skills/trivia-knockouts: No such file or directory"],
    );
    expect(
      printed(await execute("cat hackathons/trivia-knockouts", real)),
    ).toEqual(["cat: hackathons/trivia-knockouts: No such file or directory"]);
  });

  it.each([
    "projects",
    "projects/",
    "Projects",
    "projects//",
    "SKILLS/",
    "volunteer",
  ])("cat %s is a directory, echoed as typed", async (arg) => {
    const result = await execute(`cat ${arg}`, real);
    expect(printed(result)).toEqual([`cat: ${arg}: Is a directory`]);
    expect(result.effect).toBeUndefined();
  });

  it.each(FOLDERS)("cat %s is a directory", async (folder) => {
    expect(printed(await execute(`cat ${folder}`, real))).toEqual([
      `cat: ${folder}: Is a directory`,
    ]);
  });

  it.each([
    "zzz",
    "trivia-knockouts/",
    "projects/trivia-knockouts/x",
    "projects/zzz",
    "/",
    "//",
    "/trivia-knockouts",
    "about.txt/",
    "constructor",
    "__proto__",
    "toString",
    "hasOwnProperty",
  ])("cat %s is no such file", async (arg) => {
    expect(printed(await execute(`cat ${arg}`, real))).toEqual([
      `cat: ${arg}: No such file or directory`,
    ]);
  });

  it("asks for an operand, with help as a button", async () => {
    const result = await execute("cat", real);
    expect(linesOf(result)).toEqual([MISSING("cat")]);
    expect(runsOf(linesOf(result))).toEqual([["help", "help"]]);
    expect(result.effect).toBeUndefined();
  });

  it("names the command in lower case when the word is typed in capitals", async () => {
    expect(printed(await execute("CAT", real))).toEqual([
      "cat: missing operand. Type help to see the usage.",
    ]);
  });
});

describe("the folders that ls lists and cat reads agree", () => {
  const FOLDER_KINDS = {
    projects: ["project", "competition"],
    hackathons: ["hackathon"],
    experience: ["experience"],
    volunteer: ["volunteer"],
  } as const;

  it.each(Object.keys(FOLDER_KINDS) as (keyof typeof FOLDER_KINDS)[])(
    "cat %s/<id> reads an entry if and only if ls lists it",
    async (folder) => {
      const listed = (await listing(`ls ${folder}`)).ids;
      expect(listed.length).toBeGreaterThan(0);
      for (const e of staticContent.entries()) {
        const out = printed(await execute(`cat ${folder}/${e.id}`, real));
        if (listed.includes(e.id)) {
          expect(out, `${folder}/${e.id}`).toEqual(
            printed(await execute(`cat ${e.id}`, real)),
          );
        } else {
          expect(out, `${folder}/${e.id}`).toEqual([
            `cat: ${folder}/${e.id}: No such file or directory`,
          ]);
        }
      }
    },
  );

  it("gives every kind a folder that lists its entries", async () => {
    // A competition is under projects; no kind is missing from the table.
    for (const kind of EntryKindSchema.options) {
      const folder = Object.entries(FOLDER_KINDS).find(([, kinds]) =>
        (kinds as readonly string[]).includes(kind),
      )?.[0];
      expect(folder, kind).toBeDefined();
      for (const e of staticContent.entriesByKind()[kind]) {
        expect((await listing(`ls ${folder}`)).ids).toContain(e.id);
      }
    }
  });
});

describe("complete (T1: Tab never traps focus)", () => {
  // `null` is a Tab that moves focus as usual.
  const TABLE: readonly (readonly [line: string, want: string | null])[] = [
    ["", null],
    ["   ", null],
    ["zz", null],
    ["c", null],
    ["cl", "clear "],
    ["LS", "ls "],
    ["cat tri", "cat trivia-knockouts "],
    ["CAT Tri", "CAT trivia-knockouts "],
    ["ls pro", "ls projects/"],
    ["cat projects/tri", "cat projects/trivia-knockouts "],
    ["cat ab", "cat about.txt "],
    // bash and bash-shell: the common prefix, and then no progress.
    ["cat bas", "cat bash"],
    ["cat bash", null],
    ["cat p", null],
    ["cat pyt", null],
    ["cat pytho", "cat python "],
    ["open tri", "open trivia-knockouts "],
    ["cat bash-shell", "cat bash-shell "],
    ["cat bash-shell ", null],
    ["cat a b", null],
    ["search pyt", null],
    ["whoami x", null],
    // More cases.
    ["  cl", "  clear "],
    ["LS PRO", "LS projects/"],
    ["cat proj", "cat projects/"],
    ["cat Projects/Tri", "cat projects/trivia-knockouts "],
    ["cat skills/pytho", "cat skills/python "],
    ["ls projects/", null],
    ["cat projects/", null],
    ["cat hackathons/tri", null],
    ["cat\ttri", "cat\ttrivia-knockouts "],
    ["cat Bash", null],
    ["cat python ", null],
    ["cat python x y", null],
    ["open about", null],
    ["open ab", null],
    ["ls ab", "ls about.txt "],
    ["help h", null],
  ];

  it.each(TABLE)("complete(%j) is %j", (line, want) => {
    expect(complete(line, staticContent)).toBe(want);
  });

  it("never returns the line it was given, and reaches null in a few Tabs", () => {
    const targets = [
      "cat trivia-knockouts",
      "open python",
      "ls projects/",
      "cat projects/pong",
      "cat skills/python",
      "neofetch",
      "cat about.txt",
    ];
    for (const target of targets) {
      for (const text of [target, target.toUpperCase()]) {
        for (let n = 0; n <= text.length; n++) {
          let line = text.slice(0, n);
          for (let tab = 0; tab < 6; tab++) {
            const next = complete(line, staticContent);
            if (next === null) break;
            expect(next, `Tab on ${JSON.stringify(line)}`).not.toBe(line);
            line = next;
          }
          // After a few Tabs there is no progress left: focus moves on.
          expect(complete(line, staticContent), line).toBeNull();
        }
      }
    }
  });

  it("completes a word from the content it is given, not the real content", () => {
    const content = {
      entries: () => [entry("zebra-crossing", "project", 1)],
      skills: () => [skill("zymurgy", "practice")],
    };
    expect(complete("cat zeb", content)).toBe("cat zebra-crossing ");
    expect(complete("open zy", content)).toBe("open zymurgy ");
    expect(complete("cat projects/z", content)).toBe(
      "cat projects/zebra-crossing ",
    );
    expect(complete("cat skills/z", content)).toBe("cat skills/zymurgy ");
    expect(complete("cat tri", content)).toBeNull();
    expect(complete("cat hackathons/z", content)).toBeNull();
  });

  it("counts an id that an entry and a skill share as one match", () => {
    const content = {
      entries: () => [entry("same", "project", 1)],
      skills: () => [skill("same", "tool")],
    };
    expect(complete("cat sam", content)).toBe("cat same ");
    expect(complete("open sam", content)).toBe("open same ");
  });

  it("gives a competition the projects folder, and no other", () => {
    const content = {
      entries: () => [entry("contest", "competition", 1)],
      skills: () => [],
    };
    expect(complete("cat projects/con", content)).toBe("cat projects/contest ");
    expect(complete("cat hackathons/con", content)).toBeNull();
  });

  it("does not change the lists it reads", () => {
    const entries = Object.freeze([
      entry("b", "project", 2),
      entry("a", "project", 1),
    ]);
    const skills = Object.freeze([skill("s", "tool")]);
    const content = { entries: () => entries, skills: () => skills };
    expect(complete("cat b", content)).toBe("cat b ");
    expect(entries.map((e) => e.id)).toEqual(["b", "a"]);
  });

  it("completes exactly the ids that ls lists in each folder", async () => {
    const folders = ["projects", "hackathons", "experience", "volunteer"];
    for (const folder of [...folders, "skills"]) {
      const { ids } = await listing(`ls ${folder}`);
      expect(ids.length).toBeGreaterThan(0);
      // The id of the whole folder, and then of every real entry or skill.
      const everyId = [
        ...staticContent.entries().map((e) => e.id),
        ...staticContent.skills().map((s) => s.id),
      ];
      for (const id of everyId) {
        const got = complete(`cat ${folder}/${id}`, staticContent);
        if (ids.includes(id)) {
          // An id that another id of the folder starts with only reaches their
          // common prefix, and a Tab on the whole id then changes nothing.
          const prefixed = ids.some((o) => o !== id && o.startsWith(id));
          expect(got, `${folder}/${id}`).toBe(
            prefixed ? null : `cat ${folder}/${id} `,
          );
        } else {
          // Not listed there: it is never completed to the whole id.
          expect(got, `${folder}/${id}`).not.toBe(`cat ${folder}/${id} `);
        }
      }
    }
  });
});

/** A search result, a Python skill unless a field says otherwise. */
function hit(over: Partial<SearchResult> = {}): SearchResult {
  return {
    key: "skill:python",
    kind: "skill",
    source: "skill",
    id: "python",
    title: "Python",
    detail: "Language",
    target: { appId: "skills", args: { item: "python" } },
    ...over,
  };
}
/** A stub `search` that records its calls and answers with `results`. */
const stub = (results: readonly SearchResult[]) =>
  vi.fn<SearchFn>(() => Promise.resolve(results));
/** A stub `search` that rejects, as a failed load does. */
const failing = () =>
  vi.fn<SearchFn>(() => Promise.reject(new Error("offline")));

/** The line a command prints when it has no operand. */
const MISSING = (cmd: string): Line => [
  { type: "text", text: `${cmd}: missing operand. Type ` },
  { type: "run", label: "help", command: "help" },
  { type: "text", text: " to see the usage." },
];

describe("open, with a stub search", () => {
  it("asks for the best match only, with the words joined by single spaces", async () => {
    const search = stub([hit()]);
    await execute("open  Foo   Bar", envWith({ search }));
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith("Foo Bar", 1);
  });

  it("opens a skill with its args and prints Opening <title>...", async () => {
    const result = await execute(
      "open python",
      envWith({ search: stub([hit()]) }),
    );
    expect(result).toStrictEqual({
      blocks: [
        {
          type: "lines",
          lines: [[{ type: "text", text: "Opening Python..." }]],
        },
      ],
      effect: { type: "open", appId: "skills", args: { item: "python" } },
    });
  });

  it("opens an entry with its args", async () => {
    const entryHit = hit({
      key: "entry:pong",
      kind: "project",
      source: "entry",
      id: "pong",
      title: "Pong",
      target: { appId: "projects", args: { item: "pong", filter: "project" } },
    });
    const result = await execute(
      "open pong",
      envWith({ search: stub([entryHit]) }),
    );
    expect(result.effect).toStrictEqual({
      type: "open",
      appId: "projects",
      args: { item: "pong", filter: "project" },
    });
    expect(printed(result)).toEqual(["Opening Pong..."]);
  });

  it("opens About with no args key at all", async () => {
    const aboutHit = hit({
      key: "contact:contact",
      kind: "about",
      source: "contact",
      id: "contact",
      title: "Contact",
      detail: "Email and GitHub",
      target: { appId: "about" },
    });
    const result = await execute(
      "open contact",
      envWith({ search: stub([aboutHit]) }),
    );
    // toStrictEqual: an `args: undefined` key would fail.
    expect(result.effect).toStrictEqual({ type: "open", appId: "about" });
    expect(Object.keys(result.effect ?? {})).toEqual(["type", "appId"]);
    expect(printed(result)).toEqual(["Opening Contact..."]);
  });

  it("takes the first result when the search gives more", async () => {
    const second = hit({ title: "Second", target: { appId: "about" } });
    const result = await execute(
      "open x",
      envWith({ search: stub([hit(), second]) }),
    );
    expect(printed(result)).toEqual(["Opening Python..."]);
  });

  it("says nothing matches when there is no result, with no effect", async () => {
    const result = await execute("open zzzz", envWith({ search: stub([]) }));
    expect(result).toStrictEqual({
      blocks: [
        {
          type: "lines",
          lines: [[{ type: "text", text: 'open: nothing matches "zzzz"' }]],
        },
      ],
    });
  });

  it("names the command in lower case and echoes the words as typed", async () => {
    const env = envWith({ search: stub([]) });
    expect(printed(await execute("OPEN zzzz", env))).toEqual([
      'open: nothing matches "zzzz"',
    ]);
    expect(printed(await execute("open Zz   Yy", env))).toEqual([
      'open: nothing matches "Zz Yy"',
    ]);
  });

  it("says the search is not available when it rejects, with no effect", async () => {
    const result = await execute("open python", envWith({ search: failing() }));
    expect(result).toStrictEqual({
      blocks: [
        {
          type: "lines",
          lines: [
            [
              {
                type: "text",
                text: "open: search is not available right now. Try again.",
              },
            ],
          ],
        },
      ],
    });
  });

  it("says the same when the search throws before it returns a promise", async () => {
    const search = vi.fn<SearchFn>(() => {
      throw new Error("sync");
    });
    expect(printed(await execute("open python", envWith({ search })))).toEqual([
      "open: search is not available right now. Try again.",
    ]);
  });

  it("asks for an operand, with help as a button, and does not search", async () => {
    const search = stub([hit()]);
    const result = await execute("open", envWith({ search }));
    expect(linesOf(result)).toEqual([MISSING("open")]);
    expect(result.effect).toBeUndefined();
    expect(search).not.toHaveBeenCalled();
  });
});

describe("open, with the real search", () => {
  it("opens Skills at the skill for a skill name", async () => {
    const result = await execute("open python", real);
    expect(result.effect).toStrictEqual({
      type: "open",
      appId: "skills",
      args: { item: "python" },
    });
    expect(printed(result)).toEqual(["Opening Python..."]);
  });

  it("opens About with no args for the university", async () => {
    const result = await execute("open utm", real);
    expect(result.effect).toStrictEqual({ type: "open", appId: "about" });
  });

  it("opens Projects at the entry, on its chip", async () => {
    const result = await execute("open trivia-knockouts", real);
    expect(result.effect).toStrictEqual({
      type: "open",
      appId: "projects",
      args: { item: "trivia-knockouts", filter: "project" },
    });
  });

  it("finds an app by its id", async () => {
    const result = await execute("open projects", real);
    expect(result.effect).toMatchObject({ type: "open", appId: "projects" });
  });

  it("says nothing matches for nonsense", async () => {
    const result = await execute("open zzzz", real);
    expect(printed(result)).toEqual(['open: nothing matches "zzzz"']);
    expect(result.effect).toBeUndefined();
  });
});

describe("search, with a stub that has one result of each source", () => {
  // The longest label is a plain-text id in the middle of the list, so a column
  // taken from the first row fails.
  const MYSTERY = "mystery-record-id";
  // A source the Terminal has never heard of, as a later index might add one.
  const UNKNOWN_SOURCE = "unknown" as string as SearchResult["source"];
  const results = [
    hit({
      key: "entry:pong",
      source: "entry",
      kind: "project",
      id: "pong",
      title: "Pong",
      detail: "Project · 2025",
    }),
    hit(),
    hit({
      key: "unknown:x",
      source: UNKNOWN_SOURCE,
      id: MYSTERY,
      title: "Odd",
      detail: "Thing",
    }),
    hit({
      key: "app:projects",
      source: "app",
      kind: "app",
      id: "projects",
      title: "Projects",
      detail: "App",
    }),
    hit({
      key: "education:utm",
      source: "education",
      kind: "about",
      id: "utm",
      title: "University of Toronto Mississauga",
      detail: "Education · 2024–present",
    }),
    hit({
      key: "certification:0",
      source: "certification",
      kind: "about",
      id: "0",
      title: "Some Certificate",
      detail: "Certification · Someone",
    }),
    hit({
      key: "hobby:chess",
      source: "hobby",
      kind: "about",
      id: "chess",
      title: "Chess",
      detail: "Hobby · 2020–present",
    }),
    hit({
      key: "contact:contact",
      source: "contact",
      kind: "about",
      id: "contact",
      title: "Contact",
      detail: "Email and GitHub",
    }),
  ];

  async function rows(input = "search anything") {
    const search = stub(results);
    const out = linesOf(await execute(input, envWith({ search })));
    return { out, search };
  }

  it("asks for up to 8 results, with the words joined by single spaces", async () => {
    const { search } = await rows("search Foo  Bar");
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith("Foo Bar", 8);
  });

  it("makes the label of each row the button that suits its source", async () => {
    const { out } = await rows();
    expect(out).toHaveLength(results.length);
    expect(runsOf(out)).toEqual([
      ["pong", "cat pong"],
      ["python", "cat python"],
      // The unknown source has no button: its id is plain text.
      ["projects", "open projects"],
      ["about.txt", "cat about.txt"],
      ["about.txt", "cat about.txt"],
      ["about.txt", "cat about.txt"],
      ["contact", "contact"],
    ]);
    expect(out[2][0]).toEqual({ type: "text", text: MYSTERY });
  });

  it("has exactly two segments in every row", async () => {
    for (const row of (await rows()).out) expect(row).toHaveLength(2);
  });

  it("starts every title in one column, two after the longest label", async () => {
    const { out } = await rows();
    const col = MYSTERY.length + 2;
    out.forEach((row, i) => {
      const label = lineText([row[0]]);
      const text = lineText(row);
      expect(text.slice(col)).toBe(
        `${results[i].title}  (${results[i].detail})`,
      );
      expect(text.slice(label.length, col)).toMatch(/^ +$/);
    });
  });

  it("aligns on the longest label of its own result", async () => {
    const short = [hit({ id: "c", title: "C", detail: "Language" }), hit()];
    const out = printed(
      await execute("search c", envWith({ search: stub(short) })),
    );
    expect(out).toEqual([
      "c       C  (Language)",
      "python  Python  (Language)",
    ]);
  });

  it("says nothing matches when there is no result", async () => {
    const result = await execute("search zzzz", envWith({ search: stub([]) }));
    expect(printed(result)).toEqual(['search: nothing matches "zzzz"']);
    expect(result.effect).toBeUndefined();
  });

  it("says the search is not available when it rejects", async () => {
    const result = await execute(
      "search python",
      envWith({ search: failing() }),
    );
    expect(printed(result)).toEqual([
      "search: search is not available right now. Try again.",
    ]);
    expect(result.effect).toBeUndefined();
  });

  it("asks for an operand, with help as a button, and does not search", async () => {
    const search = stub(results);
    const result = await execute("search", envWith({ search }));
    expect(linesOf(result)).toEqual([MISSING("search")]);
    expect(search).not.toHaveBeenCalled();
  });

  it("has no effect", async () => {
    expect(
      (await execute("search x", envWith({ search: stub(results) }))).effect,
    ).toBeUndefined();
  });
});

describe("search, with the real search", () => {
  it("lists Python first, as a button that runs cat python", async () => {
    const rows = linesOf(await execute("search python", real));
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.length).toBeLessThanOrEqual(8);
    const [first] = rows;
    expect(first[0]).toEqual({
      type: "run",
      label: "python",
      command: "cat python",
    });
    expect(lineText(first).endsWith("Python  (Language)")).toBe(true);
  });

  it("finds the Contact record, as a button that runs contact", async () => {
    const rows = linesOf(await execute("search contact", real));
    expect(runsOf(rows)).toContainEqual(["contact", "contact"]);
  });

  it("makes an app a button that runs open <id>", async () => {
    const rows = linesOf(await execute("search projects", real));
    expect(runsOf(rows)).toContainEqual(["projects", "open projects"]);
  });

  it("says nothing matches for nonsense", async () => {
    expect(printed(await execute("search zzzz", real))).toEqual([
      'search: nothing matches "zzzz"',
    ]);
  });
});

describe("neofetch", () => {
  const LOGO = [
    "  __________",
    " |  >_      |",
    " |          |",
    " |__________|",
    "/____________\\",
  ];

  /** The one neofetch block of a result. */
  async function block(env: TerminalEnv) {
    const result = await execute("neofetch", env);
    expect(result.blocks).toHaveLength(1);
    const [first] = result.blocks;
    if (first.type !== "neofetch") throw new Error("expected a neofetch block");
    expect(result.effect).toBeUndefined();
    return first;
  }

  it("draws the laptop logo", async () => {
    expect((await block(real)).logo).toEqual(LOGO);
  });

  it("starts the info with the prompt name and a rule of 15 dashes", async () => {
    const { info } = await block(real);
    expect(info[0]).toEqual([
      { type: "text", text: "beself@beselfos", tone: "prompt" },
    ]);
    expect(lineText(info[1])).toBe("-".repeat(15));
    expect(info[1]).toHaveLength(1);
    expect(info).toHaveLength(8);
  });

  it("prints a bold label and a count for each of five rows", async () => {
    const { info } = await block(real);
    const entries = staticContent.entries();
    const count = (...kinds: string[]) =>
      entries.filter((e) => kinds.includes(e.kind)).length;
    const skills = staticContent.skills();
    expect(info.slice(2, 7).map(lineText)).toEqual([
      `Projects: ${count("project", "competition")}`,
      `Hackathons: ${count("hackathon")}`,
      `Skills: ${skills.length}`,
      `Languages: ${skills.filter((s) => s.category === "language").length}`,
      `Certifications: ${staticContent.certifications().length}`,
    ]);
    for (const row of info.slice(2, 7)) {
      expect(row).toHaveLength(2);
      expect(row[0]).toMatchObject({ type: "text", tone: "bold" });
      expect(row[1]).toMatchObject({ type: "text" });
      expect(row[1]).not.toHaveProperty("tone");
    }
    expect(
      info.slice(2, 7).map((row) => (row[0] as { text: string }).text),
    ).toEqual([
      "Projects",
      "Hackathons",
      "Skills",
      "Languages",
      "Certifications",
    ]);
  });

  it("ends with the LinkedIn link, when the profile has one", async () => {
    const { info } = await block(real);
    expect(info[7]).toEqual([
      { type: "text", text: "LinkedIn", tone: "bold" },
      { type: "text", text: ": " },
      {
        type: "link",
        label: "linkedin.com/in/beselflan",
        href: "https://www.linkedin.com/in/beselflan/",
      },
    ]);
    const without = envWith({ profile: { linkedin: undefined } });
    const short = (await block(without)).info;
    expect(short).toHaveLength(7);
    expect(short.map(lineText).join()).not.toContain("LinkedIn");
  });

  it("counts competitions as projects, and only the languages as languages", async () => {
    const env = envWith({
      entries: [
        entry("p1", "project", 1),
        entry("c1", "competition", 2),
        entry("c2", "competition", 3),
        entry("h1", "hackathon", 4),
        entry("v1", "volunteer", 5),
      ],
      skills: [
        skill("python", "language"),
        skill("react", "framework"),
        skill("git", "tool"),
      ],
      certifications: [
        { name: "One", issuer: "A" },
        { name: "Two", issuer: "B", year: "2025" },
      ],
    });
    expect((await block(env)).info.slice(2, 7).map(lineText)).toEqual([
      "Projects: 3",
      "Hackathons: 1",
      "Skills: 3",
      "Languages: 1",
      "Certifications: 2",
    ]);
  });

  it("counts zero for a kind with no entries", async () => {
    const env = envWith({ entries: [], skills: [], certifications: [] });
    expect((await block(env)).info.slice(2, 7).map(lineText)).toEqual([
      "Projects: 0",
      "Hackathons: 0",
      "Skills: 0",
      "Languages: 0",
      "Certifications: 0",
    ]);
  });

  it("ignores arguments, and blockText gives the logo and then the info", async () => {
    const result = await execute("NEOFETCH now", real);
    expect(result).toEqual(await execute("neofetch", real));
    const [first] = result.blocks;
    if (first.type !== "neofetch") throw new Error("expected a neofetch block");
    const text = blockText(first);
    expect(text.split("\n")).toEqual([...LOGO, ...first.info.map(lineText)]);
    expect(text.split("\n")).toHaveLength(13);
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

describe("every button works", () => {
  // What a dead button would print: a missing command, file or operand, or a
  // search that found nothing or could not run.
  const DEAD =
    /command not found|No such file|missing operand|nothing matches|Is a directory|not available/;
  const ids = [
    ...staticContent.entries().map((e) => e.id),
    ...staticContent.skills().map((s) => s.id),
  ];
  // The lines that print buttons: the banner and these commands.
  const SOURCES = [
    "help",
    "ls",
    ...FOLDERS.map((f) => `ls ${f}`),
    ...ids.map((id) => `cat ${id}`),
    "cat about.txt",
    "search python",
    "search github",
    "search projects",
  ];
  const rowsOf = (result: CommandResult): Line[] =>
    result.blocks.flatMap((b) => (b.type === "lines" ? [...b.lines] : b.info));

  /** The command of every button the banner and the sources print, repeats too. */
  async function runs(): Promise<string[]> {
    const found = runsOf([BANNER]).map(([, command]) => command);
    for (const input of SOURCES) {
      const rows = rowsOf(await execute(input, real));
      found.push(...runsOf(rows).map(([, command]) => command));
    }
    return found;
  }
  /** The same commands, each once. */
  const commands = async (): Promise<string[]> => [...new Set(await runs())];

  it("collects a good number of buttons, of every kind", async () => {
    const all = await runs();
    expect(all.length).toBeGreaterThan(100);
    for (const kind of ["cat ", "ls ", "open ", "contact"]) {
      expect(
        all.some((c) => c.startsWith(kind)),
        kind,
      ).toBe(true);
    }
  });

  it("runs every one without a dead-command, no-file, no-operand or no-match line", async () => {
    for (const command of await commands()) {
      const result = await execute(command, real);
      const text = result.blocks.map(blockText).join("\n");
      expect(text, command).not.toMatch(DEAD);
    }
  });

  it("every button that runs open <app> finds its app", async () => {
    const opens = (await commands()).filter((c) => c.startsWith("open "));
    expect(opens).toContain("open projects");
    for (const command of opens) {
      expect((await execute(command, real)).effect, command).toMatchObject({
        type: "open",
      });
    }
  });

  it("the check sees a dead button", async () => {
    // A button named for a command that does not exist, and one for a file.
    for (const command of [
      "frobnicate",
      "cat zzz",
      "cat",
      "open zzzz",
      "cat projects",
    ]) {
      const result = await execute(command, real);
      expect(result.blocks.map(blockText).join("\n"), command).toMatch(DEAD);
    }
  });
});

// D6 and D18: a phone number or a street address never reaches the screen. The
// detectors are copied from packages/content/src/content.test.ts.
const phoneShaped = (s: string): boolean =>
  /(?:\+?\d[\s().-]*){10,}|(?:\d[^A-Za-z0-9]{0,3}){9,}\d/.test(s);
const streetShaped = (s: string): boolean =>
  /\b\d{1,5}\s+(?:[A-Z][a-z]+\s+){1,3}(?:Dr|Drive|Ave|Avenue|St|Street|Rd|Road|Blvd|Boulevard|Cres|Crescent|Ct|Court|Way|Lane|Ln)\b/.test(
    s,
  );

/** Every printed line of a result (a neofetch logo too), and every link in it. */
function printedLines(result: CommandResult): {
  texts: string[];
  hrefs: string[];
} {
  const rows = result.blocks.flatMap((b) =>
    b.type === "lines" ? b.lines : b.info,
  );
  const logo = result.blocks.flatMap((b) =>
    b.type === "neofetch" ? b.logo : [],
  );
  return {
    texts: [...logo, ...rows.map(lineText)],
    hrefs: rows.flatMap((l) =>
      l.flatMap((s) => (s.type === "link" ? [s.href] : [])),
    ),
  };
}

describe("privacy (D6)", () => {
  const INPUTS = [
    "help",
    "ls",
    ...FOLDERS.map((f) => `ls ${f}`),
    "ls about.txt",
    "ls zzz",
    ...staticContent.entries().map((e) => `cat ${e.id}`),
    ...staticContent.skills().map((s) => `cat ${s.id}`),
    "cat about.txt",
    "search python",
    "search contact",
    "whoami",
    "contact",
    "neofetch",
    "sudo x",
    "foo",
  ];
  const printedByAll = () =>
    Promise.all(
      INPUTS.map(async (input) => printedLines(await execute(input, real))),
    );

  it("the detectors work on values built at runtime", () => {
    const d = "9".repeat(3);
    expect(phoneShaped("9".repeat(10))).toBe(true);
    expect(phoneShaped([d, d, "9".repeat(4)].join("-"))).toBe(true);
    expect(phoneShaped([d, d, "9".repeat(4)].join(" "))).toBe(true);
    expect(phoneShaped("2021-2024")).toBe(false);
    expect(streetShaped(["12", "Sample", "Road"].join(" "))).toBe(true);
    expect(streetShaped("no address here")).toBe(false);
  });

  it("the check sees a phone number in what a command prints", async () => {
    const d = "9".repeat(3);
    const tagline = [d, d, "9".repeat(4)].join("-");
    const { texts } = printedLines(
      await execute("whoami", envWith({ profile: { tagline } })),
    );
    expect(texts.some(phoneShaped)).toBe(true);
  });

  it("the check sees a phone number that cat prints", async () => {
    const d = "9".repeat(3);
    const phone = [d, d, "9".repeat(4)].join("-");
    const e: Entry = {
      ...entry("leaky", "project", 1),
      summary: `Call ${phone}.`,
      bullets: [`Text ${phone}`],
    };
    const { texts } = printedLines(
      await execute("cat leaky", envWith({ entries: [e] })),
    );
    expect(texts.filter(phoneShaped)).toHaveLength(2);
  });

  it("no printed line looks like a phone number or a street address", async () => {
    const texts = [
      lineText(BANNER),
      ...(await printedByAll()).flatMap((p) => p.texts),
    ];
    // Enough lines that a check over an empty list cannot pass by accident.
    expect(texts.length).toBeGreaterThan(50);
    // Line by line: joining two lines could make a false match.
    for (const text of texts) {
      expect(phoneShaped(text), text).toBe(false);
      expect(streetShaped(text), text).toBe(false);
    }
  });

  it("no link is a phone link", async () => {
    const hrefs = (await printedByAll()).flatMap((p) => p.hrefs);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(href).not.toMatch(/^tel:/i);
    expect(hrefs.every((h) => /^(?:mailto:|https?:\/\/)/.test(h))).toBe(true);
  });
});

describe("the content provider is only read", () => {
  it("is left as it was after the commands that sort and count have run", async () => {
    const ids = (list: readonly { id: string }[]) => list.map((e) => e.id);
    const snapshot = () => ({
      entries: ids(staticContent.entries()),
      skills: ids(staticContent.skills()),
      byKind: Object.fromEntries(
        Object.entries(staticContent.entriesByKind()).map(([k, v]) => [
          k,
          ids(v),
        ]),
      ),
    });
    const before = snapshot();
    const { project, competition } = staticContent.entriesByKind();
    for (const input of [
      "ls projects",
      "ls skills",
      "ls experience",
      "neofetch",
      "cat python",
      "cat about.txt",
      "cat projects/trivia-knockouts",
    ]) {
      await execute(input, real);
    }
    expect(snapshot()).toEqual(before);
    // The same arrays, not copies that happen to match.
    expect(staticContent.entriesByKind().project).toBe(project);
    expect(staticContent.entriesByKind().competition).toBe(competition);
    expect(before.byKind.project).toContain("bash-shell");
  });
});
