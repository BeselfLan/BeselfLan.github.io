// @vitest-environment node
import { describe, expect, it } from "vitest";
import projects from "./index";

describe("the definition", () => {
  it("keeps the values of the placeholder", () => {
    expect(projects).toMatchObject({
      id: "projects",
      name: "Projects",
      icon: "/icons/apps/projects.svg",
      window: { width: 1040, height: 640, resizable: false },
      capabilities: { minimize: true, maximize: false, close: true },
      singleton: true,
      dock: { pinned: true, order: 1 },
      showInAppGrid: true,
      defaultArgs: {},
    });
    // Cascade placement, and the title stays "Projects".
    expect(projects.window.initialPosition).toBeUndefined();
    expect(projects.title).toBeUndefined();
  });
});
