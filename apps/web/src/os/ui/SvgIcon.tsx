import { useId } from "react";

// Where an SVG names or uses an id. Two pictures in one page may use the same one.
const IDS = /\bid=["']|href=["']#|url\(["']?#/g;

/**
 * One SVG, given as text and drawn into the page: decoration, with no request
 * and no image to decode (ADR-0036). The text is put in as HTML, so it must be
 * the repository's own, never a visitor's.
 */
export function SvgIcon({ svg, size }: { svg: string; size: number }) {
  const id = useId();
  return (
    <span
      data-svg-icon=""
      aria-hidden="true"
      className="block shrink-0 [&>svg]:size-full"
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: svg.replace(IDS, `$&${id}`) }}
    />
  );
}
