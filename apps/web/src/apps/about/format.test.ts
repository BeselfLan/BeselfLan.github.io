import { describe, expect, it } from "vitest";
import { initials, period } from "./format";

describe("initials", () => {
  it("takes the first letter of the first and last words, uppercased", () => {
    expect(initials("Beself Lan")).toBe("BL");
    expect(initials("ada mary park")).toBe("AP");
  });

  it("gives one letter for one word and a question mark for nothing", () => {
    expect(initials("Cher")).toBe("C");
    expect(initials("cher")).toBe("C");
    expect(initials("")).toBe("?");
    expect(initials("   ")).toBe("?");
  });

  it("ignores extra spaces and keeps a letter outside the basic plane whole", () => {
    expect(initials("  ada   park  ")).toBe("AP");
    expect(initials("\u{1D4D0}da park")).toBe("\u{1D4D0}P");
  });
});

describe("period", () => {
  it("joins two years with an en dash", () => {
    expect(period({ start: "2001", end: "2005" })).toBe("2001–2005");
  });

  it("reads Since while it is current or has no end", () => {
    expect(period({ start: "2010-09", end: "present" })).toBe("Since 2010");
    expect(period({ start: "2010" })).toBe("Since 2010");
  });

  it("gives one year when it starts and ends in it, and never a month", () => {
    expect(period({ start: "2012-01", end: "2012-06" })).toBe("2012");
    expect(period({ start: "2011-12", end: "2013-02" })).toBe("2011–2013");
  });
});
