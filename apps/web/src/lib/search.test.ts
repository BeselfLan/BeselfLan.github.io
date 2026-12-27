// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Education, Entry, Profile, Skill } from "@beself/content";
import { viewFor as projectsView } from "@/apps/projects/filters";
import { viewFor as skillsView } from "@/apps/skills/tabs";
import { staticContent } from "@/content/static";
import { apps, getApp } from "@/os/apps/registry";
import {
  ALIASES,
  buildSearchIndex,
  matchRanges,
  searchContent,
  type SearchApp,
  type SearchContent,
} from "./search";

// The tests run against the real content and the real registry, and against
// small fixtures where the real data cannot pin an order. No fixture id
// contains the query it is searched with, so a hit comes from the field under
// test and not from an id. The fixture profile is the same: no name of the
// Contact record it makes contains a fixture query, so that record joins no
// fixture result, except in the handle test, which is about it.

const index = buildSearchIndex(staticContent, apps);

const keysOf = (query: string, limit?: number, idx = index): string[] =>
  searchContent(idx, query, limit === undefined ? {} : { limit }).map(
    (r) => r.key,
  );

function entry(over: Partial<Entry> & Pick<Entry, "id" | "title">): Entry {
  return {
    kind: "project",
    period: { start: "2020" },
    tech: [],
    summary: "x",
    bullets: [],
    links: {},
    icon: "/x.svg",
    featured: false,
    order: 0,
    ...over,
  };
}

function skill(id: string, name: string): Skill {
  return {
    id,
    name,
    category: "language",
    icon: `/icons/skills/${id}.svg`,
    color: "#000000",
    description: "d",
  };
}

const PROFILE: Profile = {
  name: "Fixture Person",
  tagline: "Tagline",
  location: "Place",
  email: "person@example.com",
  github: "https://github.com/Fixture",
  site: "https://example.com",
  summary: [],
  spokenLanguages: [],
};

function fixture(
  entries: Entry[],
  skills: Skill[] = [],
  education: Education[] = [],
): SearchContent {
  return {
    profile: () => PROFILE,
    entries: () => entries,
    skills: () => skills,
    education: () => education,
    certifications: () => [],
    hobbies: () => [],
  };
}

function fixtureIndex(
  entries: Entry[],
  skills: Skill[] = [],
  appList: SearchApp[] = [],
  education: Education[] = [],
) {
  return buildSearchIndex(fixture(entries, skills, education), appList);
}

describe("real content: ranks", () => {
  it('"python" gives the skill first, then the entries that use it', () => {
    const keys = keysOf("python", Infinity);
    expect(keys[0]).toBe("skill:python");
    const users = staticContent
      .entries()
      .filter((e) => e.tech.includes("python"))
      .map((e, position) => ({ e, position }))
      .sort(
        (a, b) =>
          Number(b.e.featured) - Number(a.e.featured) ||
          a.e.order - b.e.order ||
          a.position - b.position,
      )
      .map(({ e }) => `entry:${e.id}`);
    expect(users.length).toBeGreaterThanOrEqual(2);
    // A tech match outranks a summary match, so the users come straight after
    // the skill.
    expect(keys.slice(1, 1 + users.length)).toEqual(users);
  });

  it('"browser" gives the Browser app first', () => {
    expect(keysOf("browser")[0]).toBe("app:browser");
  });

  it('"trivia" gives Trivia Game (knockouts) first', () => {
    expect(keysOf("trivia")[0]).toBe("entry:trivia-knockouts");
  });

  it('"utm" gives the education record first, then the hackathon', () => {
    const found = searchContent(index, "utm");
    expect(found[0].key).toBe("education:utm");
    expect(found[0].target).toEqual({ appId: "about" });
    expect("args" in found[0].target).toBe(false);
    expect(found[1].key).toBe("entry:utmist-ai2");
  });

  it("ignores case, accents and the space around the query", () => {
    expect(keysOf("PYTHÖN")[0]).toBe("skill:python");
    expect(keysOf("  Python  ")[0]).toBe("skill:python");
    expect(keysOf("pytḧon")[0]).toBe("skill:python");
  });

  it("needs every word of the query to match", () => {
    const both = keysOf("python trivia", Infinity);
    expect(both[0]).toBe("entry:trivia-knockouts");
    // An OR would also list the skill, which matches "python" alone.
    expect(both).not.toContain("skill:python");
    expect(keysOf("python zzzz", Infinity)).toEqual([]);
  });

  it("returns nothing for a query that matches nothing or is empty", () => {
    expect(keysOf("zzzz")).toEqual([]);
    expect(keysOf("   ")).toEqual([]);
    expect(keysOf("")).toEqual([]);
  });
});

describe("aliases", () => {
  it("are the six of the plan, each for a skill that exists", () => {
    expect(ALIASES).toEqual({
      js: "javascript",
      ts: "typescript",
      py: "python",
      "c++": "cpp",
      "c#": "csharp",
      asm: "mips-asm",
    });
    for (const id of Object.values(ALIASES)) {
      expect(staticContent.skill(id), id).toBeDefined();
    }
  });

  it('"js" gives JavaScript first and an entry that uses it', () => {
    const keys = keysOf("js", Infinity);
    expect(keys[0]).toBe("skill:javascript");
    expect(staticContent.entry("todo-fullstack")?.tech).toContain("javascript");
    expect(keys).toContain("entry:todo-fullstack");
  });

  it.each([
    ["ts", "skill:typescript"],
    ["py", "skill:python"],
    ["asm", "skill:mips-asm"],
    ["c++", "skill:cpp"],
    ["c#", "skill:csharp"],
  ])("%s gives %s first", (alias, key) => {
    expect(keysOf(alias)[0]).toBe(key);
  });

  it("reach an entry through its tech, and only when the skill exists", () => {
    // The entry's own fields hold no "js". The real todo-fullstack entry would
    // also match through its Node.js skill, so the alias is pinned here.
    const user = entry({ id: "plain", title: "Plain", tech: ["javascript"] });
    expect(keysOf("js", undefined, fixtureIndex([user]))).toEqual([]);
    const withSkill = fixtureIndex([user], [skill("javascript", "JavaScript")]);
    expect(keysOf("js", undefined, withSkill)).toEqual([
      "skill:javascript",
      "entry:plain",
    ]);
  });
});

describe("the limit", () => {
  const all = keysOf("e", Infinity);

  it("is 8 by default and shortens the list from the end", () => {
    expect(all.length).toBeGreaterThan(8);
    expect(keysOf("e")).toEqual(all.slice(0, 8));
    expect(keysOf("e", 3)).toEqual(all.slice(0, 3));
  });

  it("returns nothing for 0, a negative number or NaN", () => {
    expect(keysOf("e", 0)).toEqual([]);
    expect(keysOf("e", -1)).toEqual([]);
    expect(keysOf("e", NaN)).toEqual([]);
  });

  it("rounds a fraction down", () => {
    expect(keysOf("e", 2.9)).toEqual(all.slice(0, 2));
    expect(keysOf("e", 0.5)).toEqual([]);
  });
});

describe("real content: details and targets", () => {
  // The first result of each query: key, detail and target.
  const rows = [
    [
      "trivia",
      "entry:trivia-knockouts",
      "Project · 2026–present",
      {
        appId: "projects",
        args: { item: "trivia-knockouts", filter: "project" },
      },
    ],
    [
      "competitive programming",
      "entry:competitive-programming",
      "Competition · 2021–present",
      {
        appId: "projects",
        args: { item: "competitive-programming", filter: "project" },
      },
    ],
    [
      "emberhacks",
      "entry:emberhacks",
      "Hackathon · 2026",
      {
        appId: "projects",
        args: { item: "emberhacks", filter: "hackathon" },
      },
    ],
    [
      "kortright",
      "entry:kortright-volunteer",
      "Volunteer · 2022–2023",
      {
        appId: "projects",
        args: { item: "kortright-volunteer", filter: "volunteer" },
      },
    ],
    [
      "computer programming club",
      "entry:thornhill-cs-club",
      "Experience · 2021–2024",
      {
        appId: "projects",
        args: { item: "thornhill-cs-club", filter: "experience" },
      },
    ],
    [
      "python",
      "skill:python",
      "Language",
      { appId: "skills", args: { item: "python" } },
    ],
    ["skills", "app:skills", "App", { appId: "skills" }],
    ["utm", "education:utm", "Education · 2024–2029", { appId: "about" }],
    [
      "bronze cross",
      "certification:1",
      "Certification · Lifesaving Society",
      { appId: "about" },
    ],
    ["piano", "hobby:piano", "Hobby · 2014–present", { appId: "about" }],
  ] as const;

  it.each(rows)("%s", (query, key, detail, target) => {
    const first = searchContent(index, query)[0];
    expect(first.key).toBe(key);
    expect(first.detail).toBe(detail);
    expect(first.target).toEqual(target);
  });

  it("puts the competition before the hobby of the same name", () => {
    const keys = keysOf("competitive programming", Infinity);
    expect(keys.slice(0, 2)).toEqual([
      "entry:competitive-programming",
      "hobby:competitive-programming",
    ]);
  });

  it("leaves the args key out of an app target", () => {
    const target = searchContent(index, "skills")[0].target;
    expect("args" in target).toBe(false);
  });
});

describe("every record", () => {
  // Hello is the developer template: registered, but not indexed.
  const indexedApps = apps.filter(
    (a) => a.id !== "hello" && (a.dock !== null || a.showInAppGrid),
  );
  const expectedSize =
    staticContent.entries().length +
    staticContent.skills().length +
    indexedApps.length +
    staticContent.education().length +
    staticContent.certifications().length +
    staticContent.hobbies().length +
    1; // the Contact record

  // Each record with the title it is searched by.
  const titles: Array<[title: string, key: string]> = [
    ...staticContent
      .entries()
      .map((e): [string, string] => [e.title, `entry:${e.id}`]),
    ...staticContent
      .skills()
      .map((s): [string, string] => [s.name, `skill:${s.id}`]),
    ...indexedApps.map((a): [string, string] => [a.name, `app:${a.id}`]),
    ...staticContent
      .education()
      .map((s): [string, string] => [s.school, `education:${s.id}`]),
    ...staticContent
      .certifications()
      .map((c, i): [string, string] => [c.name, `certification:${i}`]),
    ...staticContent
      .hobbies()
      .map((h): [string, string] => [h.name, `hobby:${h.id}`]),
    ["Contact", "contact:contact"],
  ];

  it("is in the index once, with a unique key", () => {
    expect(index.size).toBe(expectedSize);
    expect(titles).toHaveLength(expectedSize);
    expect(new Set(index.records.map((r) => r.key)).size).toBe(index.size);
    expect(index.records.map((r) => r.key)).not.toContain("app:video-player");
    expect(index.records.map((r) => r.key)).not.toContain("app:hello");
  });

  it("is found by its own title", () => {
    const seen = new Set<string>();
    for (const [title, key] of titles) {
      const found = searchContent(index, title, { limit: Infinity });
      expect(
        found.map((r) => r.key),
        title,
      ).toContain(key);
      for (const r of found) seen.add(r.key);
    }
    expect(seen.size).toBe(index.size);
  });

  it("is found by its own id", () => {
    // A certification has no id of its own: its id is its list position.
    for (const r of index.records) {
      if (r.source === "certification") continue;
      expect(keysOf(r.id, Infinity), r.key).toContain(r.key);
    }
    expect(keysOf("trivia-knockouts", 1)).toEqual(["entry:trivia-knockouts"]);
  });

  it("opens a registered app, and its args survive the deep link", () => {
    let entries = 0;
    let skills = 0;
    for (const [title] of titles) {
      for (const r of searchContent(index, title, { limit: Infinity })) {
        expect(r.key).toBe(`${r.source}:${r.id}`);
        const def = getApp(r.target.appId);
        expect(def, `${r.key} opens ${r.target.appId}`).toBeDefined();
        const link = def?.deepLink;
        expect(link, `${r.target.appId} has a deep link`).toBeDefined();
        if (!link) continue;
        const args = r.target.args ?? {};
        expect(
          link.parse(new URLSearchParams(link.format(args))),
          r.key,
        ).toEqual(args);

        if (r.source === "entry") {
          entries++;
          // The entry is on the chip the target names, with its panel open.
          // `viewFor` would move an entry outside its chip to "all".
          const view = projectsView(args, staticContent);
          expect(view, r.key).toEqual({
            filter: (args as { filter?: string }).filter,
            selectedId: r.id,
          });
          expect(["project", "hackathon", "experience", "volunteer"]).toContain(
            view.filter,
          );
        } else if (r.source === "skill") {
          skills++;
          expect(skillsView(args, staticContent).selectedId, r.key).toBe(r.id);
        } else {
          expect("args" in r.target, r.key).toBe(false);
        }
      }
    }
    expect(entries).toBeGreaterThan(0);
    expect(skills).toBeGreaterThan(0);
  });

  it("gives every call new args objects", () => {
    const a = searchContent(index, "trivia")[0].target;
    const b = searchContent(index, "trivia")[0].target;
    expect(a).not.toBe(b);
    expect(a.args).toEqual(b.args);
    expect(a.args).not.toBe(b.args);
    (a.args as Record<string, unknown>).item = "x";
    expect(searchContent(index, "trivia")[0].target.args).toEqual({
      item: "trivia-knockouts",
      filter: "project",
    });
    expect(b.args).toEqual({ item: "trivia-knockouts", filter: "project" });
  });
});

describe("the Terminal app", () => {
  it("is found by name in the real registry", () => {
    // The precondition: the real registry has the Terminal (#182).
    expect(getApp("terminal")).toBeDefined();
    expect(keysOf("terminal")[0]).toBe("app:terminal");
  });

  // Fixture apps only: the real registry has its own Terminal (#182), and
  // two apps with one id would give two records with one key.
  const fixtureApps: SearchApp[] = [
    { id: "grid", name: "Gridonly", dock: null, showInAppGrid: true },
    { id: "secret", name: "Secret", dock: null, showInAppGrid: false },
    {
      id: "terminal",
      name: "Terminal",
      dock: { pinned: true, order: 4 },
      showInAppGrid: true,
    },
    {
      id: "docs",
      name: "Docs",
      dock: { pinned: false, order: 2 },
      showInAppGrid: false,
    },
    { id: "grid2", name: "Gridtwo", dock: null, showInAppGrid: true },
  ];
  const withApps = buildSearchIndex(staticContent, fixtureApps);

  it("comes before the entries that only contain the word", () => {
    const keys = keysOf("terminal", undefined, withApps);
    expect(keys[0]).toBe("app:terminal");
    expect(keys).toContain("entry:bash-shell");
    expect(keys.indexOf("entry:bash-shell")).toBeGreaterThan(0);
  });

  it("leaves out an app with no dock and no App Grid entry", () => {
    expect(keysOf("secret", Infinity, withApps)).not.toContain("app:secret");
    expect(withApps.records.map((r) => r.key)).not.toContain("app:secret");
  });

  it("finds an App Grid only app", () => {
    expect(keysOf("gridonly", undefined, withApps)[0]).toBe("app:grid");
  });

  it("lists dock apps by dock order, then the App Grid only apps", () => {
    expect(
      withApps.records.filter((r) => r.source === "app").map((r) => r.key),
    ).toEqual(["app:docs", "app:terminal", "app:grid", "app:grid2"]);
  });
});

describe("equal `order`", () => {
  it("keeps entries in their array order", () => {
    const idx = fixtureIndex([
      entry({ id: "later", title: "Later", order: 2 }),
      entry({ id: "zz", title: "Zz", order: 1 }),
      entry({ id: "aa", title: "Aa", order: 1 }),
    ]);
    expect(
      idx.records.filter((r) => r.source === "entry").map((r) => r.id),
    ).toEqual(["zz", "aa", "later"]);
  });

  it("keeps dock apps in their list order", () => {
    const docked = (id: string, order: number): SearchApp => ({
      id,
      name: id,
      dock: { pinned: true, order },
      showInAppGrid: true,
    });
    const idx = fixtureIndex(
      [],
      [],
      [docked("later", 2), docked("zz", 1), docked("aa", 1)],
    );
    expect(
      idx.records.filter((r) => r.source === "app").map((r) => r.id),
    ).toEqual(["zz", "aa", "later"]);
  });
});

describe("the Hello template app", () => {
  it("is in the registry but not in the index", () => {
    // The precondition: without it, the checks below would pass for nothing.
    expect(apps.map((a) => a.id)).toContain("hello");
    expect(index.records.map((r) => r.key)).not.toContain("app:hello");
    expect(keysOf("hello", Infinity)).not.toContain("app:hello");
  });

  it("is left out by its id", () => {
    // The name is not "Hello", so only the id can have left it out.
    const idx = fixtureIndex(
      [],
      [],
      [
        { id: "hello", name: "Greeter", dock: null, showInAppGrid: true },
        { id: "grid", name: "Gridonly", dock: null, showInAppGrid: true },
      ],
    );
    expect(
      idx.records.filter((r) => r.source === "app").map((r) => r.key),
    ).toEqual(["app:grid"]);
  });
});

describe("the Contact record", () => {
  it.each(["contact", "email"])("%j gives the Contact record first", (word) => {
    const found = searchContent(index, word);
    expect(found[0].key).toBe("contact:contact");
    expect(found[0].title).toBe("Contact");
    expect(found[0].detail).toBe("Email, GitHub and LinkedIn");
    expect(found[0].target).toEqual({ appId: "about" });
    expect("args" in found[0].target).toBe(false);
  });

  it('"linkedin" lists it first', () => {
    const [first] = searchContent(index, "linkedin");
    expect(first.key).toBe("contact:contact");
    expect(first.detail).toBe("Email, GitHub and LinkedIn");
  });

  it("knows no LinkedIn when the profile has none", () => {
    // PROFILE has no linkedin.
    const idx = fixtureIndex([]);
    expect(keysOf("linkedin", undefined, idx)).toEqual([]);
    expect(searchContent(idx, "contact")[0].detail).toBe("Email and GitHub");
  });

  it("is found by the profile's email and GitHub handle", () => {
    const profile = staticContent.profile();
    expect(keysOf(profile.email)[0]).toBe("contact:contact");
    // The handle is the last part of the URL, worked out here and not written.
    const handle = new URL(profile.github).pathname
      .split("/")
      .filter(Boolean)
      .at(-1);
    expect(handle).toBeTruthy();
    expect(keysOf(handle ?? "")[0]).toBe("contact:contact");
  });

  it('"github" gives the GitHub skill, then Contact', () => {
    expect(keysOf("github", Infinity).slice(0, 2)).toEqual([
      "skill:github",
      "contact:contact",
    ]);
  });

  it("never shows the email", () => {
    const email = staticContent.profile().email;
    const [found] = searchContent(index, "email");
    expect(found.key).toBe("contact:contact");
    for (const text of [found.title, found.detail]) {
      expect(text).not.toContain("@");
      expect(text).not.toContain(email);
    }
  });

  it("is the last record, in the about group after the hobbies", () => {
    const last = index.records.at(-1);
    expect(last?.key).toBe("contact:contact");
    // About takes no args: the record has no `args` key, not an undefined one.
    expect(last && "args" in last).toBe(false);
    expect(last?.group).toBe(
      index.records.find((r) => r.source === "education")?.group,
    );
    expect(last?.order).toBe(
      staticContent.education().length +
        staticContent.certifications().length +
        staticContent.hobbies().length,
    );
  });

  it("takes the handle from the last part of the GitHub URL", () => {
    const idx = buildSearchIndex(
      {
        ...fixture([entry({ id: "z2", title: "Zed Two" })]),
        profile: () => ({ ...PROFILE, github: "https://github.com/Zed/" }),
      },
      [],
    );
    // The Contact record equals "zed" (rank 1) and the entry only starts with it
    // (rank 2). With the whole URL as the name, "zed" would be a word start
    // (rank 3) and the entry would come first.
    expect(keysOf("zed", undefined, idx)).toEqual([
      "contact:contact",
      "entry:z2",
    ]);
  });

  it("takes the handle from a URL that does not parse, too", () => {
    const idx = buildSearchIndex(
      {
        ...fixture([entry({ id: "z2", title: "Zed Two" })]),
        profile: () => ({ ...PROFILE, github: "github.com/Zed/" }),
      },
      [],
    );
    expect(() => new URL("github.com/Zed/")).toThrow();
    expect(keysOf("zed", undefined, idx)).toEqual([
      "contact:contact",
      "entry:z2",
    ]);
  });
});

describe("fixtures: ranks and ties", () => {
  it("ranks the seven levels, with content order against every level", () => {
    const idx = fixtureIndex(
      [
        // The lowest `order` of all, so only its rank puts it last.
        entry({
          id: "r7",
          title: "Omega",
          order: 0,
          summary: "x",
          bullets: ["Cast a NET wide."],
        }),
        entry({
          id: "r6",
          title: "Zeta",
          summary: "Caught in a NET.",
          order: 1,
        }),
        entry({ id: "r5", title: "Planet", order: 2 }),
        entry({ id: "r4", title: "Gamma", tech: ["net"], order: 3 }),
        entry({ id: "r3", title: "Planet Net Day", order: 4 }),
        entry({ id: "r2", title: "Network Tools", order: 5 }),
      ],
      [skill("net", "Net")],
    );
    expect(keysOf("net", undefined, idx)).toEqual([
      "skill:net",
      "entry:r2",
      "entry:r3",
      "entry:r4",
      "entry:r5",
      "entry:r6",
      "entry:r7",
    ]);
  });

  it("breaks ties by skill, then featured, then order", () => {
    const idx = fixtureIndex(
      [
        entry({ id: "ea", title: "Rust", order: 1 }),
        entry({ id: "eb", title: "Alpha", tech: ["rust"], order: 3 }),
        entry({
          id: "ec",
          title: "Beta",
          tech: ["rust"],
          featured: true,
          order: 4,
        }),
        entry({ id: "ed", title: "Gamma", tech: ["rust"], order: 2 }),
      ],
      // A filler skill first, so the skill's position is after the entry's.
      [skill("fill", "Filler"), skill("rust", "Rust")],
    );
    expect(keysOf("rust", undefined, idx)).toEqual([
      "skill:rust",
      "entry:ea",
      "entry:ec",
      "entry:ed",
      "entry:eb",
    ]);
  });

  it("breaks ties between kinds: skill, entry, app, about", () => {
    // Every record is called "Zed". Their content positions run the other way
    // round (about 0, app 1, entry 3, skill 5), so only the kind order puts the
    // skill first.
    const fillers = (n: number) =>
      Array.from({ length: n }, (_, i) => `Filler ${i}`);
    const idx = fixtureIndex(
      [
        ...fillers(3).map((title, i) =>
          entry({ id: `f${i}`, title, order: i }),
        ),
        entry({ id: "en", title: "Zed", order: 3 }),
      ],
      [
        ...fillers(5).map((name, i) => skill(`s${i}`, name)),
        skill("sk", "Zed"),
      ],
      [
        { id: "fa", name: "Filler app", dock: null, showInAppGrid: true },
        { id: "ap", name: "Zed", dock: null, showInAppGrid: true },
      ],
      [
        {
          id: "ed",
          school: "Zed",
          program: "Program",
          location: "Somewhere",
          period: { start: "2020" },
          highlights: [],
        },
      ],
    );
    expect(keysOf("zed", undefined, idx)).toEqual([
      "skill:sk",
      "entry:en",
      "app:ap",
      "education:ed",
    ]);
  });

  it("lets a title that equals the whole phrase lift its rank", () => {
    const idx = fixtureIndex([
      entry({ id: "p1", title: "Bird Flappy", order: 1 }),
      entry({ id: "p2", title: "Flappy Bird", order: 2 }),
    ]);
    expect(keysOf("flappy bird", undefined, idx)).toEqual([
      "entry:p2",
      "entry:p1",
    ]);
  });

  it("folds accents on both sides", () => {
    const idx = fixtureIndex([entry({ id: "c1", title: "Café Résumé" })]);
    expect(keysOf("resume", undefined, idx)).toEqual(["entry:c1"]);
    expect(keysOf("CAFÉ", undefined, idx)).toEqual(["entry:c1"]);
    expect(keysOf("café", undefined, idx)).toEqual(["entry:c1"]);
  });

  it("matches the boot label as a name", () => {
    const idx = fixtureIndex([
      entry({
        id: "b1",
        title: "Long Official Title",
        bootLabel: "Short Label",
      }),
    ]);
    expect(keysOf("short label", undefined, idx)).toEqual(["entry:b1"]);
  });

  it("leaves out the detail range of an unknown start", () => {
    const idx = fixtureIndex([
      entry({ id: "u1", title: "Undated", period: { start: "unknown" } }),
    ]);
    expect(searchContent(idx, "undated")[0].detail).toBe("Project");
  });

  it("gives one year for a range inside one year", () => {
    const idx = fixtureIndex([
      entry({
        id: "y1",
        title: "Sameyear",
        period: { start: "2025-01", end: "2025-06" },
      }),
    ]);
    expect(searchContent(idx, "sameyear")[0].detail).toBe("Project · 2025");
  });
});

describe("matchRanges", () => {
  it("marks a word of the text", () => {
    expect(matchRanges("Trivia Game (knockouts)", "trivia")).toEqual([[0, 6]]);
  });

  it("marks every word of the query, in order", () => {
    expect(matchRanges("Trivia Game (knockouts)", "knock game")).toEqual([
      [7, 11],
      [13, 18],
    ]);
  });

  it("merges overlapping ranges", () => {
    expect(matchRanges("Bash Terminal", "term termi")).toEqual([[5, 10]]);
  });

  it("merges ranges that touch", () => {
    expect(matchRanges("abcd", "ab cd")).toEqual([[0, 4]]);
  });

  it("finds overlapping hits of one word", () => {
    expect(matchRanges("aaa", "aa")).toEqual([[0, 3]]);
  });

  it("folds case and accents in the text", () => {
    expect(matchRanges("Café Résumé", "resume")).toEqual([[5, 11]]);
    expect(matchRanges("CAFÉ", "café")).toEqual([[0, 4]]);
  });

  it("keeps a mark that follows the last matched letter inside", () => {
    expect(matchRanges("Café", "cafe")).toEqual([[0, 5]]);
  });

  it("gives nothing for no hit or an empty query", () => {
    expect(matchRanges("Pong", "zz")).toEqual([]);
    expect(matchRanges("Pong", "  ")).toEqual([]);
    expect(matchRanges("Pong", "")).toEqual([]);
  });
});

// D1: callers load the module with `import()`, so it stays out of the first
// chunk. The guard reads the source: a static value import of lib/search from
// any file is an error, and so is a value import inside lib/search itself.
describe("the first chunk", () => {
  const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const SEARCH = "src/lib/search";

  /** Block comments that start a line, then whole-line `//` comments. */
  function stripComments(text: string): string {
    return text
      .replace(/^\s*\/\*[\s\S]*?\*\//gm, "")
      .replace(/^\s*\/\/.*$/gm, "");
  }

  /** The module of an import or re-export that is not type-only, as `src/...`. */
  function valueImportsOf(text: string, file: string): string[] {
    const code = stripComments(text);
    const specs: string[] = [];
    const from =
      /^\s*(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s*["']([^"']+)["']/gm;
    const bare = /^\s*import\s*["']([^"']+)["']/gm;
    for (const re of [from, bare]) {
      for (const m of code.matchAll(re)) specs.push(m[1]);
    }
    return specs.map((spec) => {
      const abs = spec.startsWith("@/")
        ? path.join(SRC, spec.slice(2))
        : spec.startsWith(".")
          ? path.resolve(path.dirname(file), spec)
          : null;
      if (abs === null) return spec;
      const rel = path
        .relative(path.dirname(SRC), abs)
        .split(path.sep)
        .join("/");
      return rel.replace(/\.tsx?$/, "");
    });
  }

  const at = (relative: string) => path.join(SRC, relative);

  describe("the detector", () => {
    it.each([
      ['import { searchContent } from "@/lib/search";', "x.ts"],
      [
        'import {\n  searchContent,\n  buildSearchIndex,\n} from "@/lib/search";',
        "x.ts",
      ],
      ['import * as s from "../lib/search";', "os/x.ts"],
      ['export { searchContent } from "@/lib/search";', "x.ts"],
      ['import "@/lib/search";', "x.ts"],
      ['import { searchContent } from "./search";', "lib/y.ts"],
      ['import { searchContent } from "@/lib/search.ts";', "x.ts"],
    ])("flags %j", (text, file) => {
      expect(valueImportsOf(text, at(file))).toEqual([SEARCH]);
    });

    it.each([
      'import type { SearchResult } from "@/lib/search";',
      'export type { SearchResult } from "@/lib/search";',
      'const m = await import("@/lib/search");',
      'import { x } from "@/lib/searchHelpers";',
      '// import { x } from "@/lib/search";',
      '/*\nimport { x } from "@/lib/search";\n*/',
    ])("does not flag %j", (text) => {
      expect(valueImportsOf(text, at("x.ts"))).not.toContain(SEARCH);
    });
  });

  it("lib/search.ts imports values from labels and url only, and no import()", () => {
    const code = stripComments(readFileSync(at("lib/search.ts"), "utf8"));
    expect(code).not.toMatch(/\bimport\s*\(/);
    expect(valueImportsOf(code, at("lib/search.ts")).sort()).toEqual([
      "src/lib/labels",
      "src/lib/url",
    ]);
  });

  it.each(["lib/labels.ts", "lib/url.ts"])(
    "%s has no value import and no import()",
    (file) => {
      const code = stripComments(readFileSync(at(file), "utf8"));
      expect(valueImportsOf(code, at(file))).toEqual([]);
      expect(code).not.toMatch(/\bimport\s*\(/);
    },
  );

  // Everything under os/ and app/ can end up in the page's first chunk.
  it("nothing under os/ or app/ imports search, labels or url as a value", () => {
    const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .map((f) => f.split(path.sep).join("/"))
      .filter((f) => /^(os|app)\/.*\.tsx?$/.test(f) && !/\.test\./.test(f));
    expect(files.length).toBeGreaterThan(50);
    const banned = [SEARCH, "src/lib/labels", "src/lib/url"];
    const offenders = files.filter((f) =>
      valueImportsOf(readFileSync(at(f), "utf8"), at(f)).some((spec) =>
        banned.includes(spec),
      ),
    );
    expect(offenders).toEqual([]);
  });

  it("no source file imports lib/search except as a type or with import()", () => {
    const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .map((f) => f.split(path.sep).join("/"))
      .filter(
        (f) =>
          /\.tsx?$/.test(f) && !/\.test\./.test(f) && f !== "lib/search.ts",
      );
    expect(files.length).toBeGreaterThan(50);
    const offenders = files.filter((f) =>
      valueImportsOf(readFileSync(at(f), "utf8"), at(f)).includes(SEARCH),
    );
    expect(offenders).toEqual([]);
  });
});
