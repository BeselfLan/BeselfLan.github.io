// @vitest-environment node
import { describe, expect, it } from "vitest";
import { alphaOf, contrast, hex, luminance, over } from "./contrast";

describe("the contrast helper", () => {
  it("agrees with WCAG, either way round", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrast("#2C001E", "#2c001e")).toBeCloseTo(1, 10);
    expect(contrast("#777777", "#FFFFFF")).toBeCloseTo(4.48, 2);
    // The grey that only just passes 4.5:1 on white.
    expect(Math.abs(contrast("#767676", "#ffffff") - 4.54)).toBeLessThan(0.01);
    expect(luminance("#ffffff")).toBeCloseTo(1, 10);
    expect(luminance("#000000")).toBe(0);
  });

  it("composites straight alpha, per channel", () => {
    expect(over("#ffffff", 0.5, "#000000")).toEqual([127.5, 127.5, 127.5]);
    expect(over("#336699", 1, "#ffffff")).toEqual(hex("#336699"));
    expect(over("#336699", 0, "#ffffff")).toEqual(hex("#ffffff"));
  });

  it("throws on what is not a hex colour, and reads the short form", () => {
    expect(() => contrast("red", "#FFFFFF")).toThrow();
    expect(() => contrast("#FFFFFF", "#GGGGGG")).toThrow();
    expect(() => over("#ffffff", 0.5, "black")).toThrow();
    expect(hex("#FFF")).toEqual(hex("#ffffff"));
  });

  it("reads the alpha of a whole class only", () => {
    expect(alphaOf("a text-white/50 b", "text-white")).toBe(0.5);
    expect(alphaOf("text-white/50", "bg-white")).toBeNull();
    expect(alphaOf("text-white/50x text-white", "text-white")).toBeNull();
  });
});
