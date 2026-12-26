// The Terminal's command engine (#172): pure TypeScript with only type imports,
// no React, no DOM and no store. Every fact comes from env: env.content, which
// the app is meant to fill from api.content (D9), and env.search, which
// searchLoader.ts builds over that content. Only tests import it at runtime so
// far.
import type { ContentProvider } from "@/content/provider";
import type { SearchResult } from "@/lib/search";
import type {
  Entry,
  EntryKind,
  EntryPeriod,
  Skill,
  SkillCategory,
} from "@beself/content";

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

/** Help order, then sudo. `complete` offers these as the first word. */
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

/** A link as it reads on a card: no protocol, `www.` or trailing slash. */
function bareUrl(url: string): string {
  return url
    .replace(/^[a-z][a-z0-9+.-]*:[/][/]/i, "")
    .replace(/^www[.]/i, "")
    .replace(/\/+$/, "");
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
  ["contact", "show my email, GitHub and LinkedIn"],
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
  const { email, github, linkedin } = env.content.profile();
  const rows: (readonly [string, Segment])[] = [
    ["Email:", link(email, `mailto:${email}`)],
    ["GitHub:", link(bareUrl(github), github)],
  ];
  if (linkedin) rows.push(["LinkedIn:", link(bareUrl(linkedin), linkedin)]);
  // One column for the values, one space after the longest label.
  const width = Math.max(...rows.map(([label]) => label.length)) + 1;
  return lines(
    rows.map(([label, value]): Line => [text(label.padEnd(width)), value]),
  );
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

// The next four are copied from lib/search.ts, as it copies from the apps:
// plan 3.4 lets a file repeat a small helper and forbids reaching into another
// module for it, and this file has no value imports. A test ties each copy to
// the text the search prints, so they cannot drift apart unnoticed.

// U+00B7 with a space on each side.
const SEPARATOR = " · ";

const KIND_LABEL: Readonly<Record<EntryKind, string>> = {
  project: "Project",
  competition: "Competition",
  hackathon: "Hackathon",
  experience: "Experience",
  volunteer: "Volunteer",
};

const CATEGORY_LABEL: Readonly<Record<SkillCategory, string>> = {
  language: "Language",
  framework: "Framework",
  library: "Library",
  tool: "Tool",
  practice: "Practice",
};

/**
 * "2026", "2021–2024" or "2026–present", with an en dash (U+2013). A range in
 * one year collapses to the year. Null for an unknown start.
 */
function years(period: EntryPeriod): string | null {
  if (period.start === "unknown") return null;
  const from = period.start.slice(0, 4);
  if (period.end === undefined) return from;
  if (period.end === "present") return `${from}–present`;
  const to = period.end.slice(0, 4);
  return to === from ? from : `${from}–${to}`;
}

// The folder `ls` lists each kind under. A competition sits with the projects.
// The type fails the build when a kind has no folder. `complete` has no
// `entriesByKind`, so it reads this map, and a test ties it to `ls`.
const KIND_FOLDER: Readonly<Record<EntryKind, (typeof FOLDERS)[number]>> = {
  project: "projects",
  competition: "projects",
  hackathon: "hackathons",
  experience: "experience",
  volunteer: "volunteer",
};

/** The segments with two spaces between them. */
const spaced = (segments: readonly Segment[]): Segment[] =>
  segments.flatMap((s, i) => (i === 0 ? [s] : [text("  "), s]));

/** The parts that are set, joined by a comma and a space. */
const commaList = (...parts: readonly (string | null | undefined)[]): string =>
  parts.filter((p): p is string => p !== null && p !== undefined).join(", ");

/** A button that shows a record. */
const catRun = (id: string): Segment => run(id, `cat ${id}`);

/** An entry: title, kind and years, summary, bullets, then tech and links. */
function entryRows(entry: Entry, content: TerminalContent): Line[] {
  const range = years(entry.period);
  const kind = KIND_LABEL[entry.kind];
  const rows: Line[] = [
    [bold(entry.title)],
    [text(range === null ? kind : `${kind}${SEPARATOR}${range}`)],
    [],
    [text(entry.summary)],
  ];
  if (entry.bullets.length > 0) {
    rows.push([], ...entry.bullets.map((b): Line => [text(`- ${b}`)]));
  }
  // A tech id that is not a skill has nothing to show, so it stays plain text.
  const tech: Line[] =
    entry.tech.length === 0
      ? []
      : [
          [
            text("Tech: "),
            ...spaced(
              entry.tech.map((id) =>
                content.skill(id) ? catRun(id) : text(id),
              ),
            ),
          ],
        ];
  const links: Line[] = [];
  for (const [label, url] of [
    ["GitHub: ", entry.links.github],
    ["Demo: ", entry.links.demo],
    ["Site: ", entry.links.site],
  ] as const) {
    if (url !== undefined) links.push([text(label), link(bareUrl(url), url)]);
  }
  if (tech.length + links.length > 0) rows.push([], ...tech, ...links);
  return rows;
}

/** A skill: name, category, description, how it is used, and the entries that use it. */
function skillRows(skill: Skill, content: TerminalContent): Line[] {
  const rows: Line[] = [
    [bold(skill.name)],
    [text(CATEGORY_LABEL[skill.category])],
    [],
    [text(skill.description)],
  ];
  // ADR-0026: how I used it is optional.
  if (skill.howIUsedIt !== undefined) {
    rows.push([], [bold("How I've used it: "), text(skill.howIUsedIt)]);
  }
  const users =
    content.skillsWithUsage().find((s) => s.id === skill.id)?.usedIn ?? [];
  if (users.length > 0) {
    rows.push(
      [],
      [text("Used in: "), ...spaced(users.map((e) => catRun(e.id)))],
    );
  }
  return rows;
}

/**
 * about.txt: the name and tagline, then education, certifications and hobbies.
 * The location, GPA, courses and highlights are left out (D3). A section with
 * nothing in it is left out with its heading.
 */
function aboutRows(content: TerminalContent): Line[] {
  const { name, tagline } = content.profile();
  const rows: Line[] = [[bold(name)], [text(tagline)]];
  const schools = content.education();
  if (schools.length > 0) {
    rows.push([], [bold("Education")]);
    for (const s of schools) {
      rows.push(
        [text(`  ${s.school}`)],
        [text(`    ${commaList(s.program, years(s.period))}`)],
      );
    }
  }
  const certifications = content.certifications();
  if (certifications.length > 0) {
    rows.push([], [bold("Certifications")]);
    for (const c of certifications) {
      rows.push([text(`  ${commaList(c.name, c.issuer, c.year)}`)]);
    }
  }
  const hobbies = content.hobbies();
  if (hobbies.length > 0) {
    rows.push([], [bold("Hobbies")]);
    for (const h of hobbies) {
      rows.push([text(`  ${commaList(h.name, years(h.period))}`)]);
    }
  }
  return rows;
}

const isFolder = (key: string): boolean =>
  (FOLDERS as readonly string[]).includes(key);

/**
 * The rows `cat` prints for a lower-case path, or null when there is no such
 * file. `<folder>/<id>` is the record only if that folder lists it.
 */
function catRows(key: string, content: TerminalContent): Line[] | null {
  if (key === "about.txt") return aboutRows(content);
  const slash = key.indexOf("/");
  if (slash === -1) {
    // A bare id: an entry first, then a skill.
    const entry = content.entry(key);
    if (entry) return entryRows(entry, content);
    const skill = content.skill(key);
    return skill ? skillRows(skill, content) : null;
  }
  const folder = key.slice(0, slash);
  const id = key.slice(slash + 1);
  if (!isFolder(folder) || id === "" || id.includes("/")) return null;
  if (folder === "skills") {
    const skill = content.skill(id);
    return skill ? skillRows(skill, content) : null;
  }
  const entry = content.entry(id);
  return entry && KIND_FOLDER[entry.kind] === folder
    ? entryRows(entry, content)
    : null;
}

function cat({ args, env }: Call): CommandResult {
  const arg = args[0];
  if (arg === undefined) return missingOperand("cat");
  // Case does not matter. Messages echo the argument as typed.
  const key = arg.toLowerCase();
  if (isFolder(key.replace(/\/+$/, ""))) {
    return lines([[text(`cat: ${arg}: Is a directory`)]]);
  }
  const rows = catRows(key, env.content);
  return lines(rows ?? [[text(`cat: ${arg}: No such file or directory`)]]);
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
  const { linkedin } = env.content.profile();
  if (linkedin) {
    info.push([
      bold("LinkedIn"),
      text(": "),
      link(bareUrl(linkedin), linkedin),
    ]);
  }
  return { blocks: [{ type: "neofetch", logo: LOGO, info }] };
}

// Never a plain object indexed by what was typed: `constructor`, `toString`
// and `__proto__` would reach Object.prototype.
const HANDLERS = new Map<string, Handler>([
  ["help", help],
  ["ls", ls],
  ["cat", cat],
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

/** The longest text every item starts with. */
function commonPrefix(items: readonly string[]): string {
  let prefix = items[0] ?? "";
  for (const item of items) {
    while (!item.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  return prefix;
}

/** What `cat` can read from a folder, as `<folder>/<id>`. */
function folderPaths(
  folder: string,
  content: Pick<TerminalContent, "entries" | "skills">,
): string[] {
  const ids =
    folder === "skills"
      ? content.skills().map((s) => s.id)
      : content
          .entries()
          .filter((e) => KIND_FOLDER[e.kind] === folder)
          .map((e) => e.id);
  return ids.map((id) => `${folder}/${id}`);
}

/** What can follow `command`, from the content. Lower case, in a fixed order. */
function argumentCandidates(
  command: string,
  word: string,
  content: Pick<TerminalContent, "entries" | "skills">,
): string[] {
  const ids = [
    ...content.entries().map((e) => e.id),
    ...content.skills().map((s) => s.id),
  ];
  const names = [...FOLDERS.map((f) => `${f}/`), "about.txt"];
  switch (command) {
    case "ls":
      return names;
    case "cat":
      return word.includes("/")
        ? FOLDERS.flatMap((f) => folderPaths(f, content))
        : [...names, ...ids];
    case "open":
      return ids;
    default:
      return [];
  }
}

/**
 * Tab completion (T1). Gives the line with its last word completed, or null
 * when Tab should move focus as it always does. It never traps focus: it gives
 * null for a blank line, a line that ends in a space, a third word or later, a
 * word nothing starts with, and any Tab that would change nothing.
 *
 * The first word completes to a command, and the second to what `ls`, `cat` or
 * `open` can take. The match is on lower case, and the line gets the canonical
 * lower-case text. One match completes the word, with a space after it unless it
 * is a folder. Several matches complete their common prefix and list nothing
 * (T7), but only if it goes beyond what was typed.
 */
export function complete(
  line: string,
  content: Pick<TerminalContent, "entries" | "skills">,
): string | null {
  if (line.trim() === "" || /\s$/.test(line)) return null;
  const words = line.trim().split(/\s+/);
  if (words.length > 2) return null;
  const word = words[words.length - 1];
  const head = line.slice(0, line.length - word.length);
  const typed = word.toLowerCase();
  const candidates =
    words.length === 1
      ? [...COMMANDS]
      : argumentCandidates(words[0].toLowerCase(), typed, content);
  // A set, so an id that an entry and a skill share counts once.
  const matches = [...new Set(candidates)].filter((c) => c.startsWith(typed));
  let completed: string;
  if (matches.length === 1) {
    completed = matches[0].endsWith("/") ? matches[0] : `${matches[0]} `;
  } else if (matches.length > 1) {
    completed = commonPrefix(matches);
    // Not longer than the word: no progress, even if only the case differs.
    if (completed.length <= word.length) return null;
  } else {
    return null;
  }
  const result = head + completed;
  // No progress: Tab moves focus.
  return result === line ? null : result;
}
