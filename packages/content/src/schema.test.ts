import { describe, expect, it } from "vitest";
import {
  EntrySchema,
  IdSchema,
  MediaManifestEntrySchema,
  ProfileSchema,
  SkillSchema,
} from "./schema";

const entry = {
  id: "tetris-asm",
  kind: "project",
  title: "Tetris",
  period: { start: "2024-01" },
  tech: ["c"],
  summary: "A game",
  bullets: ["one"],
  links: {},
  icon: "tetris.svg",
  featured: true,
  order: 1,
};
const skill = {
  id: "c",
  name: "C",
  category: "language",
  icon: "c.svg",
  color: "#aabbcc",
  description: "d",
  howIUsedIt: "h",
};
const profile = {
  name: "n",
  tagline: "t",
  location: "l",
  email: "a@example.com",
  github: "https://github.com/x",
  site: "https://example.com",
  summary: [],
  spokenLanguages: [],
};
const ok = (
  s: { safeParse: (v: unknown) => { success: boolean } },
  v: unknown,
) => s.safeParse(v).success;
const withEntry = (o: object) => ({ ...entry, ...o });

describe("EntrySchema", () => {
  it("parses a valid featured entry", () => {
    expect(ok(EntrySchema, entry)).toBe(true);
  });

  it.each([
    { start: "2024" },
    { start: "2024-01" },
    { start: "2024", end: "2025-06" },
    { start: "2024", end: "present" },
  ])("accepts period %j", (period) => {
    expect(ok(EntrySchema, withEntry({ period }))).toBe(true);
  });

  it.each([
    ["missing title", { title: undefined }],
    ["unknown kind", { kind: "game" }],
    ["month 13", { period: { start: "2025-13" } }],
    ["short github url", { links: { github: "owner/repo" } }],
    ["unknown key", { bootLable: "x" }],
  ])("rejects %s", (_n, patch) => {
    expect(ok(EntrySchema, withEntry(patch))).toBe(false);
  });

  it.each([["unknown start", { period: { start: "unknown" } }]])(
    "%s passes unfeatured and fails featured",
    (_n, patch) => {
      expect(ok(EntrySchema, withEntry({ ...patch, featured: false }))).toBe(
        true,
      );
      expect(ok(EntrySchema, withEntry({ ...patch, featured: true }))).toBe(
        false,
      );
    },
  );

  it("a featured entry may have no bullets (ADR-0026)", () => {
    expect(ok(EntrySchema, withEntry({ bullets: [], featured: true }))).toBe(
      true,
    );
    expect(ok(EntrySchema, withEntry({ bullets: [], featured: false }))).toBe(
      true,
    );
  });
});

describe("EntrySchema embed (#197)", () => {
  const links = { site: "https://example.test/" };

  it.each([
    ["empty", {}],
    ["a note", { note: "n" }],
    ["both tokens", { sandbox: ["allow-downloads", "allow-modals"] }],
  ])("accepts %s with a site", (_n, embed) => {
    expect(ok(EntrySchema, withEntry({ links, embed }))).toBe(true);
  });

  it.each([true, false])("needs links.site (featured: %s)", (featured) => {
    expect(ok(EntrySchema, withEntry({ embed: {}, featured }))).toBe(false);
    expect(ok(EntrySchema, withEntry({ embed: {}, links, featured }))).toBe(
      true,
    );
  });

  it.each([
    ["a top navigation token", { sandbox: ["allow-top-navigation"] }],
    ["an empty note", { note: "" }],
    ["an unknown key", { allow: "camera" }],
  ])("rejects %s", (_n, embed) => {
    expect(ok(EntrySchema, withEntry({ links, embed }))).toBe(false);
  });
});

describe("EntrySchema launch (#198)", () => {
  const launch = { app: "gpt2-speed", label: "Run the speed test" };

  it("accepts an app id with a label", () => {
    expect(ok(EntrySchema, withEntry({ launch }))).toBe(true);
  });

  it.each([
    ["a missing label", { app: "gpt2-speed" }],
    ["an empty label", { ...launch, label: "" }],
    ["an id that is not kebab-case", { ...launch, app: "GPT2_Speed" }],
    ["an unknown key", { ...launch, args: {} }],
  ])("rejects %s", (_n, launch) => {
    expect(ok(EntrySchema, withEntry({ launch }))).toBe(false);
  });
});

describe("IdSchema", () => {
  it.each(["3d-engine", "c", "utmist-ai2"])("accepts %s", (id) => {
    expect(ok(IdSchema, id)).toBe(true);
  });
  it("rejects Tetris_ASM", () => {
    expect(ok(IdSchema, "Tetris_ASM")).toBe(false);
  });
});

describe("SkillSchema", () => {
  it("parses a valid skill", () => {
    expect(ok(SkillSchema, skill)).toBe(true);
  });
  it("parses a skill without howIUsedIt (ADR-0026)", () => {
    const bare: Record<string, unknown> = { ...skill };
    delete bare.howIUsedIt;
    expect(ok(SkillSchema, bare)).toBe(true);
  });
  it.each([
    ["level 6", { level: 6 }],
    ["bad color", { color: "red" }],
    ["usedIn key", { usedIn: [] }],
    ["empty howIUsedIt", { howIUsedIt: "" }],
  ])("rejects %s", (_n, patch) => {
    expect(ok(SkillSchema, { ...skill, ...patch })).toBe(false);
  });
});

describe("ProfileSchema", () => {
  it("parses a valid profile", () => {
    expect(ok(ProfileSchema, profile)).toBe(true);
  });
  it("takes an optional linkedin URL", () => {
    const linkedin = "https://www.linkedin.com/in/x/";
    expect(ok(ProfileSchema, { ...profile, linkedin })).toBe(true);
    expect(ok(ProfileSchema, profile)).toBe(true);
    expect(
      ok(ProfileSchema, { ...profile, linkedin: "linkedin.com/in/x" }),
    ).toBe(false);
  });
  it("rejects an unknown key", () => {
    expect(ok(ProfileSchema, { ...profile, phone: "private" })).toBe(false);
  });
});

describe("MediaManifestEntrySchema", () => {
  const media = {
    id: "demo",
    sources: [{ src: "media/demo.webm", type: "video/webm" }],
    poster: "media/demo.jpg",
    width: 640,
    height: 360,
    durationMs: 1234.5,
  };
  it("accepts relative src", () => {
    expect(ok(MediaManifestEntrySchema, media)).toBe(true);
  });
  it("rejects empty sources", () => {
    expect(ok(MediaManifestEntrySchema, { ...media, sources: [] })).toBe(false);
  });
});
