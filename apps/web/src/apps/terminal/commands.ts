// The Terminal's command engine (#172): pure TypeScript with only type imports,
// no React, no DOM and no store. Every fact comes from env: env.content, which
// the app is meant to fill from api.content (D9), and env.search, which
// searchLoader.ts builds over that content. Only tests import it at runtime so
// far.
import type { ContentProvider } from "@/content/provider";
import type { SearchResult } from "@/lib/search";
import type { Entry, Skill, SkillCategory } from "@beself/content";

export type Tone = "prompt" | "bold";
/** A piece of a printed line. */
export type Segment =
  | { type: "text"; text: string; tone?: Tone }
  | { type: "run"; label: string; command: string } // a button: a click runs `command`
  | { type: "link"; label: string; href: string }; // <a target="_blank" rel="noopener noreferrer">
export type Line = readonly Segment[];
export type Block =
  | { type: "lines"; lines: readonly Line[] }
  | { type: "neofetch"; logo: readonly string[]; info: readonly Line[] };
export type Effect =
  | { type: "clear" }
  | { type: "exit" }
  | { type: "open"; appId: string; args?: unknown };
export interface CommandResult {
  blocks: readonly Block[];
  effect?: Effect;
}

export type TerminalContent = Pick<
  ContentProvider,
  | "profile"
  | "entries"
  | "entriesByKind"
  | "entry"
  | "skills"
  | "skill"
  | "skillsWithUsage"
  | "education"
  | "certifications"
  | "hobbies"
>;
/** `searchContent` behind a lazy load: at most `limit` results, best first. */
export type SearchFn = (
  query: string,
  limit: number,
) => Promise<readonly SearchResult[]>;
export interface TerminalEnv {
  content: TerminalContent;
  search: SearchFn;
}

export const PROMPT = "beself@beselfos:~$ ";

/** Help order, then sudo. Tab completion completes command names from this list. */
export const COMMANDS = [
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
] as const;
export const FOLDERS = [
  "projects",
  "hackathons",
  "experience",
  "volunteer",
  "skills",
] as const;

// Small builders for the segments, lines and blocks the commands print.
const text = (value: string): Segment => ({ type: "text", text: value });
const bold = (value: string): Segment => ({
  type: "text",
  text: value,
  tone: "bold",
});
const run = (label: string, command: string): Segment => ({
  type: "run",
  label,
  command,
});
const link = (label: string, href: string): Segment => ({
  type: "link",
  label,
  href,
});
const lines = (rows: readonly Line[]): CommandResult => ({
  blocks: [{ type: "lines", lines: rows }],
});

/** A link as it reads on a card: no protocol and no trailing slash. */
function bareUrl(url: string): string {
  return url.replace(/^[a-z][a-z0-9+.-]*:[/][/]/i, "").replace(/\/+$/, "");
}

/** The first line the terminal prints. `help`, `ls` and `cat bash-shell` are buttons. */
export const BANNER: Line = [
  text("BeselfOS terminal. Type "),
  run("help", "help"),
  text(" to see what you can do, "),
  run("ls", "ls"),
  text(" to look around, or "),
  run("cat bash-shell", "cat bash-shell"),
  text(" to read about the Unix-style shell I wrote in C."),
];

/** Null for a blank line. `name` is lowercased; `word` is the first word as typed. */
export function parse(
  line: string,
): { name: string; word: string; args: string[] } | null {
  const trimmed = line.trim();
  if (trimmed === "") return null;
  const [word, ...args] = trimmed.split(/\s+/);
  return { name: word.toLowerCase(), word, args };
}

/** The printed text of a line: its segments joined, a button or link by its label. */
export function lineText(line: Line): string {
  return line.map((s) => (s.type === "text" ? s.text : s.label)).join("");
}

/**
 * The printed text of a block, one line per row. A neofetch block gives its
 * logo lines, then its info lines.
 */
export function blockText(block: Block): string {
  const rows =
    block.type === "lines"
      ? block.lines.map(lineText)
      : [...block.logo, ...block.info.map(lineText)];
  return rows.join("\n");
}

/** What a command is called with: its arguments, the word as typed, and the env. */
interface Call {
  args: string[];
  word: string;
  env: TerminalEnv;
}
type Handler = (call: Call) => CommandResult | Promise<CommandResult>;

const SUDO_LINE =
  "beself is not in the sudoers file. This incident will be reported.";

// One row per command `help` lists, in order. `sudo` is an easter egg and is
// not listed. A command in RUNNABLE has its word printed as a button that runs
// the bare command; every other row is plain text.
const HELP: readonly (readonly [usage: string, description: string])[] = [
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
];
const RUNNABLE = new Set(["ls", "whoami", "contact", "neofetch"]);
const USAGE_WIDTH = 20;

function help(): CommandResult {
  return lines(
    HELP.map(([usage, description]) => {
      const word = usage.split(" ")[0];
      if (!RUNNABLE.has(word))
        return [text(usage.padEnd(USAGE_WIDTH) + description)];
      return [
        run(word, word),
        text(
          usage.slice(word.length).padEnd(USAGE_WIDTH - word.length) +
            description,
        ),
      ];
    }),
  );
}

function whoami({ env }: Call): CommandResult {
  const { name, tagline } = env.content.profile();
  return lines([[bold(name)], [text(tagline)]]);
}

function contact({ env }: Call): CommandResult {
  const { email, github } = env.content.profile();
  return lines([
    [text("Email:  "), link(email, `mailto:${email}`)],
    [text("GitHub: "), link(bareUrl(github), github)],
  ]);
}

const byOrder = (a: Entry, b: Entry): number => a.order - b.order;

/**
 * The entries of an entry folder, or undefined when `key` is not one. A switch,
 * never a plain object indexed by what was typed.
 */
function folderEntries(
  key: string,
  content: TerminalContent,
): readonly Entry[] | undefined {
  const kinds = content.entriesByKind();
  switch (key) {
    case "projects":
      // The Projects app's "Projects" chip lists both kinds (D22). The new
      // array is sorted, never the provider's own (it is shared with apps).
      return [...kinds.project, ...kinds.competition].sort(byOrder);
    case "hackathons":
      return kinds.hackathon;
    case "experience":
      return kinds.experience;
    case "volunteer":
      return kinds.volunteer;
    default:
      return undefined;
  }
}

// The skill categories in the schema's order, with the heading each prints under.
const SKILL_HEADINGS: readonly (readonly [SkillCategory, string])[] = [
  ["language", "Languages"],
  ["framework", "Frameworks"],
  ["library", "Libraries"],
  ["tool", "Tools"],
  ["practice", "Practices"],
];

/** Spaces that put the next column two characters after the longest id. */
const gap = (id: string, longest: number): string =>
  " ".repeat(longest - id.length + 2);

/** An id button and its title. They start in one column, set by the longest id. */
function entryListing(entries: readonly Entry[]): CommandResult {
  // An empty folder prints nothing, as it does in bash.
  if (entries.length === 0) return { blocks: [] };
  const longest = Math.max(...entries.map((e) => e.id.length));
  return lines(
    entries.map((e) => [
      run(e.id, `cat ${e.id}`),
      text(gap(e.id, longest) + e.title),
    ]),
  );
}

/** A bold heading for each category that has skills, and its skills under it. */
function skillListing(skills: readonly Skill[]): CommandResult {
  if (skills.length === 0) return { blocks: [] };
  const longest = Math.max(...skills.map((s) => s.id.length));
  const rows: Line[] = [];
  for (const [category, heading] of SKILL_HEADINGS) {
    const group = skills.filter((s) => s.category === category);
    if (group.length === 0) continue;
    rows.push([bold(heading)]);
    for (const s of group) {
      rows.push([
        text("  "),
        run(s.id, `cat ${s.id}`),
        text(gap(s.id, longest) + s.name),
      ]);
    }
  }
  return lines(rows);
}

/** `projects/  hackathons/  ...  about.txt`, each name a button. */
const FOLDER_LINE: Line = [
  ...FOLDERS.flatMap((f): Segment[] => [run(`${f}/`, `ls ${f}`), text("  ")]),
  run("about.txt", "cat about.txt"),
];

function ls({ args, env }: Call): CommandResult {
  const arg = args[0];
  if (arg === undefined) return lines([FOLDER_LINE]);
  // Case does not matter, and `projects/` and `projects//` are the folder.
  const key = arg.toLowerCase().replace(/\/+$/, "");
  if (key === "about.txt") return lines([[run("about.txt", "cat about.txt")]]);
  if (key === "skills") return skillListing(env.content.skills());
  const entries = folderEntries(key, env.content);
  if (entries) return entryListing(entries);
  return lines([
    [text(`ls: cannot access '${arg}': No such file or directory`)],
  ]);
}

/** `<cmd>: missing operand. Type help to see the usage.`, with `help` a button. */
function missingOperand(cmd: string): CommandResult {
  return lines([
    [
      text(`${cmd}: missing operand. Type `),
      run("help", "help"),
      text(" to see the usage."),
    ],
  ]);
}

/** What `open` and `search` print when the search could not load. */
function notAvailable(cmd: string): CommandResult {
  return lines([
    [text(`${cmd}: search is not available right now. Try again.`)],
  ]);
}

async function open({ args, env }: Call): Promise<CommandResult> {
  if (args.length === 0) return missingOperand("open");
  const words = args.join(" ");
  let best: SearchResult | undefined;
  try {
    [best] = await env.search(words, 1);
  } catch {
    return notAvailable("open");
  }
  if (best === undefined) {
    return lines([[text(`open: nothing matches "${words}"`)]]);
  }
  // A target with no arguments is opened with one argument, so no `args` key.
  const { appId, args: targetArgs } = best.target;
  const effect: Effect =
    targetArgs === undefined
      ? { type: "open", appId }
      : { type: "open", appId, args: targetArgs };
  return { ...lines([[text(`Opening ${best.title}...`)]]), effect };
}

/**
 * The first segment of a `search` row: a button when the Terminal has a command
 * that shows the record, and the id as plain text when it has none. Education,
 * certification and hobby rows point at about.txt, where they are printed: a
 * certification's id is its position, which `cat` cannot read.
 */
function resultLabel(result: SearchResult): Segment {
  const { id } = result;
  switch (result.source) {
    case "entry":
    case "skill":
      return run(id, `cat ${id}`);
    case "app":
      return run(id, `open ${id}`);
    case "education":
    case "certification":
    case "hobby":
      return run("about.txt", "cat about.txt");
    case "contact":
      return run("contact", "contact");
    default:
      return text(id);
  }
}

async function search({ args, env }: Call): Promise<CommandResult> {
  if (args.length === 0) return missingOperand("search");
  const words = args.join(" ");
  let results: readonly SearchResult[];
  try {
    results = await env.search(words, 8);
  } catch {
    return notAvailable("search");
  }
  if (results.length === 0) {
    return lines([[text(`search: nothing matches "${words}"`)]]);
  }
  // The titles start in one column, two after the longest label.
  const labels = results.map(resultLabel);
  const longest = Math.max(...labels.map((l) => lineText([l]).length));
  return lines(
    results.map((r, i): Line => [
      labels[i],
      text(gap(lineText([labels[i]]), longest) + `${r.title}  (${r.detail})`),
    ]),
  );
}

// An original laptop whose screen shows a prompt, like the dock icon.
const LOGO = [
  "  __________",
  " |  >_      |",
  " |          |",
  " |__________|",
  "/____________\\",
] as const;

function neofetch({ env }: Call): CommandResult {
  const kinds = env.content.entriesByKind();
  const skills = env.content.skills();
  const title = PROMPT.slice(0, PROMPT.indexOf(":"));
  // Every count is computed from the content, never written by hand.
  const counts: readonly (readonly [string, number])[] = [
    ["Projects", kinds.project.length + kinds.competition.length],
    ["Hackathons", kinds.hackathon.length],
    ["Skills", skills.length],
    ["Languages", skills.filter((s) => s.category === "language").length],
    ["Certifications", env.content.certifications().length],
  ];
  const info: Line[] = [
    [{ type: "text", text: title, tone: "prompt" }],
    [text("-".repeat(title.length))],
    ...counts.map(([label, count]): Line => [bold(label), text(`: ${count}`)]),
  ];
  return { blocks: [{ type: "neofetch", logo: LOGO, info }] };
}

// Never a plain object indexed by what was typed: `constructor`, `toString`
// and `__proto__` would reach Object.prototype.
const HANDLERS = new Map<string, Handler>([
  ["help", help],
  ["ls", ls],
  ["open", open],
  ["search", search],
  ["whoami", whoami],
  ["contact", contact],
  ["neofetch", neofetch],
  ["clear", () => ({ blocks: [], effect: { type: "clear" } })],
  ["exit", () => ({ blocks: [], effect: { type: "exit" } })],
  ["sudo", () => lines([[text(SUDO_LINE)]])],
]);

function notFound(word: string): CommandResult {
  const line: Line = [
    text(`${word}: command not found. Type `),
    run("help", "help"),
    text(" to see the commands."),
  ];
  return lines([line]);
}

/**
 * Runs one line. Async from the start, so that `open` and `search` can wait for
 * the search to load. A blank line gives no blocks and no effect.
 */
export async function execute(
  line: string,
  env: TerminalEnv,
): Promise<CommandResult> {
  const parsed = parse(line);
  if (parsed === null) return { blocks: [] };
  const handler = HANDLERS.get(parsed.name);
  return handler
    ? handler({ args: parsed.args, word: parsed.word, env })
    : notFound(parsed.word);
}
