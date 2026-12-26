import type { Entry } from "@beself/content";

/** A project's deployed site, as the Browser shows it. */
export interface Site {
  id: string;
  title: string;
  icon: string;
  /** The first sentence of the entry's summary. */
  intro: string;
  url: string;
  host: string;
  /** One line under the toolbar. */
  note?: string;
  /** The whole `sandbox` attribute of its frame. */
  sandbox: string;
}

// Never allow-top-navigation: a framed site must not move the portfolio away.
// allow-scripts with allow-same-origin is safe only because a framed site's
// origin is never ours, which `sitesOf` enforces.
const SANDBOX = [
  "allow-scripts",
  "allow-same-origin",
  "allow-forms",
  "allow-popups",
  "allow-popups-to-escape-sandbox",
];

// Up to the first `.`, `!` or `?` before a space or the end, so the dot in a
// host name ends nothing.
const SENTENCE = /^.*?[.!?](?=\s|$)/;

/**
 * The only sites the app opens: the entries with `embed` and a site that is not
 * on `ownOrigin`.
 */
export function sitesOf(entries: readonly Entry[], ownOrigin: string): Site[] {
  return entries.flatMap((entry) => {
    const url = entry.links.site;
    if (!entry.embed || !url) return [];
    const { origin, host } = new URL(url);
    if (origin === ownOrigin) return [];
    return {
      id: entry.id,
      title: entry.title,
      icon: entry.icon,
      intro: SENTENCE.exec(entry.summary)?.[0] ?? entry.summary,
      url,
      host,
      note: entry.embed.note,
      sandbox: [...SANDBOX, ...(entry.embed.sandbox ?? [])].join(" "),
    };
  });
}
