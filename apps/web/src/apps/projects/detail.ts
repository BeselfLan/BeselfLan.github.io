// What the detail panel shows and how it words it (plan 5.4, D22). Pure: this
// file has only type imports, so a unit test needs no DOM and the content
// package stays out of any chunk that imports it.

import type { Entry } from "@beself/content";

/** The panel's width, in screen units (plan 5.2). */
export const PANEL_WIDTH = 380;

/**
 * How far the ring moves right while the panel is open. Half the panel's
 * width centres the ring in the 660 units to the right of the panel, and keeps
 * the front item fully clear of it.
 */
export const PANEL_SHIFT = PANEL_WIDTH / 2;

export interface EntryLink {
  label: "GitHub" | "Website" | "Live demo";
  href: string;
}

/** The links an entry has, always in the order GitHub, Website, Live demo. */
export function entryLinks(links: Entry["links"]): EntryLink[] {
  const out: EntryLink[] = [];
  if (links.github) out.push({ label: "GitHub", href: links.github });
  if (links.site) out.push({ label: "Website", href: links.site });
  if (links.demo) out.push({ label: "Live demo", href: links.demo });
  return out;
}
