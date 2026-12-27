// @vitest-environment node
import { describe, expect, it } from "vitest";
import { bareUrl, handleOf } from "./url";

describe("handleOf and bareUrl", () => {
  it("reads the handle from the last path segment", () => {
    expect(handleOf("https://github.com/ada-park/")).toBe("ada-park");
    expect(handleOf("https://github.com/ada-park")).toBe("ada-park");
    expect(handleOf("https://github.com/ada-park?tab=repos")).toBe("ada-park");
  });

  it("falls back to the host when there is no path", () => {
    expect(handleOf("https://github.com")).toBe("github.com");
  });

  it("takes the last segment of a URL that does not parse, too", () => {
    expect(handleOf("github.com/Zed/")).toBe("Zed");
  });

  it("drops a leading www. and nothing that only starts like it", () => {
    expect(bareUrl("https://www.linkedin.com/in/x/")).toBe("linkedin.com/in/x");
    expect(bareUrl("https://wwwx.dev")).toBe("wwwx.dev");
  });

  it("drops the protocol and a trailing slash", () => {
    expect(bareUrl("https://ada.example.com/")).toBe("ada.example.com");
    expect(bareUrl("http://x.dev")).toBe("x.dev");
    expect(bareUrl("https://github.com/ada-park")).toBe("github.com/ada-park");
  });
});
