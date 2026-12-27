// How a URL reads on screen, shared by About, the search and the Terminal
// (ADR-0035). No imports. Like labels.ts, it stays out of the first chunk.

/** The last non-empty path segment of a profile URL: the handle on GitHub. */
export function handleOf(url: string): string {
  try {
    const { pathname, hostname } = new URL(url);
    return pathname.split("/").filter(Boolean).at(-1) ?? hostname;
  } catch {
    return url.split("/").filter(Boolean).at(-1) ?? url;
  }
}

/** A link as it reads on a card: no protocol, `www.` or trailing slash. */
export function bareUrl(url: string): string {
  return url
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/, "");
}
