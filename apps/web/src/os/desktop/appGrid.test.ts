import { describe, expect, it } from "vitest";
import { APP_GRID_ID } from "./appGrid";

describe("APP_GRID_ID", () => {
  it("is the id Activities and Show Applications point at", () => {
    expect(APP_GRID_ID).toBe("desktop-app-grid");
  });
});
