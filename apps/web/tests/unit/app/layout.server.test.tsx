// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import RootLayout from "@/app/layout";

// next/font/google only works under the Next compiler.
vi.mock("next/font/google", () => ({
  Ubuntu: () => ({ variable: "" }),
  Ubuntu_Mono: () => ({ variable: "" }),
}));

describe("the page without JavaScript", () => {
  it("links LinkedIn after GitHub", () => {
    const html = renderToStaticMarkup(
      <RootLayout params={Promise.resolve({})}>{null}</RootLayout>,
    );
    const noscript = html.slice(
      html.indexOf("<noscript>"),
      html.indexOf("</noscript>"),
    );
    expect(noscript).toMatch(
      /href="https:\/\/www\.linkedin\.com\/in\/beselflan\/">linkedin\.com\/in\/beselflan</,
    );
    expect(noscript.indexOf("GitHub:")).toBeGreaterThan(0);
    expect(noscript.indexOf("LinkedIn:")).toBeGreaterThan(
      noscript.indexOf("GitHub:"),
    );
  });
});

describe("content that does not parse", () => {
  it("stops the layout, and so the build", async () => {
    vi.resetModules();
    vi.doMock("@beself/content/validate", () => {
      throw new Error("bad content");
    });
    await expect(import("@/app/layout")).rejects.toThrow();
    vi.doUnmock("@beself/content/validate");
  });
});
