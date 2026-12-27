// WCAG 2.x colour maths for the contrast tests. No component imports it.
//
// axe cannot measure text over a background image or a gradient, and a
// translucent colour is only a ratio once it is composited over what is behind
// it. So a test reads the alphas from the component's own classes, composites,
// and asks for the ratio here.

/** A colour as red, green and blue, each from 0 to 255. */
export type Rgb = readonly [number, number, number];

/** `#rrggbb`, `#rgb` or the three channels. */
export type Colour = string | Rgb;

/** `#rrggbb` or `#rgb` to RGB. Throws on anything else, so a typo is loud. */
export function hex(s: string): Rgb {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (!m) throw new Error(`not a hex colour: ${s}`);
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

const rgb = (c: Colour): Rgb => (typeof c === "string" ? hex(c) : c);

/** `fg` at `alpha` (0 to 1) over the opaque `bg`, straight alpha, per channel. */
export function over(fg: Colour, alpha: number, bg: Colour): Rgb {
  const [f, b] = [rgb(fg), rgb(bg)];
  return [
    f[0] * alpha + b[0] * (1 - alpha),
    f[1] * alpha + b[1] * (1 - alpha),
    f[2] * alpha + b[2] * (1 - alpha),
  ];
}

const linear = (channel: number): number => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(colour: Colour): number {
  const [r, g, b] = rgb(colour);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG contrast ratio, 1 to 21, whichever colour is the lighter. */
export function contrast(a: Colour, b: Colour): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * The alpha of a Tailwind opacity class: `NN` of the whole class
 * `prefix/NN`, as a fraction (`text-white/50` gives 0.5). Null when the class
 * list has none, so a test can tell "no scrim" from "a scrim".
 */
export function alphaOf(className: string, prefix: string): number | null {
  for (const cls of className.split(/\s+/)) {
    if (!cls.startsWith(`${prefix}/`)) continue;
    const n = cls.slice(prefix.length + 1);
    if (/^\d+$/.test(n)) return Number(n) / 100;
  }
  return null;
}
