// @vitest-environment node
import { describe, expect, it } from "vitest";
import { entryLinks, PANEL_SHIFT, PANEL_WIDTH } from "./detail";

describe("entryLinks", () => {
  it("comes out in a fixed order, whatever the object's order", () => {
    expect(
      entryLinks({
        demo: "https://demo.example/",
        site: "https://site.example/",
        github: "https://github.com/x/y",
      }),
    ).toEqual([
      { label: "GitHub", href: "https://github.com/x/y" },
      { label: "Website", href: "https://site.example/" },
      { label: "Live demo", href: "https://demo.example/" },
    ]);
  });

  it("lists only the links that exist", () => {
    expect(entryLinks({})).toEqual([]);
    expect(entryLinks({ site: "https://site.example/" })).toEqual([
      { label: "Website", href: "https://site.example/" },
    ]);
    expect(
      entryLinks({
        github: "https://github.com/x/y",
        demo: "https://demo.example/",
      }).map((l) => l.label),
    ).toEqual(["GitHub", "Live demo"]);
  });
});

describe("the panel's size", () => {
  it("shifts the ring by half the panel's width", () => {
    expect(PANEL_WIDTH).toBe(380);
    expect(PANEL_SHIFT).toBe(190);
  });
});
