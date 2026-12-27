// @vitest-environment node
import { describe, expect, it } from "vitest";
import { contrast } from "../../../tests/unit/helpers/contrast";
import { staticContent } from "@/content/static";
import {
  EMBLEM_DISC,
  EMBLEM_TEXT,
  MONOGRAMS,
  emblemFontSize,
  monogramFor,
  ringWidth,
} from "./skillIcon";
import { listedSkills } from "../../../tests/unit/helpers/listed";

// The emblem rules are pure numbers and strings, so this runs in node.

const SKILLS = staticContent.skills();

describe("MONOGRAMS", () => {
  it("has one of 1 to 4 characters for every skill, and nothing else", () => {
    expect(SKILLS).toHaveLength(listedSkills().length);
    for (const s of SKILLS) {
      expect(Object.hasOwn(MONOGRAMS, s.id), s.id).toBe(true);
      const n = [...MONOGRAMS[s.id]].length;
      expect(n, s.id).toBeGreaterThanOrEqual(1);
      expect(n, s.id).toBeLessThanOrEqual(4);
    }
    // A key for an id the content does not have is as wrong as a missing one.
    expect(Object.keys(MONOGRAMS).sort()).toEqual(
      SKILLS.map((s) => s.id).sort(),
    );
  });

  it("holds the monograms the issue names", () => {
    expect(MONOGRAMS.python).toBe("Py");
    expect(MONOGRAMS.cpp).toBe("C++");
    expect(MONOGRAMS.csharp).toBe("C#");
    expect(MONOGRAMS.javascript).toBe("JS");
    expect(MONOGRAMS.bash).toBe(">_");
    expect(MONOGRAMS.numpy).toBe("np");
    expect(MONOGRAMS.pandas).toBe("pd");
    expect(MONOGRAMS.excel).toBe("XL");
    expect(MONOGRAMS.nextjs).toBe("Next");
    expect(MONOGRAMS["gemini-api"]).toBe("Gem");
  });

  it("is frozen", () => {
    expect(Object.isFrozen(MONOGRAMS)).toBe(true);
  });
});

describe("monogramFor", () => {
  it("reads the table", () => {
    expect(monogramFor({ id: "python", name: "Python" })).toBe("Py");
    expect(monogramFor({ id: "mips-asm", name: "MIPS Assembly" })).toBe("MIPS");
  });

  it("falls back to the first two characters of the name", () => {
    expect(monogramFor({ id: "zig", name: "Zig" })).toBe("Zi");
    // A plain MONOGRAMS[id] lookup would return Object's constructor.
    expect(monogramFor({ id: "constructor", name: "Ctor" })).toBe("Ct");
    expect(monogramFor({ id: "toString", name: "Str" })).toBe("St");
  });
});

describe("emblemFontSize", () => {
  it("steps down with the length of the monogram", () => {
    expect(emblemFontSize("Py", 56)).toBe(20);
    expect(emblemFontSize("C++", 56)).toBe(16);
    expect(emblemFontSize("Next", 56)).toBe(13);
    expect(emblemFontSize("Py", 72)).toBe(26);
  });

  it("gives one character the size of two, and counts characters", () => {
    expect(emblemFontSize("R", 56)).toBe(20);
    expect(emblemFontSize(">_", 56)).toBe(20);
    // Two characters, though four UTF-16 units: the step of "Py", not "Next".
    expect(emblemFontSize("😀😀", 56)).toBe(20);
  });
});

describe("ringWidth", () => {
  it("is 7 percent of the size and never under 2", () => {
    expect(ringWidth(56)).toBe(4);
    expect(ringWidth(48)).toBe(3);
    expect(ringWidth(72)).toBe(5);
    expect(ringWidth(20)).toBe(2);
  });
});

describe("the emblem colours", () => {
  it("are legible: at least 7:1", () => {
    expect(contrast(EMBLEM_TEXT, EMBLEM_DISC)).toBeGreaterThanOrEqual(7);
    // About 17.4, so a swap for a mid grey would not slip under the bar.
    expect(contrast(EMBLEM_TEXT, EMBLEM_DISC)).toBeGreaterThan(17);
  });

  it("are the tokens the issue names", () => {
    expect(EMBLEM_DISC).toBe("#F7F7F7");
    expect(EMBLEM_TEXT).toBe("#2C001E");
  });
});
