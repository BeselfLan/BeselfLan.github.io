import { describe, expect, it } from "vitest";
import { SUGGESTIONS, type Recordings } from "@beself/content/gpt2";
import file from "./recordings.json";

// recordings.json is real output of the owner's program, written by its service
// (#241) and committed unchanged. Until it is, the file holds no reply and this
// test waits: whoever adds the file takes the skip out.
const { date, replies } = file as Recordings;

describe.skipIf(replies.length === 0)("the recordings", () => {
  it("answer the three suggestions, in order, each with text", () => {
    expect(replies.map((reply) => reply.question)).toEqual([...SUGGESTIONS]);
    for (const reply of replies) expect(reply.text.trim()).not.toBe("");
  });

  it("carry a real date", () => {
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10)).toBe(date);
  });
});
