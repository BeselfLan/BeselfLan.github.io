import { describe, expect, it } from "vitest";
import { staticContent } from "@/content/static";
import { sitesOf } from "./sites";

// The real content. The sandbox values are literal, so any change to what a
// framed site may do fails here.

const BASE =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox";

const sites = sitesOf(staticContent.entries(), "https://beself.dev");
const by = (id: string) => sites.find((s) => s.id === id)!;

describe("sitesOf", () => {
  it("lists the three framed sites and no other", () => {
    expect(sites.map((s) => s.id).sort()).toEqual([
      "invoice-creator",
      "todo-fullstack",
      "trivia-knockouts",
    ]);
  });

  it("gives each its sandbox, and only the invoice app more", () => {
    expect(by("trivia-knockouts").sandbox).toBe(BASE);
    expect(by("todo-fullstack").sandbox).toBe(BASE);
    expect(by("invoice-creator").sandbox).toBe(
      `${BASE} allow-downloads allow-modals`,
    );
  });

  it("shows the host", () => {
    expect(by("trivia-knockouts").host).toBe("knockouts.vercel.app");
    expect(by("todo-fullstack").host).toBe("2dolist.org");
    expect(by("invoice-creator").host).toBe("invoice-creator-hvac.vercel.app");
  });

  it("takes the summary's first sentence", () => {
    expect(by("trivia-knockouts").intro).toBe(
      "A real-time multiplayer trivia game built on a 2,298-question bank, in which a player who gives the same answer as someone else loses a life.",
    );
    expect(by("todo-fullstack").intro).toBe(
      "A full-stack todo list with Google sign-in, a list for each day and drag-and-drop ordering, running at 2dolist.org.",
    );
    expect(by("invoice-creator").intro).toBe(
      "An invoicing app for a working HVAC business that runs entirely in the browser, with no server or subscription.",
    );
  });

  it("refuses a site on the page's own origin", () => {
    const ids = sitesOf(staticContent.entries(), "https://2dolist.org").map(
      (s) => s.id,
    );
    expect(ids).not.toContain("todo-fullstack");
    expect(ids).toHaveLength(2);
  });
});
