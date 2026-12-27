import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { staticContent } from "@/content/static";
import { hasDrawnIcon } from "./entryIcon";
import { contrast } from "../../../tests/unit/helpers/contrast";
import { listed } from "../../../tests/unit/helpers/listed";

// The drawn icons under public/icons/entries (D17, plan 5.7). The issue's art
// rules are checked here instead of by eye: one shape for the whole set, no
// text, nothing outside the file, and a motif that stands out of its tile.
// jsdom, not node, because DOMParser reads the XML.

const publicDir = join(import.meta.dirname, "../../../public") + "/";
const iconsDir = `${publicDir}icons/entries/`;
const entries = staticContent.entries();
const svgFiles = readdirSync(iconsDir)
  .filter((f) => f.endsWith(".svg"))
  .sort();
const read = (file: string) => readFileSync(`${iconsDir}${file}`, "utf8");

const HEX = /^#[0-9a-fA-F]{6}$/;

/** `null` when the text is a well-formed SVG document, else the reason. */
function parseProblem(text: string): string | null {
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(text, "image/svg+xml");
  } catch (e) {
    return `parse threw: ${String(e)}`;
  }
  if (doc.querySelector("parsererror")) return "parsererror in the result";
  return doc.documentElement.localName === "svg" ? null : "root is not svg";
}

/** The #RRGGBB fill or stroke an element names first, in attribute order. */
function firstHex(el: Element): string | null {
  for (const attr of Array.from(el.attributes)) {
    if (
      (attr.name === "fill" || attr.name === "stroke") &&
      HEX.test(attr.value)
    ) {
      return attr.value;
    }
  }
  return null;
}

/**
 * The tile shape of an icon: its first child must be the 96 x 96 rounded
 * rectangle. Returns the problems, [] when it is right.
 */
function tileProblems(text: string): string[] {
  const root = new DOMParser().parseFromString(
    text,
    "image/svg+xml",
  ).documentElement;
  const tile = root.firstElementChild;
  const problems: string[] = [];
  if (!tile || tile.localName !== "rect") return ["first child is not a rect"];
  if (tile.getAttribute("width") !== "96")
    problems.push("tile width is not 96");
  if (tile.getAttribute("height") !== "96")
    problems.push("tile height is not 96");
  for (const axis of ["x", "y"]) {
    const v = tile.getAttribute(axis);
    if (v !== null && Number(v) !== 0) problems.push(`tile ${axis} is ${v}`);
  }
  const rx = Number(tile.getAttribute("rx"));
  if (!(rx >= 16 && rx <= 24)) problems.push(`tile rx is ${rx}`);
  const fill = tile.getAttribute("fill") ?? "";
  if (!HEX.test(fill)) problems.push(`tile fill is "${fill}"`);
  return problems;
}

/** Contrast of the motif's first colour against the tile, or null if none. */
function motifContrast(text: string): number | null {
  const root = new DOMParser().parseFromString(
    text,
    "image/svg+xml",
  ).documentElement;
  const tile = root.firstElementChild?.getAttribute("fill") ?? "";
  const later = Array.from(root.querySelectorAll("*")).slice(1);
  for (const el of later) {
    const colour = firstHex(el);
    if (colour) return contrast(colour, tile);
  }
  return null;
}

const drawn = entries.filter(hasDrawnIcon);
const plain = entries.filter((e) => !hasDrawnIcon(e));

describe("entry icon files", () => {
  it("has a file for every entry that has a drawn icon", () => {
    expect(drawn).toHaveLength(listed((e) => e.featured).length);
    for (const e of drawn) {
      expect(existsSync(`${publicDir}${e.icon}`), `${e.id}: ${e.icon}`).toBe(
        true,
      );
    }
  });

  it("has no file for an entry without a drawn icon", () => {
    expect(plain).toHaveLength(listed((e) => !e.featured).length);
    for (const e of plain) {
      expect(
        existsSync(`${publicDir}${e.icon}`),
        `${e.id} has ${e.icon}: change hasDrawnIcon in entryIcon.ts`,
      ).toBe(false);
    }
  });

  it("has exactly the files of the drawn entries, so no file is stray", () => {
    expect(svgFiles).toEqual(drawn.map((e) => `${e.id}.svg`).sort());
  });
});

// The icons are drawn into the page (ADR-0036), so this is what keeps one from
// running, loading or covering anything: it may hold only what is listed here.
// A list can grow by a name that can do none of the three.
const ELEMENTS = new Set([
  ...["svg", "g", "rect", "circle", "path", "use"],
  ...["defs", "linearGradient", "radialGradient", "stop", "clipPath"],
]);
const ATTRIBUTES = new Set([
  ...["xmlns", "viewBox", "width", "height", "x", "y", "cx", "cy", "r", "rx"],
  ...["d", "transform", "fill", "stroke", "stroke-width", "stroke-dasharray"],
  ...["stroke-linecap", "stroke-linejoin"],
  // Gradients, clips and `use`.
  ...["id", "href", "offset", "stop-color", "stop-opacity", "x1", "y1", "x2"],
  ...["y2", "fx", "fy", "gradientUnits", "gradientTransform", "spreadMethod"],
  ...["clip-path", "clipPathUnits"],
]);

/** What makes an icon unfit to be part of the page, [] when nothing does. */
function unsafe(text: string): string[] {
  const problems: string[] = [];
  if (!text.startsWith("<svg")) problems.push("does not start with <svg");
  // A comment, CDATA, a DOCTYPE or `<?...`: the page's HTML parser can read
  // elements in one where the XML parser below sees none.
  if (/<[!?]/.test(text)) problems.push("holds <! or <?");
  if (text.includes("currentColor")) problems.push("holds currentColor");
  const notXml = parseProblem(text);
  if (notXml) return [...problems, notXml];
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const hint = "is not listed; list it only if it cannot run, load or cover";
  for (const el of Array.from(doc.querySelectorAll("*"))) {
    // The names as written, with any prefix: the HTML parser knows no prefix.
    if (!ELEMENTS.has(el.nodeName)) {
      problems.push(`element <${el.nodeName}> ${hint}`);
    }
    for (const { name, value } of Array.from(el.attributes)) {
      if (!ATTRIBUTES.has(name)) problems.push(`attribute ${name} ${hint}`);
      if (name === "href" && !value.startsWith("#")) {
        problems.push(`href links out: ${value}`);
      }
      // A backslash could spell `url` as an escape.
      if (/url\(\s*(?!\s|["']?#)|\\/i.test(value)) {
        problems.push(`${name} loads from outside: ${value}`);
      }
    }
  }
  return problems;
}

/** An icon made of `body`, for a test of the rules above. */
const made = (body: string, root = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg"${root}>${body}</svg>`;

describe("icon files are safe and small", () => {
  it("covers every file in the folder", () => {
    expect(svgFiles.length).toBeGreaterThanOrEqual(
      listed((e) => e.featured).length,
    );
  });

  it.each(svgFiles)("%s", (file) => {
    const text = read(file);
    expect(unsafe(text), file).toEqual([]);
    // On the root element, not anywhere in the text: the tile rect also has
    // a width and a height.
    const root = new DOMParser().parseFromString(
      text,
      "image/svg+xml",
    ).documentElement;
    expect(root.getAttribute("xmlns")).toBe("http://www.w3.org/2000/svg");
    expect(root.getAttribute("viewBox")).toBe("0 0 96 96");
    // Without a width an <img> has no natural size: naturalWidth can read 0.
    expect(root.getAttribute("width")).toBe("96");
    expect(root.getAttribute("height")).toBe("96");
    expect(statSync(`${iconsDir}${file}`).size).toBeLessThanOrEqual(2048);
  });

  const OUT = "https://example.test/x.svg";
  it.each([
    [
      "a link that sets its href",
      made(`<a><set attributeName="href" to="javascript:alert(1)"/></a>`),
      "element <set>",
    ],
    [
      "a use that animates its href",
      made(`<use href="#a"><animate attributeName="href" to="${OUT}"/></use>`),
      "element <animate>",
    ],
    ["an HTML image", made(`<img src="${OUT}"/>`), "element <img>"],
    [
      "a style that covers the page",
      made(`<rect style="position:fixed"/>`),
      "attribute style",
    ],
    ["a handler", made(`<rect onclick="alert(1)"/>`), "attribute onclick"],
    ["a foreignObject", made("<foreignObject/>"), "element <foreignObject>"],
    [
      "a prefixed href",
      made(`<use xmlns:x="http://www.w3.org/1999/xlink" x:href="${OUT}"/>`),
      "attribute x:href",
    ],
    ["an href to outside", made(`<use href="${OUT}"/>`), "links out"],
    ["a fill from outside", made(`<rect fill="URL(${OUT}#a)"/>`), "outside"],
    ["a hidden element", made(`<?a ><img src="x"?>`), "<! or <?"],
  ])("refuses %s", (_, text, why) => {
    expect(unsafe(text).join("\n")).toContain(why);
  });

  it("accepts a gradient, a clip and a use of its own", () => {
    const body =
      '<defs><linearGradient id="a" x1="0" x2="1"><stop offset="0" stop-color="#000000"/></linearGradient>' +
      '<clipPath id="b"><circle r="9"/></clipPath><path id="c" d="M0 0h9"/></defs>' +
      '<g clip-path="url(#b)"><rect fill="url(#a)"/><use href="#c"/></g>';
    expect(unsafe(made(body))).toEqual([]);
  });
});

describe("icon files parse", () => {
  it.each(svgFiles)("%s", (file) => {
    expect(parseProblem(read(file))).toBeNull();
  });

  it("reports a document that is not well formed", () => {
    expect(
      parseProblem('<svg xmlns="http://www.w3.org/2000/svg"><path </svg>'),
    ).not.toBeNull();
    expect(
      parseProblem('<html xmlns="http://www.w3.org/1999/xhtml"/>'),
    ).not.toBeNull();
  });
});

describe("icons share the tile shape", () => {
  it.each(svgFiles)("%s", (file) => {
    const text = read(file);
    expect(tileProblems(text)).toEqual([]);
    const ratio = motifContrast(text);
    expect(
      ratio,
      `${file} has no hex fill or stroke after the tile`,
    ).not.toBeNull();
    expect(ratio!, `${file} motif against its tile`).toBeGreaterThanOrEqual(3);
  });

  it("fails a tile that is not the shape, and a motif that does not show", () => {
    const wrap = (
      body: string,
      tile = '<rect width="96" height="96" rx="20" fill="#2C001E"/>',
    ) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">${tile}${body}</svg>`;
    const motif = '<circle cx="48" cy="48" r="20" fill="#F7F7F7"/>';
    expect(tileProblems(wrap(motif))).toEqual([]);
    expect(
      tileProblems(
        wrap(motif, '<rect width="96" height="96" rx="4" fill="#2C001E"/>'),
      ),
    ).not.toEqual([]);
    expect(
      tileProblems(
        wrap(motif, '<rect width="96" height="96" rx="20" fill="red"/>'),
      ),
    ).not.toEqual([]);
    expect(
      tileProblems(
        wrap(
          motif,
          '<rect x="2" width="96" height="96" rx="20" fill="#2C001E"/>',
        ),
      ),
    ).not.toEqual([]);
    expect(
      tileProblems(wrap(motif, '<circle r="3" fill="#2C001E"/>')),
    ).not.toEqual([]);

    expect(motifContrast(wrap(motif))!).toBeGreaterThanOrEqual(3);
    // A motif drawn first in #3A0A2A on #2C001E is nearly invisible.
    expect(motifContrast(wrap('<circle r="9" fill="#3A0A2A"/>'))!).toBeLessThan(
      3,
    );
    // fill="none" names no colour, so the stroke is the first one.
    expect(
      motifContrast(wrap('<path d="M0 0" fill="none" stroke="#F7F7F7"/>'))!,
    ).toBeGreaterThanOrEqual(3);
  });
});
