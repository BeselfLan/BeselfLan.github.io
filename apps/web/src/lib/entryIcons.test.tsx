import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { staticContent } from "@/content/static";
import { listed } from "../../tests/unit/helpers/listed";
import { EntryPicture } from "./entryIcons";

const publicDir = join(import.meta.dirname, "../../public");

describe("EntryPicture", () => {
  it.each(listed((e) => e.featured))("draws %s from its own file", (id) => {
    const { icon } = staticContent.entry(id)!;
    const { container } = render(<EntryPicture src={icon} size={96} />);
    const drawn = container.querySelector("[data-svg-icon]")!.innerHTML;
    // The file as the page would parse it. React's ids come out again.
    const file = document.createElement("div");
    file.innerHTML = readFileSync(`${publicDir}${icon}`, "utf8");
    expect(drawn.replace(/_r_[0-9a-v]+_/g, "")).toBe(file.innerHTML);
  });

  it("shows an address that it has no SVG for as an image", () => {
    const { container } = render(
      <EntryPicture src="/icons/entries/nothing.png" size={48} />,
    );
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("/icons/entries/nothing.png");
    expect(img.getAttribute("width")).toBe("48");
    expect(img.getAttribute("height")).toBe("48");
    expect(img.getAttribute("alt")).toBe("");
    expect(img.getAttribute("aria-hidden")).toBe("true");
  });
});
