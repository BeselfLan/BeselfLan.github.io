import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  bootFlavour,
  bootGroups,
  content,
  skillsWithUsage,
  type Entry,
  type MediaManifest,
} from "./index";
import { ContentSchema, MediaManifestSchema } from "./schema";

const phoneShaped = (s: string): boolean =>
  /(?:\+?\d[\s().-]*){10,}|(?:\d[^A-Za-z0-9]{0,3}){9,}\d/.test(s);
const emails = (s: string): string[] =>
  s.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [];
const streetShaped = (s: string): boolean =>
  /\b\d{1,5}\s+(?:[A-Z][a-z]+\s+){1,3}(?:Dr|Drive|Ave|Avenue|St|Street|Rd|Road|Blvd|Boulevard|Cres|Crescent|Ct|Court|Way|Lane|Ln)\b/.test(
    s,
  );
const everything = JSON.stringify({ content, bootFlavour });

const sentences = (s: string): number => s.trim().split(/(?<=[.!?])\s+/).length;

// id kind period featured video tech... ("-" for none). Rows are in `order`.
const INVENTORY = [
  "gpt2-cpp project 2026-present F - cpp python numpy openmp",
  "bash-shell project 2026-present F - c posix valgrind python",
  "tetris-asm project 2025 F - mips-asm",
  "trivia-knockouts project 2026-present F - react typescript nextjs python gemini-api",
  "todo-fullstack project 2026-present F - javascript typescript react express nodejs postgresql docker caddy",
  "invoice-creator project 2026-present F - react typescript dexie",
  "painting-ml project 2026 F - python numpy pandas scikit-learn",
  "deadknight project 2024 F deadknight java git github",
  "3d-engine project 2023-2024 F 3d-engine java java-swing",
  "competitive-programming competition 2021-present F - python cpp",
  "portfolio-site project 2023-present F - html css react nextjs typescript",
  "emberhacks hackathon 2026 F - python opencv gemini-api",
  "utmist-ai2 hackathon 2025 F - python pytorch git",
  "thornhill-cs-club experience 2021-2024 F - -",
  "kortright-volunteer volunteer 2022-2023 - - -",
  "thornhill-concerts volunteer 2022-2024 - - -",
  "music-council volunteer 2022-2024 - - -",
  "fnaf-project project 2024 - fnaf java",
  "pong project 2024 - - java",
  "flappybird project 2025 - - unity csharp",
  "poker-trainer project 2025 - - python",
  "honeypot project 2026 - - typescript nodejs",
  "edu-video-generator project 2026 - - typescript remotion",
];

// The browser gets the data as it is written, not as Zod returns it.
describe("the data against the schema", () => {
  it("parses to exactly what it was", () => {
    expect(ContentSchema.parse(content)).toStrictEqual(content);
  });
});

describe("entry inventory (Appendix A.1)", () => {
  it("has exactly the listed entries", () => {
    expect(content.entries).toHaveLength(INVENTORY.length);
    expect(content.entries.map((e) => e.id).sort()).toEqual(
      INVENTORY.map((r) => r.split(" ")[0]).sort(),
    );
  });

  // The order a visitor sees. Other tests take it from the content.
  it("lists them in the order of the rows", () => {
    const ordered = [...content.entries].sort((a, b) => a.order - b.order);
    expect(ordered.map((e) => e.id)).toEqual(
      INVENTORY.map((r) => r.split(" ")[0]),
    );
  });

  it("entry ids are unique", () => {
    const ids = content.entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(INVENTORY)("%s matches its row", (row) => {
    const [id, kind, period, featured, video, ...tech] = row.split(" ");
    const e = content.entries.find((x) => x.id === id);
    expect(e).toBeDefined();
    expect(e?.kind).toBe(kind);
    const [start, end] = period.split("-");
    expect(e?.period).toEqual(end ? { start, end } : { start });
    expect(e?.featured).toBe(featured === "F");
    expect(e?.media?.video).toBe(video === "-" ? undefined : video);
    expect(e?.tech).toEqual(tech[0] === "-" ? [] : tech);
  });

  it("every entry has 0 to 4 bullets (ADR-0026)", () => {
    for (const e of content.entries) {
      expect(e.bullets.length, e.id).toBeLessThanOrEqual(4);
    }
  });

  it("every summary is 1 to 3 sentences (ADR-0026)", () => {
    for (const e of content.entries) {
      expect(sentences(e.summary), e.id).toBeLessThanOrEqual(3);
    }
  });

  it("tetris says MIPS", () => {
    const t = content.entries.find((e) => e.id === "tetris-asm");
    expect(JSON.stringify(t)).toMatch(/MIPS/);
  });
});

const SKILLS = {
  language:
    "python java mips-asm c cpp sql typescript javascript html css r csharp",
  framework: "react nextjs express nodejs unity remotion partykit",
  library:
    "numpy pandas pytorch scikit-learn opencv mediapipe dexie java-swing gemini-api openmp",
  tool: "git github bash vscode intellij pycharm eclipse ssh docker valgrind postgresql nginx caddy posix excel powerpoint sharepoint",
  practice: "oop agile rest-api oauth-jwt",
};
// Not in any entry's tech list, but a source ties them to an entry.
const LINKED = "sql nginx rest-api oauth-jwt bash oop".split(" ");
// No howIUsedIt: the Skills panel shows the description only (ADR-0026).
const DESCRIPTION_ONLY =
  "r vscode intellij pycharm eclipse ssh excel powerpoint sharepoint agile partykit mediapipe".split(
    " ",
  );

const shortTitle = (title: string): string =>
  title.split(/ --| \(| in | for | with /)[0].toLowerCase();
const FIRST_PERSON = /\b(I|my)\b/;

// The sites the Browser app may frame (#197): id, note and extra sandbox tokens.
const EMBEDS = {
  "trivia-knockouts": {},
  "todo-fullstack": { note: "To sign in, open it in a new tab." },
  "invoice-creator": { sandbox: ["allow-downloads", "allow-modals"] },
};

describe("framed sites", () => {
  const framed = content.entries.filter((e) => e.embed);

  it("are exactly the listed entries, with their note and tokens", () => {
    expect(
      Object.fromEntries(framed.map((e) => [e.id, e.embed])),
    ).toStrictEqual(EMBEDS);
  });

  it("are featured, use https and are not this site", () => {
    const own = new URL(content.profile.site).origin;
    for (const entry of framed) {
      const site = new URL(entry.links.site!);
      expect(entry.featured, entry.id).toBe(true);
      expect(site.protocol, entry.id).toBe("https:");
      expect(site.origin, entry.id).not.toBe(own);
    }
  });
});

describe("an entry with its own app (#198)", () => {
  it("is GPT-2 alone, with its button", () => {
    expect(
      content.entries.flatMap((e) => (e.launch ? [[e.id, e.launch]] : [])),
    ).toStrictEqual([
      ["gpt2-cpp", { app: "gpt2-speed", label: "Run the speed test" }],
    ]);
  });

  // The last sentence credits Claude, so no edit may drop it by accident.
  it("keeps GPT-2's summary word for word", () => {
    expect(content.entries.find((e) => e.id === "gpt2-cpp")?.summary).toBe(
      "GPT-2 small (124M parameters) running on the CPU in plain C++, with no ML libraries. I wrote the matrix and attention operations, the forward pass and the KV cache, after a first version in NumPy. Claude generated the guide, the tests and the starter files.",
    );
  });
});

describe("skills", () => {
  const usage = skillsWithUsage();

  it.each(Object.entries(SKILLS))(
    "has exactly the listed %s skills",
    (category, ids) => {
      const actual = content.skills
        .filter((s) => s.category === category)
        .map((s) => s.id)
        .sort();
      expect(actual).toEqual(ids.split(" ").sort());
    },
  );

  // The order of the Skills window and of `ls skills`.
  it("lists them in the order above", () => {
    expect(content.skills.map((s) => s.id)).toEqual(
      Object.values(SKILLS).join(" ").split(" "),
    );
  });

  it("has 50 skills with unique ids", () => {
    const ids = content.skills.map((s) => s.id);
    expect(ids).toHaveLength(50);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every tech id is a skill", () => {
    const ids = new Set(content.skills.map((s) => s.id));
    for (const e of content.entries) {
      for (const t of e.tech) expect(ids.has(t), `${e.id}: ${t}`).toBe(true);
    }
  });

  it("exactly these 18 skills have no entry", () => {
    const unused = usage
      .filter((s) => s.usedIn.length === 0)
      .map((s) => s.id)
      .sort();
    expect(unused).toEqual([...LINKED, ...DESCRIPTION_ONLY].sort());
  });

  it("howIUsedIt is set on every skill except the 12 description-only ones (ADR-0026)", () => {
    expect(DESCRIPTION_ONLY).toHaveLength(12);
    for (const s of usage) {
      expect(s.howIUsedIt === undefined, s.id).toBe(
        DESCRIPTION_ONLY.includes(s.id),
      );
    }
  });

  it("descriptions are neutral and short", () => {
    for (const s of content.skills) {
      expect(sentences(s.description), s.id).toBeLessThanOrEqual(2);
      expect(s.description, s.id).not.toMatch(/\b(I|my|me|we)\b/);
    }
  });

  it("used skills say how and name an entry that uses them", () => {
    const used = usage.filter((s) => s.usedIn.length > 0);
    expect(used).toHaveLength(32);
    for (const s of used) {
      const copy = s.howIUsedIt ?? "";
      expect(copy, s.id).toMatch(FIRST_PERSON);
      expect(sentences(copy), s.id).toBeGreaterThanOrEqual(2);
      expect(sentences(copy), s.id).toBeLessThanOrEqual(3);
      expect(
        s.usedIn.some((e) => copy.toLowerCase().includes(shortTitle(e.title))),
        s.id,
      ).toBe(true);
    }
  });

  it("linked skills name their entry", () => {
    const entryFor: Record<string, string> = {
      sql: "full-stack todo list",
      nginx: "full-stack todo list",
      "rest-api": "full-stack todo list",
      "oauth-jwt": "full-stack todo list",
      bash: "bash terminal recreation",
      oop: "deadknight",
    };
    for (const id of LINKED) {
      const s = content.skills.find((x) => x.id === id);
      expect(s?.howIUsedIt?.toLowerCase(), id).toContain(entryFor[id]);
      expect(s?.howIUsedIt, id).toMatch(FIRST_PERSON);
    }
  });

  it.each(["openmp", "cpp", "numpy"])("%s names the GPT-2 project", (id) => {
    const s = content.skills.find((x) => x.id === id);
    expect(s?.howIUsedIt).toContain("GPT-2 Inference in C++");
  });

  it("mips-asm says MIPS", () => {
    const s = content.skills.find((x) => x.id === "mips-asm");
    expect(s?.name).toBe("MIPS Assembly");
    expect(s?.description).toMatch(/MIPS/);
    expect(s?.howIUsedIt).toMatch(/MIPS/);
  });

  it("icons follow the id", () => {
    for (const s of content.skills) {
      expect(s.icon).toBe(`/icons/skills/${s.id}.svg`);
    }
  });

  it("level and since stay unset", () => {
    for (const s of content.skills) {
      expect(s.level, s.id).toBeUndefined();
      expect(s.since, s.id).toBeUndefined();
    }
  });

  it("copy about this website claims nothing unshipped", () => {
    const about = content.skills.filter((s) =>
      (s.howIUsedIt ?? "").toLowerCase().includes("this website"),
    );
    expect(about.length).toBeGreaterThan(0);
    for (const s of about) {
      expect(s.howIUsedIt, s.id).not.toMatch(
        /\b(laptop|boot|desktop|dock|windows?|carousel|deployed|live|fails the build|will)\b/i,
      );
    }
  });
});

describe("safety", () => {
  it("detector works on values built at runtime", () => {
    const d = "9".repeat(3);
    expect(phoneShaped("9".repeat(10))).toBe(true);
    expect(phoneShaped([d, d, "9".repeat(4)].join("-"))).toBe(true);
    for (const sep of ["/", "_", "–"]) {
      expect(phoneShaped([d, d, "9".repeat(4)].join(sep))).toBe(true);
    }
    // Wide spacing: only the first alternative catches it.
    expect(phoneShaped([d, d, "9".repeat(4)].join("    "))).toBe(true);
    expect(phoneShaped("2021-2024")).toBe(false);
  });

  it("no phone-shaped value in content or bootFlavour", () => {
    expect(phoneShaped(everything)).toBe(false);
  });

  it("email detector works", () => {
    expect(emails(["a", "b.org"].join("@"))).toHaveLength(1);
    // One boot line holds a bare @, so the character alone is not a test.
    expect(emails("x @ y")).toEqual([]);
  });

  it("the only address in the data is the profile's", () => {
    expect(emails(everything)).toEqual([content.profile.email]);
  });

  it("street detector works", () => {
    expect(streetShaped(["12", "Sample", "Road"].join(" "))).toBe(true);
    expect(streetShaped("no address here")).toBe(false);
  });

  it("no street address in content or bootFlavour", () => {
    expect(streetShaped(everything)).toBe(false);
  });

  it("RISC-V never appears", () => {
    expect(everything).not.toMatch(/risc\W?v/i);
  });

  it("the unmeasured 15x and 16x claims never appear", () => {
    expect(everything).not.toMatch(
      /\b(?:15|16)\s*(?:x\b|×)|(?:\bx|×)\s*(?:15|16)\b/i,
    );
  });

  const trivia = content.entries.find((e) => e.id === "trivia-knockouts");
  it.skipIf(!trivia)("trivia makes no parallel claim", () => {
    expect(JSON.stringify(trivia)).not.toMatch(/parallel|concurren/i);
  });
});

describe("profile", () => {
  const { profile } = content;

  it("no placeholder remains", () => {
    expect(profile.name).toBe("Beself Lan");
    expect(JSON.stringify(profile)).not.toMatch(
      /placeholder|example\.(?:com|org)/i,
    );
    expect(profile.summary).toHaveLength(2);
  });

  it("links the LinkedIn page and names the new address", () => {
    expect(profile.linkedin).toBe("https://www.linkedin.com/in/beselflan/");
    expect(profile.site).toBe("https://beself.dev");
    const site = content.entries.find((e) => e.id === "portfolio-site");
    expect(site?.links.site).toBe("https://beself.dev");
  });

  it("no data file names the old address", () => {
    const dir = join(repo, "packages/content/src/data");
    const files = readdirSync(dir);
    expect(files.length).toBeGreaterThan(0);
    // The repository is still named after the old address, so its URL stays.
    const old = /(?<!github\.com\/BeselfLan\/)beselflan\.github\.io/i;
    for (const f of files) {
      expect(readFileSync(join(dir, f), "utf8"), f).not.toMatch(old);
    }
  });

  it("the summary leaves out the job-application lines", () => {
    for (const line of profile.summary) expect(line).not.toMatch(/\bjob\b/i);
  });

  it("location holds no street detail", () => {
    expect(profile.location).not.toMatch(/\d/);
  });

  it("reserved fields stay empty", () => {
    expect(profile.spokenLanguages).toEqual([]);
    expect(profile.avatar).toBeUndefined();
  });
});

describe("education", () => {
  const { education, courses, certifications, profile } = content;

  it.each([
    [
      0,
      "utm",
      "University of Toronto Mississauga",
      "Specialist Computer Science + Minor Applied Statistics (HBSc)",
      { start: "2024", end: "2029" },
      "3.8/4.0",
    ],
    [
      1,
      "thornhill-ss",
      "Thornhill Secondary School",
      "High school diploma",
      { start: "2020", end: "2024" },
      undefined,
    ],
  ])(
    "education matches: row %i (%s)",
    (i, id, school, program, period, gpa) => {
      const e = education[i];
      expect(e.id).toBe(id);
      expect(e.school).toBe(school);
      expect(e.program).toBe(program);
      expect(e.period).toEqual(period);
      expect(e.gpa).toBe(gpa);
    },
  );

  it("education has exactly the two records", () => {
    expect(education.map((e) => e.id)).toEqual(["utm", "thornhill-ss"]);
  });

  it("highlights match", () => {
    expect(education[0].highlights).toEqual([]);
    expect(education[1].highlights).toEqual([
      "AP score of 5 for Computer Science A and BC Calculus",
      "Distinction in Waterloo Canadian Computing Contest Senior Division 2023 & 2024",
      "Distinction in Waterloo Canadian Senior Mathematics Contest 2024",
      "Honour Society 2021-2024",
    ]);
  });

  it("education locations hold no street detail", () => {
    for (const e of education) expect(e.location).not.toMatch(/\d/);
  });

  // code|name, in Appendix A.2 order; "-" for no code.
  const COURSES = [
    "-|Intro to Information Security",
    "-|Operating Systems",
    "-|Fundamentals of Robotics",
    "CSC209|Software Tools & System Design",
    "CSCB58|Computer Organization",
    "MAT223/224|Linear Algebra I & II",
    "CSC311|Introduction to Machine Learning",
    "CSC263|Data Structures and Analysis",
    "CSC207|Software Design",
    "CSC108/148|Introduction to Computer Science",
    "STAB52|Introduction to Probability I & II",
    "CSC236|Introduction to the Theory of Computation",
    "MGTA01|Introduction to Business",
  ];

  it("courses match", () => {
    expect(courses.map((c) => `${c.code ?? "-"}|${c.name}`)).toEqual(COURSES);
    for (const c of courses.slice(0, 3)) expect("code" in c).toBe(false);
  });

  it("course names carry no code", () => {
    for (const c of courses) expect(c.name).not.toContain("(");
  });

  it("certifications match", () => {
    expect(certifications.map((c) => c.name)).toEqual([
      "Emergency First Aid with CPR-B",
      "Bronze Cross",
      "Bronze Medallion",
      "Bronze Star",
    ]);
    expect(new Set(certifications.map((c) => c.issuer)).size).toBe(1);
    for (const c of certifications) expect(c.year).toBeUndefined();
  });

  it("names are unique", () => {
    for (const names of [
      courses.map((c) => c.name),
      certifications.map((c) => c.name),
    ]) {
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it("no LaTeX is left", () => {
    // JSON.stringify doubles a stray backslash, so a kept \& is caught.
    expect(
      JSON.stringify({ education, courses, summary: profile.summary }),
    ).not.toMatch(/\\\\/);
  });
});

describe("hobbies and flavour", () => {
  const { hobbies } = content;
  const cp = content.entries.find((e) => e.id === "competitive-programming");

  it("hobbies match", () => {
    expect(hobbies.map((h) => h.id)).toEqual([
      "piano",
      "swimming",
      "bouldering",
      "competitive-programming",
    ]);
    expect(new Set(hobbies.map((h) => h.id)).size).toBe(4);
    expect(hobbies[0].name).toBe("Piano");
    expect(hobbies[0].period).toEqual({ start: "2014", end: "present" });
    expect(hobbies[1].name).toBe("Swimming");
    expect(hobbies[1].period).toEqual({ start: "2012", end: "present" });
    for (const h of hobbies) expect(h.bullets).toHaveLength(2);
  });

  it("bouldering is the owner's copy", () => {
    const h = hobbies.find((x) => x.id === "bouldering");
    expect(h?.name).toBe("Bouldering");
    expect(h?.period).toEqual({ start: "2026-08", end: "present" });
    expect(h?.bullets).toEqual([
      "Started in August 2026 and climb at Basecamp's Queens Campus",
      "Currently climbing green and blue tag problems",
    ]);
  });

  it("hobby icons follow the id", () => {
    for (const h of hobbies) expect(h.icon).toBe(`/icons/entries/${h.id}.svg`);
  });

  it("the competitive-programming hobby adds no claim", () => {
    const h = hobbies.find((x) => x.id === "competitive-programming");
    expect(cp).toBeDefined();
    expect(h?.period).toEqual(cp?.period);
    expect(h?.bullets).toHaveLength(2);
    // Every number, and every capitalised word after the first, in a hobby
    // bullet must come from the entry's own summary or bullets.
    const source = [cp?.summary ?? "", ...(cp?.bullets ?? [])].join(" ");
    for (const b of h?.bullets ?? []) {
      const claims = [
        ...(b.match(/\d+(?:,\d{3})*\+?/g) ?? []),
        ...b
          .split(/\s+/)
          .slice(1)
          .map((w) => w.replace(/[^\w+]/g, ""))
          .filter((w) => /^[A-Z]/.test(w)),
      ];
      expect(claims.length, b).toBeGreaterThan(0);
      for (const c of claims) expect(source, `${b}: ${c}`).toContain(c);
    }
  });

  it("competitive-programming prints once", () => {
    const g = bootGroups();
    expect(g.hobbies.map((h) => h.id)).toContain("competitive-programming");
    expect(g.projects.map((e) => e.id)).not.toContain(
      "competitive-programming",
    );
  });

  it("no LaTeX is left in hobbies", () => {
    expect(JSON.stringify(hobbies)).not.toMatch(/\\\\/);
  });

  it("bootFlavour matches Appendix B", () => {
    expect(bootFlavour).toEqual([
      "BeselfOS 2.0.0-portfolio (tty1)",
      "[    0.000000] Booting BeselfOS 2.0.0 on x86_64 (beself.dev)",
      "[    0.004213] Detected: 1 x Beself Lan, Computer Science @ UTM",
      "[  OK  ] Started Load Kernel Modules",
      "[  OK  ] Mounted /home/beself",
      "[  OK  ] Reached target Basic System",
    ]);
  });
});

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const publicDir = join(repo, "apps/web/public");
const manifestPath = join(publicDir, "media/manifest.json");
const hasSvg = (dir: string): boolean =>
  existsSync(dir) && readdirSync(dir).some((f) => f.endsWith(".svg"));
const missing = (paths: string[], root: string): string[] =>
  paths.filter((p) => !existsSync(join(root, p)));
const unknownMedia = (entries: Entry[], manifest: MediaManifest): string[] => {
  const ids = new Set(manifest.map((m) => m.id));
  return entries.flatMap((e) =>
    e.media?.video && !ids.has(e.media.video) ? [e.media.video] : [],
  );
};

describe("gated file checks", () => {
  const temps: string[] = [];
  const tmp = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "content-"));
    temps.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const d of temps.splice(0))
      rmSync(d, { recursive: true, force: true });
  });

  it("hasSvg counts only SVGs directly in the folder", () => {
    const dir = tmp();
    expect(hasSvg(join(dir, "nope"))).toBe(false);
    writeFileSync(join(dir, "y.png"), "");
    mkdirSync(join(dir, "legacy"));
    writeFileSync(join(dir, "legacy", "x.svg"), "");
    expect(hasSvg(dir)).toBe(false);
    writeFileSync(join(dir, "a.svg"), "");
    expect(hasSvg(dir)).toBe(true);
  });

  it("missing reports gaps", () => {
    const dir = tmp();
    writeFileSync(join(dir, "a.svg"), "");
    expect(missing(["a.svg", "b.svg"], dir)).toEqual(["b.svg"]);
    expect(missing(["/a.svg"], dir)).toEqual([]);
  });

  it("unknownMedia reports ids not in the manifest", () => {
    const base = content.entries[0];
    const withVideo: Entry = { ...base, media: { video: "nope" } };
    const without: Entry = { ...base, media: undefined };
    expect(unknownMedia([withVideo, without], [])).toEqual(["nope"]);
    expect(unknownMedia([without], [])).toEqual([]);
  });

  const skillsDir = join(publicDir, "icons/skills");
  const entriesDir = join(publicDir, "icons/entries");

  it.skipIf(!hasSvg(skillsDir))("every skill icon file exists", () => {
    expect(
      missing(
        content.skills.map((s) => s.icon),
        publicDir,
      ),
    ).toEqual([]);
  });

  it.skipIf(!hasSvg(entriesDir))(
    "every featured entry has an icon file",
    () => {
      expect(
        missing(
          content.entries.filter((e) => e.featured).map((e) => e.icon),
          publicDir,
        ),
      ).toEqual([]);
    },
  );

  it.skipIf(!existsSync(manifestPath))(
    "every media id is in the manifest",
    () => {
      const manifest = MediaManifestSchema.parse(
        JSON.parse(readFileSync(manifestPath, "utf8")),
      );
      expect(unknownMedia(content.entries, manifest)).toEqual([]);
    },
  );
});

describe("docs", () => {
  const read = () => readFileSync(join(repo, "docs/CONTENT.md"), "utf8");

  it("CONTENT.md gives the steps in order", () => {
    const doc = read();
    const at = [
      "src/data/projects.ts",
      "INVENTORY",
      "icons/entries/",
      "scripts/media/convert.sh",
      "npm run check",
    ].map((s) => doc.indexOf(s));
    for (const i of at) expect(i).toBeGreaterThanOrEqual(0);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(new Set(at).size).toBe(at.length);
  });

  it("CONTENT.md holds no contact data", () => {
    const doc = read();
    expect(emails(doc)).toEqual([]);
    expect(phoneShaped(doc)).toBe(false);
    expect(streetShaped(doc)).toBe(false);
  });
});
