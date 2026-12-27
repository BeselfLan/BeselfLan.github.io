// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { content, type BootGroups, type Entry } from "@beself/content";
import { staticContent } from "@/content/static";
import { dockApps } from "@/os/apps/registry";
import {
  bootLogDuration,
  buildBootScript,
  END_HOLD_MS,
  HEADER_PAUSE_MS,
  HURRY_HOLD_MS,
  HURRY_LINE_MS,
  HURRY_MAX_MS,
  HURRY_RAMP,
  hurryTimes,
  JITTER,
  LINE_BASE_MS,
  LINE_MAX_MS,
  LINE_MIN_MS,
  LOG_MAX_MS,
  MS_PER_WORD,
  type BootGroup,
  type BootLine,
  type BootSource,
} from "./bootScript";
import { listed, listedSkills } from "../../../tests/unit/helpers/listed";

const OPTIONS = { random: () => 0.5, year: 2026 };

const today = (): BootLine[] => buildBootScript(staticContent, OPTIONS);

/** The one line that reports `id`. */
function lineFor(script: readonly BootLine[], id: string): BootLine {
  const line = script.find((l) => l.ids.includes(id));
  if (!line) throw new Error(`no boot line for ${id}`);
  return line;
}

/** A source over the real content with some of the boot groups replaced. */
function withGroups(over: (g: BootGroups) => Partial<BootGroups>): BootSource {
  return {
    ...staticContent,
    bootGroups: () => ({
      ...staticContent.bootGroups(),
      ...over(staticContent.bootGroups()),
    }),
  };
}

function entry(id: string): Entry {
  const found = content.entries.find((e) => e.id === id);
  if (!found) throw new Error(`no entry ${id}`);
  return found;
}

const hobbyIds = new Set(content.hobbies.map((h) => h.id));

// The projects group in log order (ADR-0028): projects and competitions that
// are not printed as hobbies, the featured ones by name.
const inProjects = (e: Entry) =>
  (e.kind === "project" || e.kind === "competition") && !hobbyIds.has(e.id);
const FEATURED = listed((e) => inProjects(e) && e.featured);
const HIDDEN = listed((e) => inProjects(e) && !e.featured);
const moreLine = (n: number) =>
  `...and ${n} more projects (open Projects to see them all)`;
const MORE_TODAY = moreLine(HIDDEN.length);
// The labels start two after the longest left part: a featured project's, or
// the service of a hackathon or an experience. The hidden projects have none,
// and the volunteers share a line without one (ADR-0028).
const LEFT_PARTS = [
  ...FEATURED.map((id) => `Mounted /projects/${id}`),
  ...listed((e) => e.kind === "hackathon" || e.kind === "experience").map(
    (id) => `Started ${id}.service`,
  ),
];
const COLUMN = Math.max(...LEFT_PARTS.map((left) => left.length)) + 2;
// An id longer than any real one, for the column tests.
const LONG_ID = "a-project-whose-name-is-much-longer-than-any-real-one";

describe("boot script lines", () => {
  it("prints every entry and skill id exactly once", () => {
    const script = today();
    const ids = script.flatMap((l) => l.ids);
    const expected = new Set([
      ...content.entries.map((e) => e.id),
      ...content.skills.map((s) => s.id),
      ...content.education.map((e) => e.id),
      ...content.hobbies.map((h) => h.id),
    ]);
    for (const id of expected) {
      expect(
        ids.filter((x) => x === id),
        id,
      ).toHaveLength(1);
    }
    // Nothing is printed twice and nothing unknown is printed.
    expect(ids).toHaveLength(expected.size);
    // And no line stands for nothing, but the headers and the flavour above and
    // the summary, which has a test of its own.
    expect(
      script.filter(
        (l) =>
          l.ids.length === 0 &&
          l.status !== "header" &&
          l.group !== "flavour" &&
          l.group !== "summary",
      ),
    ).toEqual([]);
  });

  it("prints each flavour line once, in order, without its status", () => {
    // The status becomes its own column.
    expect(
      today()
        .filter((l) => l.group === "flavour")
        .map((l) => l.text),
    ).toEqual(
      staticContent
        .bootFlavour()
        .map((raw) => raw.replace(/^\[ +(?:OK|INFO|WARN) +\] /, "")),
    );
  });

  it("puts each record's label on the line that holds its id", () => {
    const script = today();
    for (const e of content.entries) {
      // competitive-programming is an entry and a hobby: one hobby line. A
      // hidden project is on the "...and N more" line (ADR-0028).
      const expected = hobbyIds.has(e.id)
        ? `${e.id}.service`
        : HIDDEN.includes(e.id)
          ? MORE_TODAY
          : (e.bootLabel ?? e.title);
      const line = lineFor(script, e.id);
      if (HIDDEN.includes(e.id)) expect(line.text, e.id).toBe(expected);
      else expect(line.text, e.id).toContain(expected);
    }
    for (const s of content.skills) {
      const { text, ids } = lineFor(script, s.id);
      if (s.category === "language") {
        expect(text).toBe(`Loaded ${s.name}`);
      } else {
        // A bare includes would match the skill named "C" anywhere.
        const names = text.slice(text.indexOf(": ") + 2).split(", ");
        expect(names, s.id).toContain(s.name);
        expect(names).toHaveLength(ids.length);
      }
    }
    for (const e of content.education) {
      expect(lineFor(script, e.id).text).toContain(e.school);
    }
    for (const h of content.hobbies) {
      expect(lineFor(script, h.id).text).toContain(`${h.id}.service`);
    }
  });

  it("shares one line between the three volunteer entries", () => {
    const script = today();
    const volunteers = content.entries.filter((e) => e.kind === "volunteer");
    expect(volunteers).toHaveLength(3);
    const lines = new Set(volunteers.map((e) => lineFor(script, e.id)));
    expect(lines.size).toBe(1);
    const [line] = [...lines];
    expect(line.text).toBe(
      "Started volunteer: Kortright Centre, TSS Concerts, Music Council",
    );
    expect(line.ids).toEqual([
      "kortright-volunteer",
      "thornhill-concerts",
      "music-council",
    ]);
  });

  it("follows Appendix B order", () => {
    const script = today();
    const groups = script
      .map((l) => l.group)
      .filter((g, i, all) => all.indexOf(g) === i);
    expect(groups).toEqual<BootGroup[]>([
      "flavour",
      "projects",
      "hackathons",
      "experience",
      "education",
      "languages",
      "skills",
      "hobbies",
      "summary",
    ]);

    const [first] = script;
    expect(first.text).toBe(staticContent.bootFlavour()[0]);
    expect(first.status).toBe("text");
    const last = script[script.length - 1];
    expect(last).toMatchObject({
      status: "ok",
      text: "Reached target BeselfOS Desktop",
    });

    // Experience: the club, then the volunteers on one line.
    const experience = script.filter(
      (l) => l.group === "experience" && l.status === "ok",
    );
    expect(experience.map((l) => l.ids)).toEqual([
      ...listed((e) => e.kind === "experience").map((id) => [id]),
      listed((e) => e.kind === "volunteer"),
    ]);
  });

  it("builds the groups from bootGroups, not from the entry list", () => {
    const g = staticContent.bootGroups();
    const source = withGroups(() => ({ projects: g.projects.slice(0, 2) }));
    const ids = buildBootScript(source, OPTIONS)
      .filter((l) => l.group === "projects" && l.status === "ok")
      .map((l) => l.ids[0]);
    expect(ids).toEqual(g.projects.slice(0, 2).map((e) => e.id));
  });

  it("does not change the lists the provider returns", () => {
    const frozen = <T>(list: T[]): T[] => Object.freeze([...list]) as T[];
    const g = staticContent.bootGroups();
    const source = withGroups(() => ({
      projects: frozen(g.projects),
      hackathons: frozen(g.hackathons),
      experience: frozen(g.experience),
      education: frozen(g.education),
      languages: frozen(g.languages),
      skills: frozen(g.skills),
      hobbies: frozen(g.hobbies),
    }));
    // A sort or splice on a frozen list throws in strict mode.
    expect(buildBootScript(source, OPTIONS)).toEqual(today());
  });

  it("prints one header per non-empty group", () => {
    const headers = today().filter((l) => l.status === "header");
    expect(headers.map((l) => l.text)).toEqual([
      "Loading my projects...",
      "Loading hackathons...",
      "Loading experience...",
      "Loading education...",
      "Loading languages...",
      "Loading skills...",
      "Loading hobbies...",
    ]);

    const noHackathons = buildBootScript(
      withGroups(() => ({ hackathons: [] })),
      OPTIONS,
    );
    const texts = noHackathons.map((l) => l.text);
    expect(noHackathons.filter((l) => l.status === "header")).toHaveLength(6);
    expect(texts).not.toContain("Loading hackathons...");
    expect(noHackathons.some((l) => l.group === "hackathons")).toBe(false);
  });

  it("skips a skill category that has no skills", () => {
    const g = staticContent.bootGroups();
    const script = buildBootScript(
      withGroups(() => ({
        skills: g.skills.filter((s) => s.category !== "practice"),
      })),
      OPTIONS,
    );
    const texts = script.map((l) => l.text);
    expect(texts.some((t) => t.startsWith("Loaded tools: "))).toBe(true);
    expect(texts.some((t) => t.startsWith("Loaded practices"))).toBe(false);
  });

  it("writes the skill categories as one line each", () => {
    const lines = today().filter(
      (l) => l.group === "skills" && l.status === "ok",
    );
    expect(lines.map((l) => l.text.split(":")[0])).toEqual([
      "Loaded frameworks",
      "Loaded libraries",
      "Loaded tools",
      "Loaded practices",
    ]);
    const frameworks = listedSkills((s) => s.category === "framework");
    expect(lines[0].text).toBe(
      `Loaded frameworks: ${frameworks.map((s) => s.name).join(", ")}`,
    );
  });

  it("writes years and verbs from the data", () => {
    const script = buildBootScript(staticContent, { ...OPTIONS, year: 2026 });
    const utm = lineFor(script, "utm").text;
    expect(utm.startsWith("Enrolled University of Toronto Mississauga")).toBe(
      true,
    );
    expect(utm.endsWith("(2024-2029)")).toBe(true);

    const ss = lineFor(script, "thornhill-ss").text;
    expect(ss).toContain("Graduated");
    expect(ss.endsWith("(2020-2024)")).toBe(true);

    // Its end is "present": the start year alone, never "2026-present".
    expect(lineFor(script, "bash-shell").text.endsWith("(2026)")).toBe(true);
    expect(
      lineFor(script, "thornhill-cs-club").text.endsWith("(2021-2024)"),
    ).toBe(true);
    expect(lineFor(script, "piano").text).toBe(
      "Started piano.service (since 2014)",
    );

    const later = buildBootScript(staticContent, { ...OPTIONS, year: 2030 });
    expect(lineFor(later, "utm").text.startsWith("Graduated ")).toBe(true);
  });

  it("drops the years when the start is unknown and keeps one year for one-year spans", () => {
    const base = entry("bash-shell");
    const source = withGroups(() => ({
      projects: [
        { ...base, id: "a", period: { start: "unknown" } },
        { ...base, id: "b", period: { start: "2024-03", end: "2024-12" } },
        { ...base, id: "c", period: { start: "2023-09", end: "2025-04" } },
      ],
    }));
    const script = buildBootScript(source, OPTIONS);
    const label = base.bootLabel ?? base.title;
    expect(lineFor(script, "a").text.endsWith(`  ${label}`)).toBe(true);
    expect(lineFor(script, "b").text.endsWith(`${label} (2024)`)).toBe(true);
    expect(lineFor(script, "c").text.endsWith(`${label} (2023-2025)`)).toBe(
      true,
    );
  });

  it("keeps the meaning of the flavour lines", () => {
    const script = today();
    const mounted = script.find((l) => l.text === "Mounted /home/beself");
    expect(mounted).toMatchObject({ status: "ok", group: "flavour", ids: [] });

    const kernel =
      "[    0.000000] Booting BeselfOS 2.0.0 on x86_64 (beself.dev)";
    expect(script.find((l) => l.text === kernel)).toMatchObject({
      status: "text",
      group: "flavour",
    });

    const source: BootSource = {
      ...staticContent,
      bootFlavour: () => ["[ INFO ] a", "[ WARN ] b", "[ OK ] c", "plain"],
    };
    const flavour = buildBootScript(source, OPTIONS).filter(
      (l) => l.group === "flavour",
    );
    expect(flavour.map((l) => [l.status, l.text])).toEqual([
      ["info", "a"],
      ["warn", "b"],
      ["text", "[ OK ] c"],
      ["text", "plain"],
    ]);
  });

  it("writes the summary from the profile and the certifications", () => {
    const summary = today().filter((l) => l.group === "summary");
    expect(summary.map((l) => [l.status, l.text])).toEqual([
      [
        "info",
        "Certifications: Emergency First Aid with CPR-B, Bronze Cross, Bronze Medallion, Bronze Star",
      ],
      [
        "info",
        "Contact: beselflan@gmail.com  github.com/BeselfLan  linkedin.com/in/beselflan",
      ],
      ["info", "Hint: open Skills for the languages and tools I use"],
      ["info", "Hint: open Projects > Experience for the roles I've held"],
      ["info", "Hint: open About for my education and how to reach me"],
      ["ok", "Reached target BeselfOS Desktop"],
    ]);

    // The hints are not tied to the certifications: they print without them.
    const none = buildBootScript(
      { ...staticContent, certifications: () => [] },
      OPTIONS,
    );
    expect(none.some((l) => l.text.startsWith("Certifications"))).toBe(false);
    expect(none.slice(-5).map((l) => l.text)).toEqual([
      expect.stringMatching(/^Contact: /),
      "Hint: open Skills for the languages and tools I use",
      "Hint: open Projects > Experience for the roles I've held",
      "Hint: open About for my education and how to reach me",
      "Reached target BeselfOS Desktop",
    ]);
  });

  it.each([
    ["https://www.linkedin.com/in/ada-park/", "  linkedin.com/in/ada-park"],
    [undefined, ""],
  ])("names LinkedIn on the contact line when it is %s", (linkedin, tail) => {
    const profile = {
      ...staticContent.profile(),
      email: "ada@example.com",
      github: "https://github.com/ada",
      linkedin,
    };
    const script = buildBootScript(
      { ...staticContent, profile: () => profile },
      OPTIONS,
    );
    const contact = script.filter((l) => l.text.startsWith("Contact:"));
    expect(contact.map((l) => l.text)).toEqual([
      `Contact: ada@example.com  github.com/ada${tail}`,
    ]);
  });

  it("the hints and the projects line name apps that are in the dock", () => {
    const hints = today().filter((l) => l.text.startsWith("Hint: open "));
    const named = hints.map((l) => l.text.match(/^Hint: open (\S+) /)?.[1]);
    expect(named).toEqual(["Skills", "Projects", "About"]);

    // The line for the hidden projects points at an app too (ADR-0028).
    const more = today().find((l) => l.text.startsWith("...and "));
    const moreApp = more?.text.match(/\(open (\S+) to see them all\)$/)?.[1];
    expect(moreApp).toBe("Projects");

    // Renaming an app breaks this test, not the visitor's pointer.
    const names = dockApps.map((a) => a.name);
    for (const app of [...named, moreApp]) expect(names, app).toContain(app);
  });

  it("prints no long numbers", () => {
    // D18: a phone number must never reach the log.
    for (const line of today()) expect(line.text).not.toMatch(/\d{7,}/);
  });

  it("lines the labels up in one column", () => {
    const script = today();
    const labelled = script.filter(
      (l) =>
        l.status === "ok" &&
        ((l.group === "projects" && l.text.startsWith("Mounted ")) ||
          l.group === "hackathons" ||
          l.ids[0] === "thornhill-cs-club"),
    );
    const hackathons = listed((e) => e.kind === "hackathon");
    expect(labelled).toHaveLength(FEATURED.length + hackathons.length + 1);
    const column = (l: BootLine): number => {
      const e = entry(l.ids[0]);
      return l.text.lastIndexOf(e.bootLabel ?? e.title);
    };
    for (const l of labelled) expect(column(l), l.text).toBe(COLUMN);
    for (const l of labelled) {
      expect(l.text.slice(COLUMN - 2, COLUMN), l.text).toBe("  ");
    }
  });

  it("widens the label column for a longer name", () => {
    const base = entry("pong");
    const long = LONG_ID;
    const source = withGroups((g) => ({
      // pong is not featured, so the long entry must be, or it is hidden.
      projects: [{ ...base, id: long, featured: true }, ...g.projects],
    }));
    const labelled = buildBootScript(source, OPTIONS).filter(
      (l) => l.group === "projects" && l.text.startsWith("Mounted "),
    );
    const columns = labelled.map((l) => {
      const e = entry(l.ids[0] === long ? "pong" : l.ids[0]);
      return l.text.lastIndexOf(e.bootLabel ?? e.title);
    });
    expect(new Set(columns).size).toBe(1);
    expect(columns[0]).toBe(`Mounted /projects/${long}`.length + 2);
  });
});

describe("the projects group (ADR-0028)", () => {
  /** Today's featured entries, in the order the provider lists them. */
  const featured = (): Entry[] =>
    staticContent.bootGroups().projects.filter((e) => e.featured);

  const projectLines = (script: readonly BootLine[]): BootLine[] =>
    script.filter((l) => l.group === "projects");

  it("lists the featured projects, then one line for the others", () => {
    const script = today();
    const lines = projectLines(script);
    expect(lines.map((l) => [l.status, l.ids])).toEqual([
      ["header", []],
      ...FEATURED.map((id) => ["ok", [id]]),
      ["ok", HIDDEN],
    ]);
    FEATURED.forEach((id, i) => {
      expect(lines[i + 1].text.startsWith(`Mounted /projects/${id} `), id).toBe(
        true,
      );
    });

    // One line for the rest, worded as the owner asked, 10 words, no pause.
    const last = lines[lines.length - 1];
    expect(last.text).toBe(MORE_TODAY);
    expect(last.delayMs).toBe(LINE_BASE_MS + 10 * MS_PER_WORD);
    expect(last.delayMs).toBe(280);

    // A hidden project is not mounted anywhere.
    for (const id of HIDDEN) {
      for (const l of script) expect(l.text).not.toContain(`/projects/${id}`);
    }
  });

  it("writes N from the list, in the singular for one", () => {
    expect(featured().map((e) => e.id)).toEqual(FEATURED);

    // N = 1.
    const one = buildBootScript(
      withGroups(() => ({ projects: [...featured(), entry("pong")] })),
      OPTIONS,
    );
    const oneLast = projectLines(one).at(-1);
    expect(oneLast?.text).toBe(
      "...and 1 more project (open Projects to see them all)",
    );
    expect(oneLast?.ids).toEqual(["pong"]);

    // N = 2, with a hidden entry first and one last: the split is by the
    // flag, not by position, and the ids keep the list's order.
    const two = buildBootScript(
      withGroups(() => ({
        projects: [entry("pong"), ...featured(), entry("honeypot")],
      })),
      OPTIONS,
    );
    const twoLines = projectLines(two);
    const mounted = twoLines
      .filter((l) => l.text.startsWith("Mounted "))
      .map((l) => l.ids[0]);
    expect(mounted).toEqual(FEATURED);
    const twoLast = twoLines.at(-1);
    expect(twoLast?.text).toBe(
      "...and 2 more projects (open Projects to see them all)",
    );
    expect(twoLast?.ids).toEqual(["pong", "honeypot"]);
  });

  it("leaves the line out when every project is featured", () => {
    const script = buildBootScript(
      withGroups(() => ({ projects: featured() })),
      OPTIONS,
    );
    expect(script.some((l) => l.text.startsWith("...and"))).toBe(false);
    expect(projectLines(script).at(-1)?.ids).toEqual([FEATURED.at(-1)]);
    // Only the one line is gone.
    expect(script).toHaveLength(today().length - 1);
  });

  it("does not let a hidden project widen the label column", () => {
    const source = withGroups((g) => ({
      projects: [...g.projects, { ...entry("pong"), id: LONG_ID }],
    }));
    const projects = projectLines(buildBootScript(source, OPTIONS));
    const mounted = projects.filter((l) => l.text.startsWith("Mounted "));
    expect(mounted).toHaveLength(FEATURED.length);
    for (const l of mounted) {
      const e = entry(l.ids[0]);
      expect(l.text.lastIndexOf(e.bootLabel ?? e.title), l.text).toBe(COLUMN);
    }
    const last = projects.at(-1);
    expect(last?.text).toBe(moreLine(HIDDEN.length + 1));
    expect(last?.ids).toEqual([...HIDDEN, LONG_ID]);
  });
});

describe("boot script year", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads the year at call time", () => {
    // The module loaded under the real clock, so a year computed at load
    // would still say "Enrolled" here.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2040-06-01"));
    expect(lineFor(buildBootScript(staticContent), "utm").text).toMatch(
      /^Graduated /,
    );
    expect(
      lineFor(buildBootScript(staticContent, { year: 2026 }), "utm").text,
    ).toMatch(/^Enrolled /);
  });
});

/** A small seeded generator (mulberry32), so a run can be repeated. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 0, 1, 0, 1, ... so the jitter differs from one line to the next. */
function alternating(): () => number {
  let n = 0;
  return () => n++ % 2;
}

function withManyProjects(count: number): BootSource {
  const base = entry("bash-shell");
  return withGroups((g) => ({
    projects: [
      ...g.projects,
      ...Array.from({ length: count }, (_, i) => ({ ...base, id: `p-${i}` })),
    ],
  }));
}

/** `count` words, each a different token. */
const wordsOf = (count: number): string =>
  Array.from({ length: count }, (_, i) => `w${i}`).join(" ");

/** The log of today's content, with the flavour lines replaced. */
function withFlavour(lines: string[]): BootSource {
  return { ...staticContent, bootFlavour: () => lines };
}

describe("boot script timing", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses the ADR-0027 constants", () => {
    // A change here is a change to the ADR, so it is pinned on purpose.
    expect({
      LINE_BASE_MS,
      MS_PER_WORD,
      LINE_MIN_MS,
      LINE_MAX_MS,
      HEADER_PAUSE_MS,
      JITTER,
      LOG_MAX_MS,
      END_HOLD_MS,
    }).toEqual({
      LINE_BASE_MS: 60,
      MS_PER_WORD: 22,
      LINE_MIN_MS: 120,
      LINE_MAX_MS: 400,
      HEADER_PAUSE_MS: 200,
      JITTER: 0.15,
      LOG_MAX_MS: 15000,
      END_HOLD_MS: 1500,
    });
  });

  it("uses the ADR-0029 constants", () => {
    expect({
      HURRY_MAX_MS,
      HURRY_LINE_MS,
      HURRY_RAMP,
      HURRY_HOLD_MS,
    }).toEqual({
      HURRY_MAX_MS: 1200,
      HURRY_LINE_MS: 40,
      HURRY_RAMP: 4,
      HURRY_HOLD_MS: 250,
    });
  });

  it.each([1, 5, 29, 30, 31, 56, 300])(
    "hurries %i lines through, faster and faster",
    (count) => {
      const times = hurryTimes(count);
      expect(times).toHaveLength(count);
      // The first line waits too: nothing prints in the frame of the press.
      const gaps = times.map((t, i) => t - (i === 0 ? 0 : times[i - 1]));
      for (const gap of gaps) expect(gap).toBeGreaterThan(0);
      for (let i = 1; i < gaps.length; i++) {
        expect(gaps[i], `gap ${i}`).toBeLessThanOrEqual(gaps[i - 1] + 1e-9);
      }
      expect(times.at(-1)).toBeCloseTo(Math.min(1200, 40 * count), 9);
    },
  );

  it("starts 4 times as slow as it ends, and has no times for no lines", () => {
    const times = hurryTimes(56);
    expect(times[0] / (times[55] - times[54])).toBeCloseTo(4, 9);
    expect(hurryTimes(0)).toEqual([]);
  });

  it("lasts 11 to 14 s for today's content, then holds 1.5 s", () => {
    const generators = {
      "all zero": () => 0,
      "nearly one": () => 0.999999,
      seeded: mulberry32(1),
      alternating: alternating(),
    };
    const sums: number[] = [];
    for (const [name, random] of Object.entries(generators)) {
      const script = buildBootScript(staticContent, { random, year: 2026 });
      const sum = script.reduce((total, l) => total + l.delayMs, 0);
      expect(sum, name).toBeGreaterThanOrEqual(11_000);
      expect(sum, name).toBeLessThanOrEqual(14_000);
      // The cap does not bite today, and the hold is on top of the lines.
      expect(sum, name).toBeLessThan(LOG_MAX_MS);
      expect(bootLogDuration(script), name).toBe(sum + END_HOLD_MS);
      sums.push(sum);
    }
    // The draws move time between lines and never change the total.
    expect(Math.max(...sums) - Math.min(...sums)).toBeLessThanOrEqual(1);
  });

  it("adds the hold once, after the last line", () => {
    const line = (delayMs: number): BootLine => ({
      text: "x",
      status: "ok",
      group: "flavour",
      delayMs,
      ids: [],
    });
    expect(bootLogDuration([line(7)])).toBe(7 + END_HOLD_MS);
    expect(bootLogDuration([line(7), line(5), line(0)])).toBe(12 + END_HOLD_MS);
  });

  it("weights a line by its words, between the clamps", () => {
    // Random 0.5 is no jitter, so each delay is its base time, to the ms.
    const script = buildBootScript(
      withFlavour([
        wordsOf(1), // 60 + 22 = 82, raised to the floor
        wordsOf(3), // 60 + 66
        wordsOf(10), // 60 + 220
        wordsOf(15), // 60 + 330, just under the ceiling
        wordsOf(30), // 60 + 660 = 720, held at the ceiling
        `[  OK  ] ${wordsOf(3)}`, // the status column is not text
      ]),
      OPTIONS,
    );
    expect(script.slice(0, 6).map((l) => l.delayMs)).toEqual([
      LINE_MIN_MS,
      126,
      280,
      390,
      LINE_MAX_MS,
      126,
    ]);
    expect(script[5]).toMatchObject({ status: "ok", text: wordsOf(3) });
  });

  it("does not count the label padding", () => {
    // "Mounted /projects/bash-shell  <label> (2026)", then the padding that
    // lines the labels up: eight tokens, not the many spaces between them.
    const line = lineFor(today(), "bash-shell");
    expect(line.text).toMatch(/ {3,}/);
    expect(line.text.split(/\s+/)).toHaveLength(8);
    expect(line.delayMs).toBe(LINE_BASE_MS + 8 * MS_PER_WORD);
    expect(line.delayMs).toBe(236);
  });

  it("gives a header line its pause after the clamp", () => {
    const script = today();
    const headers = script.filter((l) => l.status === "header");
    expect(headers).toHaveLength(7);
    for (const l of headers) {
      // Two words are 104 ms, raised to the floor of 120; the pause follows.
      // A pause inside the clamp would give 304 ms for the three-word one.
      const base = l.text.split(/\s+/).length === 3 ? 126 : LINE_MIN_MS;
      expect(l.delayMs, l.text).toBe(base + HEADER_PAUSE_MS);
    }
    expect(headers.map((l) => l.delayMs)).toEqual([
      326, 320, 320, 320, 320, 320, 320,
    ]);
  });

  it("moves time between lines by at most 15 percent and keeps the total", () => {
    const jittered = buildBootScript(staticContent, {
      random: alternating(),
      year: 2026,
    });
    const flat = today();
    expect(
      Math.abs(bootLogDuration(jittered) - bootLogDuration(flat)),
    ).toBeLessThanOrEqual(1);

    // Header lines are left out: their pause is not jittered.
    const moved = flat
      .map((l, i) => ({ l, shift: Math.abs(jittered[i].delayMs - l.delayMs) }))
      .filter(({ l }) => l.status !== "header");
    for (const { l, shift } of moved) {
      // 15 percent, a little more for the rescale and the rounding.
      expect(shift, l.text).toBeLessThanOrEqual(0.2 * l.delayMs + 1);
    }
    // And the jitter is not nothing.
    expect(moved.some(({ l, shift }) => shift >= 0.1 * l.delayMs)).toBe(true);
  });

  it("calls random once per line, in order", () => {
    const calls: number[] = [];
    const script = buildBootScript(staticContent, {
      random: () => {
        calls.push(calls.length);
        return 0.5;
      },
      year: 2026,
    });
    // A real log, not a stub of one.
    expect(script.length).toBeGreaterThan(listed().length);
    expect(calls).toHaveLength(script.length);

    // The first line's jitter is the first value, so the order is the line order.
    const first = buildBootScript(staticContent, {
      random: (() => {
        let n = 0;
        return () => (n++ === 0 ? 1 : 0.5);
      })(),
      year: 2026,
    });
    expect(first[0].delayMs).toBeGreaterThan(
      buildBootScript(staticContent, OPTIONS)[0].delayMs,
    );
  });

  it("holds the cap for any amount of content", () => {
    const script = buildBootScript(withManyProjects(300), {
      random: mulberry32(7),
      year: 2026,
    });
    expect(script.filter((l) => l.ids[0]?.startsWith("p-"))).toHaveLength(300);
    // Uncapped, the 300 lines of 236 ms and today's log would take over 80 s.
    const sum = script.reduce((total, l) => total + l.delayMs, 0);
    expect(sum).toBe(LOG_MAX_MS);
    // The hold is not part of the cap.
    expect(bootLogDuration(script)).toBe(LOG_MAX_MS + END_HOLD_MS);
    for (const l of script) expect(l.delayMs).toBeGreaterThanOrEqual(0);
  });

  it("makes the delays whole and adds them up", () => {
    const sources = [staticContent, withManyProjects(300)];
    for (const source of sources) {
      for (const random of [() => 0, alternating(), mulberry32(3)]) {
        const script = buildBootScript(source, { random, year: 2026 });
        for (const l of script) {
          expect(Number.isInteger(l.delayMs), l.text).toBe(true);
          expect(l.delayMs, l.text).toBeGreaterThanOrEqual(0);
        }
        const sum = script.reduce((total, l) => total + l.delayMs, 0);
        expect(bootLogDuration(script)).toBe(sum + END_HOLD_MS);
        expect(sum).toBeLessThanOrEqual(LOG_MAX_MS);
      }
    }
  });

  it("is zero for a log with no lines", () => {
    // No lines, no stage: not the hold alone.
    expect(bootLogDuration([])).toBe(0);
  });
});

describe("boot script randomness and clock", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("calls neither Math.random nor the clock outside the call", async () => {
    vi.resetModules();
    const random = vi.spyOn(Math, "random");
    const now = vi.spyOn(Date, "now");
    const date = vi.spyOn(globalThis, "Date");

    const fresh = await import("./bootScript");
    expect(random).not.toHaveBeenCalled();
    expect(now).not.toHaveBeenCalled();
    expect(date).not.toHaveBeenCalled();

    // With both options given, the call needs neither default.
    fresh.buildBootScript(staticContent, { random: () => 0.5, year: 2026 });
    expect(random).not.toHaveBeenCalled();
    expect(now).not.toHaveBeenCalled();
    expect(date).not.toHaveBeenCalled();
  });

  it("uses Math.random for the jitter when none is given", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
    const script = buildBootScript(staticContent, { year: 2026 });
    expect(script.length).toBeGreaterThan(listed().length);
    expect(random).toHaveBeenCalledTimes(script.length);
  });
});
