// @vitest-environment node
import { describe, expect, it } from "vitest";
import videoPlayer from "./index";

// defineApp erases the args to unknown, so these call the functions with the
// args the player really gets.
type Args = { projectId: string; title?: string };
const title = (args: Args) => videoPlayer.title!(args);
const instanceKey = (args: Args) => videoPlayer.instanceKey!(args);

describe("the definition", () => {
  it("keeps the placeholder's values", () => {
    expect(videoPlayer).toMatchObject({
      id: "video-player",
      name: "Video Player",
      icon: "/icons/apps/video-player.svg",
      window: { width: 880, height: 540, resizable: false },
      capabilities: { minimize: true, maximize: false, close: true },
      singleton: false,
      dock: null,
      showInAppGrid: false,
    });
    // Cascade placement; only Play opens it, so no default args and no link.
    expect(videoPlayer.window.initialPosition).toBeUndefined();
    expect(videoPlayer.defaultArgs).toBeUndefined();
    expect(videoPlayer.deepLink).toBeUndefined();
  });
});

describe("the title", () => {
  const rows: [string, Args, string][] = [
    [
      "the entry's title",
      {
        projectId: "deadknight",
        title: "DeadKnight -- Roguelite Platformer",
      },
      "DeadKnight -- Roguelite Platformer -- Demo",
    ],
    ["no title falls back to the id", { projectId: "x" }, "x -- Demo"],
    [
      "an empty title falls back to the id",
      { projectId: "x", title: "" },
      "x -- Demo",
    ],
  ];

  it.each(rows)("%s", (_, args, expected) => {
    expect(title(args)).toBe(expected);
  });
});

describe("one window per project", () => {
  it("is keyed by the project", () => {
    expect(instanceKey({ projectId: "fnaf-project", title: "T" })).toBe(
      "fnaf-project",
    );
    expect(instanceKey({ projectId: "deadknight" })).toBe("deadknight");
  });
});
