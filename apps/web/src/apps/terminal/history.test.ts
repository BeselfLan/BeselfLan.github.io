import { beforeEach, describe, expect, it } from "vitest";
import {
  addToHistory,
  clearHistory,
  HISTORY_LIMIT,
  readHistory,
} from "./history";

beforeEach(() => {
  clearHistory();
});

describe("the history", () => {
  it("is empty at first", () => {
    expect(readHistory()).toEqual([]);
  });

  it("gives the lines in the order added", () => {
    addToHistory("whoami");
    addToHistory("ls");
    addToHistory("cat bash-shell");
    expect(readHistory()).toEqual(["whoami", "ls", "cat bash-shell"]);
  });

  it("gives a copy: pushing into a read does not change the next one", () => {
    addToHistory("ls");
    const first = readHistory();
    first.push("rm -rf");
    first[0] = "changed";
    expect(readHistory()).toEqual(["ls"]);
  });

  it("skips a blank line", () => {
    addToHistory("");
    addToHistory("   ");
    addToHistory("\t");
    expect(readHistory()).toEqual([]);
  });

  it("keeps duplicates and keeps a line as typed", () => {
    addToHistory("ls");
    addToHistory("ls");
    addToHistory(" ls ");
    expect(readHistory()).toEqual(["ls", "ls", " ls "]);
  });

  it("keeps the newest 100 lines", () => {
    expect(HISTORY_LIMIT).toBe(100);
    for (let i = 0; i < 105; i++) addToHistory(`l${i}`);
    const kept = readHistory();
    expect(kept).toHaveLength(100);
    expect(kept[0]).toBe("l5");
    expect(kept[99]).toBe("l104");
  });

  it("clearHistory empties it, and it fills again", () => {
    addToHistory("ls");
    clearHistory();
    expect(readHistory()).toEqual([]);
    addToHistory("whoami");
    expect(readHistory()).toEqual(["whoami"]);
  });
});
