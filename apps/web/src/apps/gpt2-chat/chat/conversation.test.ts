import { describe, expect, it } from "vitest";
import type { ChatDone, RefusalCode } from "@beself/content/gpt2";
import {
  canSend,
  converse,
  initialConversation,
  messagesToSend,
  statusOf,
  type Action,
  type Conversation,
} from "./conversation";
import type { StreamEvent } from "./stream";

const FIGURES = { tokens: 21, perSecond: 27, threads: 1 };

const after = (state: Conversation, ...actions: Action[]) =>
  actions.reduce(converse, state);

const ready = after(initialConversation, { type: "woke", ready: true });

/** The visitor sends `text` from the box. */
const send = (id: number, text = `q${id}`): Action[] => [
  { type: "draft", text },
  { type: "send", id, text, fromBox: true },
];
const event = (id: number, data: StreamEvent): Action => ({
  type: "event",
  id,
  event: data,
});
const text = (id: number, piece: string) =>
  event(id, { name: "text", data: { text: piece } });
const done = (id: number, reason: ChatDone["reason"] = "end") =>
  event(id, { name: "done", data: { reason, ...FIGURES } });

/** An exchange that ran to its end. */
const exchange = (id: number, reason: ChatDone["reason"] = "end") => [
  ...send(id),
  text(id, `a${id}`),
  done(id, reason),
];

const writing = after(ready, ...send(1), text(1, "Once upon"));

const question = { id: 1, from: "visitor", text: "q1" };
const reply = { id: 1, from: "gpt2" };

describe("send", () => {
  it("adds the visitor's row and an empty live reply, and empties the box", () => {
    const state = after(ready, ...send(1, "  Hello  "));
    expect(state.rows).toEqual([
      { id: 1, from: "visitor", text: "Hello" },
      { ...reply, text: "", mark: "writing" },
    ]);
    expect(state.draft).toBe("");
    expect(state.pending).toEqual({ id: 1, state: null });
    expect(statusOf(state)).toBeNull();
  });

  it("leaves the box alone for a suggestion", () => {
    const state = after(
      ready,
      { type: "draft", text: "half typed" },
      { type: "send", id: 1, text: "A suggestion", fromBox: false },
    );
    expect(state.draft).toBe("half typed");
    expect(state.rows).toHaveLength(2);
  });

  it.each([
    ["nothing", ready, "   "],
    ["a second message while a reply is written", writing, "more"],
    [
      "anything with no backend",
      after(initialConversation, { type: "woke", ready: false }),
      "hi",
    ],
  ])("does not send %s", (_, state, message) => {
    expect(canSend(state, message)).toBe(false);
    const next = after(state, {
      type: "send",
      id: 9,
      text: message,
      fromBox: true,
    });
    expect(next).toBe(state);
  });
});

describe("the status", () => {
  it("says GPT-2 is waking until it is ready", () => {
    expect(statusOf(initialConversation)).toBe("waking");
    expect(statusOf(ready)).toBeNull();
    expect(statusOf(after(initialConversation, ...send(1)))).toBe("waking");
  });

  it.each(["waiting", "waking", "writing"] as const)(
    "follows the service's %s",
    (state) => {
      const next = after(
        ready,
        ...send(1),
        event(1, { name: "state", data: { state } }),
      );
      expect(statusOf(next)).toBe(state);
    },
  );

  it("is writing once text has come, and nothing at the end", () => {
    expect(statusOf(writing)).toBe("writing");
    expect(statusOf(after(writing, done(1)))).toBeNull();
  });

  it("keeps a backend that a reply has proved, whatever wake says", () => {
    const state = after(initialConversation, ...send(1), text(1, "Hi"), {
      type: "woke",
      ready: false,
    });
    expect(state.backend).toBe("ready");
  });
});

describe("after a wake that failed", () => {
  const offline = after(initialConversation, { type: "woke", ready: false });

  it("comes back when a wake answers ready", () => {
    const state = after(offline, { type: "woke", ready: true });
    expect(state.backend).toBe("ready");
    expect(statusOf(state)).toBeNull();
    expect(canSend(state, "hello")).toBe(true);
  });

  it.each(["busy", "too_many", "topic"] as const)(
    "says %s when a refusal then names it",
    (code) => {
      const state = after(
        initialConversation,
        ...send(1),
        { type: "woke", ready: false },
        { type: "refused", id: 1, code },
      );
      expect(statusOf(state)).toBe(code);
      expect(state.backend).toBe("ready");
    },
  );
});

const REFUSALS: Exclude<RefusalCode, "unavailable">[] = [
  "too_long",
  "topic",
  "owner",
  "too_many",
  "busy",
  "daily_limit",
];

describe("refused", () => {
  const before = after(ready, ...exchange(1), ...send(2, "rude"));

  it.each(REFUSALS)("%s: both rows go and the text is back", (code) => {
    const state = after(before, { type: "refused", id: 2, code });
    expect(state.rows).toEqual(after(ready, ...exchange(1)).rows);
    expect(state.draft).toBe("rude");
    expect(state.pending).toBeNull();
    expect(state.backend).toBe("ready");
    expect(statusOf(state)).toBe(code);
  });

  it("does not put the text over something new in the box", () => {
    const state = after(
      before,
      { type: "draft", text: "new" },
      { type: "refused", id: 2, code: "busy" },
    );
    expect(state.draft).toBe("new");
  });

  it("unavailable: as refused, and there is no backend", () => {
    const state = after(before, {
      type: "refused",
      id: 2,
      code: "unavailable",
    });
    expect(state.rows).toHaveLength(2);
    expect(state.draft).toBe("rude");
    expect(state.backend).toBe("offline");
    expect(statusOf(state)).toBe("offline");
    expect(canSend(state, "rude")).toBe(false);
  });

  it("goes away with the next message", () => {
    const state = after(
      before,
      { type: "refused", id: 2, code: "topic" },
      ...send(3),
    );
    expect(state.notice).toBeNull();
  });
});

describe("done", () => {
  it.each(["end", "length"] as const)("%s: the reply gets its figures", (r) => {
    const state = after(writing, done(1, r));
    expect(state.rows).toEqual([
      question,
      { ...reply, text: "Once upon", mark: r, figures: FIGURES },
    ]);
    expect(state.pending).toBeNull();
    expect(statusOf(state)).toBeNull();
  });

  it("joins the pieces of the reply", () => {
    const state = after(writing, text(1, " a time."));
    expect(state.rows[1]).toMatchObject({ text: "Once upon a time." });
  });

  it("withheld: the reply goes and the question stays", () => {
    const state = after(writing, done(1, "withheld"));
    expect(state.rows).toEqual([question]);
    expect(statusOf(state)).toBe("withheld");
    expect(state.draft).toBe("");
  });
});

describe("cut off", () => {
  it("keeps the text, marked", () => {
    const state = after(writing, { type: "ended", id: 1 });
    expect(state.rows).toEqual([
      question,
      { ...reply, text: "Once upon", mark: "cut" },
    ]);
    expect(state.pending).toBeNull();
    expect(statusOf(state)).toBe("cut");
  });

  it("drops an empty reply", () => {
    const state = after(ready, ...send(1), { type: "ended", id: 1 });
    expect(state.rows).toEqual([question]);
    expect(statusOf(state)).toBe("cut");
  });

  it("is replaced by a second try", () => {
    const state = after(
      ready,
      ...exchange(1),
      ...send(2),
      text(2, "half"),
      { type: "ended", id: 2 },
      { type: "send", id: 3, text: "q2", fromBox: false, replaces: 2 },
    );
    expect(state.rows.map((row) => [row.id, row.from, row.text])).toEqual([
      [1, "visitor", "q1"],
      [1, "gpt2", "a1"],
      [3, "visitor", "q2"],
      [3, "gpt2", ""],
    ]);
    expect(statusOf(state)).toBeNull();
  });

  it("is not what the end of a finished request means", () => {
    const state = after(writing, done(1));
    expect(after(state, { type: "ended", id: 1 })).toBe(state);
  });
});

describe("stop", () => {
  it("keeps the text, marked, and says nothing", () => {
    const state = after(writing, { type: "stop", id: 1 });
    expect(state.rows).toEqual([
      question,
      { ...reply, text: "Once upon", mark: "stopped" },
    ]);
    expect(state.pending).toBeNull();
    expect(statusOf(state)).toBeNull();
  });

  it("drops an empty reply", () => {
    const state = after(ready, ...send(1), { type: "stop", id: 1 });
    expect(state.rows).toEqual([question]);
    expect(statusOf(state)).toBeNull();
  });

  it("hears nothing more of that request", () => {
    const state = after(writing, { type: "stop", id: 1 }, ...send(2));
    expect(after(state, text(1, "late"), done(1))).toBe(state);
  });
});

/** The texts of a request, each with who said it. */
const sent = (state: Conversation) =>
  messagesToSend(state, "next").map((m) => `${m.from[0]} ${m.text}`);
const both = (...ids: number[]) =>
  ids.flatMap((id) => [`v q${id}`, `g a${id}`]);

describe("what is sent", () => {
  it("is the new message alone at first", () => {
    expect(messagesToSend(ready, " hi ")).toEqual([
      { from: "visitor", text: "hi" },
    ]);
  });

  it("is, after 6 exchanges, the 5 whose reply was not withheld", () => {
    const state = after(
      ready,
      ...[1, 2].flatMap((id) => exchange(id)),
      ...exchange(3, "withheld"),
      ...[4, 5, 6].flatMap((id) => exchange(id)),
    );
    expect(sent(state)).toEqual([...both(1, 2, 4, 5, 6), "v next"]);
  });

  it("drops three at once, counting only those it may send", () => {
    const state = after(
      ready,
      ...[1, 2].flatMap((id) => exchange(id)),
      ...exchange(3, "withheld"),
      ...[4, 5, 6, 7].flatMap((id) => exchange(id)),
    );
    expect(sent(state)).toEqual([...both(5, 6, 7), "v next"]);
  });

  it("does not drop one for exchanges it may not send", () => {
    const state = after(
      ready,
      ...[1, 2, 3, 4, 5].flatMap((id) => exchange(id)),
      ...[6, 7].flatMap((id) => exchange(id, "withheld")),
    );
    expect(sent(state)).toEqual([...both(1, 2, 3, 4, 5), "v next"]);
  });

  it("takes replies that ended at the limit or by Stop", () => {
    const state = after(
      ready,
      ...exchange(1, "length"),
      ...send(2),
      text(2, "a2"),
      { type: "stop", id: 2 },
    );
    expect(sent(state)).toEqual([...both(1, 2), "v next"]);
  });

  it("never takes a cut-off, recorded, unfinished or empty reply", () => {
    const state = after(
      ready,
      ...send(1),
      text(1, "a1"),
      { type: "ended", id: 1 },
      {
        type: "record",
        id: 2,
        question: "q2",
        text: "a2",
        date: "2026-12-28",
        figures: FIGURES,
      },
      ...send(3),
      done(3),
      ...send(4),
      text(4, "a4"),
    );
    expect(sent(state)).toEqual(["v next"]);
  });
});

describe("a recording", () => {
  it("is not played while a reply is pending", () => {
    const state = after(writing, {
      type: "record",
      id: 2,
      question: "a recorded question",
      text: "a recorded reply",
      date: "2026-12-28",
      figures: FIGURES,
    });
    expect(state).toBe(writing);
  });

  it("is shown under its question, as recorded", () => {
    const state = after(
      initialConversation,
      { type: "woke", ready: false },
      {
        type: "record",
        id: 1,
        question: "q1",
        text: "a1",
        date: "2026-12-28",
        figures: FIGURES,
      },
    );
    expect(state.rows).toEqual([
      question,
      {
        id: 1,
        from: "recorded",
        text: "a1",
        date: "2026-12-28",
        figures: FIGURES,
      },
    ]);
    expect(statusOf(state)).toBe("offline");
  });
});
