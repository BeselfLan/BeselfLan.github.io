// @vitest-environment node
import { describe, expect, it } from "vitest";
import skills from "./index";

describe("the definition", () => {
  it("keeps the pinned values", () => {
    expect(skills).toMatchObject({
      id: "skills",
      name: "Skills",
      icon: "/icons/apps/skills.svg",
      window: { width: 1000, height: 620, resizable: false },
      capabilities: { minimize: true, maximize: false, close: true },
      singleton: true,
      dock: { pinned: true, order: 2 },
      showInAppGrid: true,
      defaultArgs: {},
    });
    // Cascade placement, and the title stays "Skills".
    expect(skills.window.initialPosition).toBeUndefined();
    expect(skills.title).toBeUndefined();
    expect(skills.defaultArgs).toEqual({});
  });
});
