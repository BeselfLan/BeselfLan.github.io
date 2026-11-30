// The Terminal's command history (#172, D6): a module-level array, so it
// survives closing and reopening the window, and a reload clears it. It is kept
// in memory only: no storage of any kind. Call these from event handlers, never
// from render or an effect.

/** The most lines kept. The oldest go first. */
export const HISTORY_LIMIT = 100;

// Oldest first.
const lines: string[] = [];

/** Adds a line as typed. A blank line is skipped; a duplicate is kept. */
export function addToHistory(line: string): void {
  if (line.trim() === "") return;
  lines.push(line);
  if (lines.length > HISTORY_LIMIT) {
    lines.splice(0, lines.length - HISTORY_LIMIT);
  }
}

/** A copy of the history, oldest first. */
export function readHistory(): string[] {
  return [...lines];
}

/** Empties the history. Tests call it; a reload does the same. */
export function clearHistory(): void {
  lines.length = 0;
}
