// The Terminal's command engine (#172): pure TypeScript with only type imports,
// no React, no DOM and no store. Every fact comes from env.content, which the
// app is meant to fill from api.content (D9). Nothing imports this module yet.
import type { ContentProvider } from "@/content/provider";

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
export interface TerminalEnv {
  content: TerminalContent;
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

// Never a plain object indexed by what was typed: `constructor`, `toString`
// and `__proto__` would reach Object.prototype.
const HANDLERS = new Map<string, Handler>([
  ["help", help],
  ["whoami", whoami],
  ["contact", contact],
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
