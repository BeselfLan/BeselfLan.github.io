// Docker adds a network while a page loads, and Chromium then drops the requests
// it has in the air. Such a visit says nothing about the site.

export const NETWORK_CHANGED = "net::ERR_NETWORK_CHANGED";

/** `visit` once more if the network changed under it, then an error. */
export async function onceMore<T>(
  visit: (changed: () => void) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    let lost = false;
    try {
      const result = await visit(() => (lost = true));
      if (!lost) return result;
    } catch (error) {
      if (!lost && !String(error).includes(NETWORK_CHANGED)) throw error;
    }
    console.error("the network changed during a visit");
    if (attempt === 2) {
      throw new Error(`the network changed during two visits in a row`);
    }
  }
}
