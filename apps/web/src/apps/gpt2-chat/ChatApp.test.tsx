import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { ReadableStream as NodeStream } from "node:stream/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ChatApp from "./ChatApp";
import { fakeAppApi } from "../../../tests/unit/helpers/appApi";

// The window against a stand-in backend and stand-in recordings. Every text is
// written out here, not imported, so that a changed word fails.

// jsdom has no ReadableStream; Node's own is the same thing.
const Readable = NodeStream as unknown as typeof ReadableStream;

// Not replies of GPT-2: the real ones are in recordings.json, which only the
// service writes.
vi.mock("./recordings.json", () => ({
  default: {
    date: "2026-12-28",
    seed: 7,
    replies: [
      "Tell me a story about a dragon.",
      "What do you think about rock climbing?",
      "Hi, how are you today?",
    ].map((question, i) => ({
      question,
      text: `Fixture reply ${i + 1}.`,
      tokens: 4 + i,
      perSecond: 25.6,
      threads: 1,
    })),
  },
}));

const HONEST =
  "GPT-2 is a small model from 2019 that guesses the next word. It makes things up, and it doesn't speak for me.";
const CARD_LIVE =
  "This is GPT-2 on this site's server. The math under it is C++ I wrote by hand, with no ML library. Ask it something short. It remembers your last few messages.";
const CARD_RECORDED =
  "These are real replies from GPT-2, word for word. The math under it is C++ I wrote by hand, with no ML library.";
const WAKING = "Waking GPT-2 up. About 5 seconds the first time.";
const WRITING = "GPT-2 is writing...";
const CUT = "The connection dropped, so this reply stops here.";
const OFFLINE =
  "GPT-2 isn't running right now. These are replies it wrote earlier.";
const WITHHELD = "GPT-2 wrote something I won't show here. Ask something else.";
const DRAGON = "Tell me a story about a dragon.";

interface Call {
  body: unknown;
  signal: AbortSignal;
  answer(body: BodyInit | null, init?: ResponseInit): Promise<void>;
  stream(): Promise<{
    send(name: string, data: unknown): Promise<void>;
    end(): Promise<void>;
  }>;
}

let calls: Call[];

/** Lets promises and updates run, and `ms` pass. */
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init: RequestInit) => {
      const signal = init.signal as AbortSignal;
      return new Promise<Response>((resolve, reject) => {
        let body: ReadableStreamDefaultController<Uint8Array> | null = null;
        signal.addEventListener("abort", () => {
          const reason = new DOMException("aborted", "AbortError");
          body?.error(reason);
          reject(reason);
        });
        const answer: Call["answer"] = async (content, options) => {
          resolve(new Response(content, options));
          await pass();
        };
        calls.push({
          body: init.body && JSON.parse(init.body as string),
          signal,
          answer,
          async stream() {
            const readable = new Readable<Uint8Array>({
              start(controller) {
                body = controller;
              },
            });
            await answer(readable, {
              headers: { "Content-Type": "text/event-stream" },
            });
            return {
              async send(name, data) {
                const text = `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
                body?.enqueue(new TextEncoder().encode(text));
                await pass();
              },
              async end() {
                body?.close();
                await pass();
              },
            };
          },
        });
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mount({ reducedMotion = "never" as "always" | "never" } = {}) {
  const fake = fakeAppApi();
  let escape: (() => void) | null = null;
  fake.mocks.registerShortcut.mockImplementation((shortcut) => {
    expect(shortcut.combo).toBe("Escape");
    escape = () => shortcut.handler(new KeyboardEvent("keydown"));
    return () => (escape = null);
  });
  const view = render(
    <MotionConfig reducedMotion={reducedMotion}>
      <ChatApp windowId="gpt2-chat" args={{}} api={fake.api} />
    </MotionConfig>,
  );
  return {
    ...view,
    ...fake,
    /** What Escape does now, or null when it is left to the OS. */
    escape: () => escape,
  };
}

const box = () => screen.getByRole<HTMLInputElement>("textbox");
const button = () => screen.getByRole("button", { name: /^(Send|Stop)$/ });
const statusLine = () =>
  document.querySelector("[data-status] p")?.textContent ?? "";
const spoken = () => document.querySelector("[data-spoken]")!.textContent;
const rows = () =>
  [...document.querySelectorAll("[data-row]:not([data-row='beself'])")].map(
    (row) => ({
      from: row.getAttribute("data-row"),
      caption: row.querySelector("p")!.textContent,
      text: row.querySelector("[data-row-text]")!.textContent.replace("▍", ""),
    }),
  );
const suggestion = (name = DRAGON) => screen.getByRole("button", { name });
const press = async (element: HTMLElement) => {
  fireEvent.click(element);
  await pass();
};
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const enter = async (init: object = {}) => {
  fireEvent.keyDown(box(), { key: "Enter", ...init });
  await pass();
};
const DONE = { reason: "end", tokens: 21, perSecond: 27.4, threads: 1 };

/** A window with GPT-2 awake. */
async function awake(options?: Parameters<typeof mount>[0]) {
  const view = mount(options);
  await calls[0].answer('{"state":"ready"}');
  return view;
}

/** A window that has sent "hello", with its reply's stream open. */
async function asked() {
  const view = await awake();
  type("hello");
  await enter();
  const reply = await calls[1].stream();
  return { ...view, reply };
}

/** A window whose message was refused with `code`. */
async function refused(status: number, code: string) {
  const view = await awake();
  type("hello");
  await enter();
  await calls[1].answer(JSON.stringify({ error: { code, message: "x" } }), {
    status,
  });
  return view;
}

/** A window that learns there is no backend. */
async function offline() {
  const view = mount();
  await calls[0].answer("", { status: 405 });
  return view;
}

describe("the first view", () => {
  it("has the honest line outside the scroller", async () => {
    await awake();
    const line = screen.getByText(HONEST);
    expect(line.closest("[data-scroller]")).toBeNull();
  });

  it("shows no card for 300 ms, then the card from Beself", async () => {
    mount();
    expect(screen.queryByText(CARD_LIVE)).toBeNull();
    await pass(299);
    expect(screen.queryByText(CARD_LIVE)).toBeNull();
    await pass(1);
    expect(screen.getByText(CARD_LIVE).closest("li")!.textContent).toBe(
      `From Beself${CARD_LIVE}`,
    );
  });

  it("offers nothing before the card is there to push it down", async () => {
    mount();
    const list = () => screen.queryByRole("list", { name: "Suggestions" });
    await pass(299);
    expect(list()).toBeNull();
    await pass(1);
    expect(list()).toBeTruthy();
  });

  it("shows the card as soon as wake answers", async () => {
    await awake();
    expect(screen.getByText(CARD_LIVE)).toBeTruthy();
  });

  it("offers the three suggestions, the box and the small print", async () => {
    await awake();
    const list = screen.getByRole("list", { name: "Suggestions" });
    expect(
      within(list)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual([
      DRAGON,
      "What do you think about rock climbing?",
      "Hi, how are you today?",
    ]);
    expect(box().placeholder).toBe("Ask GPT-2 something short");
    expect(box().getAttribute("aria-label")).toBe("Ask GPT-2 something short");
    expect(screen.getByText("Messages are not stored.")).toBeTruthy();
    expect(button().textContent).toBe("Send");
    expect(button().getAttribute("aria-disabled")).toBe("true");
    expect(statusLine()).toBe("");
    expect(rows()).toEqual([]);
  });

  it("has a log that is not live", async () => {
    await awake();
    const log = screen.getByRole("list", { name: "Conversation" });
    expect(log.closest("[aria-live], [role='log']")).toBeNull();
  });
});

// One row for each line of the table in #242.
describe("the status line", () => {
  it("says GPT-2 is waking, only after 300 ms", async () => {
    mount();
    await pass(299);
    expect(statusLine()).toBe("");
    await pass(1);
    expect(statusLine()).toBe(WAKING);
  });

  it("never says waking for an awake GPT-2", async () => {
    await awake();
    await pass(1000);
    expect(statusLine()).toBe("");
  });

  it("says at once that the service is waking GPT-2", async () => {
    const view = mount();
    type("hello");
    await enter();
    const reply = await calls[1].stream();
    await reply.send("state", { state: "waking" });
    expect(statusLine()).toBe(WAKING);
    view.unmount();
  });

  it("says GPT-2 is writing", async () => {
    const { reply } = await asked();
    await reply.send("state", { state: "writing" });
    expect(statusLine()).toBe(WRITING);
  });

  it("says the visitor is in line", async () => {
    const { reply } = await asked();
    await reply.send("state", { state: "waiting" });
    expect(statusLine()).toBe(
      "GPT-2 is answering another visitor. You're in line.",
    );
  });

  it.each([
    ["busy", 503, "GPT-2 is busy. Try again in a minute."],
    [
      "too_many",
      429,
      "That's 30 messages this hour, the limit. Come back later.",
    ],
    [
      "daily_limit",
      503,
      "GPT-2 has answered enough for today. Come back tomorrow.",
    ],
    ["too_long", 400, "That message is too long for GPT-2. Try a shorter one."],
    ["topic", 400, "I don't let GPT-2 answer that one. Ask something else."],
  ])("says %s, and gives the text back", async (code, status, sentence) => {
    await refused(status, code);
    expect(statusLine()).toBe(sentence);
    expect(rows()).toEqual([]);
    expect(box().value).toBe("hello");
  });

  it("says GPT-2 knows nothing about me, and opens About", async () => {
    const { mocks } = await refused(400, "owner");
    expect(statusLine()).toBe(
      "GPT-2 knows nothing about me and would make it up. The About window has the facts.",
    );
    await press(screen.getByRole("button", { name: "Open About" }));
    expect(mocks.openApp.mock.calls).toStrictEqual([["about"]]);
  });

  it("keeps the box to 200 characters, and counts from 160", async () => {
    await awake();
    expect(box().maxLength).toBe(200);
    type("a".repeat(159));
    expect(document.querySelector("[data-counter]")).toBeNull();
    type("a".repeat(160));
    expect(document.querySelector("[data-counter]")!.textContent).toBe(
      "160/200",
    );
  });

  it("keeps a cut-off text, and offers to try again", async () => {
    const { reply } = await asked();
    await reply.send("text", { text: "Once upon" });
    await reply.end();
    expect(statusLine()).toBe(CUT);
    expect(rows().at(-1)).toEqual({
      from: "gpt2",
      caption: "GPT-2 · live · cut off",
      text: "Once upon",
    });
    await press(screen.getByRole("button", { name: "Try again" }));
    expect(calls[2].body).toEqual({
      messages: [{ from: "visitor", text: "hello" }],
    });
    expect(rows().map((r) => r.text)).toEqual(["hello", ""]);
    // The button that was pressed is gone, and the keyboard is on Stop.
    expect(document.activeElement).toBe(button());
  });

  it("marks a stopped text, and says nothing", async () => {
    const { reply } = await asked();
    await reply.send("text", { text: "Once upon" });
    await press(button());
    expect(calls[1].signal.aborted).toBe(true);
    expect(rows().at(-1)).toEqual({
      from: "gpt2",
      caption: "GPT-2 · live · stopped",
      text: "Once upon",
    });
    expect(statusLine()).toBe("");
  });

  it("takes a withheld text off the screen", async () => {
    const { reply, container } = await asked();
    await reply.send("text", { text: "Something shown" });
    expect(container.textContent).toContain("Something shown");
    await reply.send("done", { ...DONE, reason: "withheld" });
    expect(container.textContent).not.toContain("Something shown");
    expect(statusLine()).toBe(WITHHELD);
    expect(rows().map((r) => r.from)).toEqual(["visitor"]);
  });
});

describe("with no backend", () => {
  it("says so, turns the box off and changes the card", async () => {
    await offline();
    expect(statusLine()).toBe(OFFLINE);
    expect(screen.getByText(CARD_RECORDED)).toBeTruthy();
    expect(screen.queryByText(CARD_LIVE)).toBeNull();
    // Off, but not `disabled`, which would drop the keyboard's focus.
    expect(box().readOnly).toBe(true);
    expect(box().disabled).toBe(false);
    expect(box().getAttribute("aria-disabled")).toBe("true");
    expect(box().placeholder).toBe("GPT-2 is offline");
    expect(box().value).toBe("");
    expect(button().getAttribute("aria-disabled")).toBe("true");
  });

  it("plays a recording for a suggestion, at once and with its date", async () => {
    await offline();
    await press(suggestion());
    await press(suggestion("Hi, how are you today?"));
    expect(calls).toHaveLength(1);
    expect(rows()).toEqual([
      { from: "visitor", caption: "You", text: DRAGON },
      {
        from: "recorded",
        caption: "GPT-2 · recorded Dec 28, 2026",
        text: "Fixture reply 1.",
      },
      { from: "visitor", caption: "You", text: "Hi, how are you today?" },
      {
        from: "recorded",
        caption: "GPT-2 · recorded Dec 28, 2026",
        text: "Fixture reply 3.",
      },
    ]);
    expect(screen.getByText("4 tokens · 26 a second · 1 thread")).toBeTruthy();
    // The other recordings stay within reach, under the newest.
    const list = screen.getByRole("list", { name: "Suggestions" });
    const newest = [...document.querySelectorAll("[data-row]")].at(-1)!;
    expect(newest.compareDocumentPosition(list)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  // Its bottom would show the other suggestions, not the reply.
  it("brings the log to each recording's question", async () => {
    // jsdom lays nothing out: each question says where it is.
    const offsetTop = vi
      .spyOn(HTMLElement.prototype, "offsetTop", "get")
      .mockImplementation(function (this: HTMLElement) {
        const asked = [...document.querySelectorAll('[data-row="visitor"]')];
        return 500 * (asked.indexOf(this) + 1);
      });
    await offline();
    const scroller = document.querySelector("[data-scroller]")!;
    await press(suggestion());
    expect(scroller.scrollTop).toBe(492);
    await press(suggestion("Hi, how are you today?"));
    expect(scroller.scrollTop).toBe(992);
    offsetTop.mockRestore();
  });

  it("reads each recording to a screen reader", async () => {
    await offline();
    expect(spoken()).toBe(OFFLINE);
    await press(suggestion());
    expect(spoken()).toBe("Fixture reply 1.");
  });

  it("comes about when a message finds no service", async () => {
    await refused(503, "unavailable");
    expect(statusLine()).toBe(OFFLINE);
    expect(rows()).toEqual([]);
    // The message is kept, but the box shows that it is off.
    expect(box().value).toBe("");
  });
});

describe("a reply", () => {
  it("grows under captions, and ends with what was measured", async () => {
    const { reply } = await asked();
    expect(rows()).toEqual([
      { from: "visitor", caption: "You", text: "hello" },
      { from: "gpt2", caption: "GPT-2 · live", text: "" },
    ]);
    await reply.send("text", { text: "Hi" });
    await reply.send("text", { text: " there." });
    expect(rows()[1].text).toBe("Hi there.");
    expect(screen.queryByText(/a second/)).toBeNull();
    await reply.send("done", DONE);
    expect(screen.getByText("21 tokens · 27 a second · 1 thread")).toBeTruthy();
    expect(statusLine()).toBe("");
  });

  // GPT-2's rows hold only what the service sent.
  it("never puts a sentence of the window's in a GPT-2 row", async () => {
    const { reply } = await asked();
    await reply.send("state", { state: "waiting" });
    expect(rows()[1].text).toBe("");
    await reply.send("state", { state: "writing" });
    expect(rows()[1].text).toBe("");
  });

  it.each([
    ["never", true],
    ["always", false],
  ] as const)("with reduced motion %s, blinks: %s", async (mode, blinks) => {
    await awake({ reducedMotion: mode });
    type("hello");
    await enter();
    const caret = document.querySelector("[data-caret]")!;
    expect(caret.className.includes("animate")).toBe(blinks);
  });

  it("is told to a screen reader as writing, then whole, once", async () => {
    const { reply } = await asked();
    await reply.send("text", { text: "Hi" });
    expect(spoken()).toBe(WRITING);
    // The status line shows the same words, and must not say them too.
    expect(statusLine()).toBe(WRITING);
    expect(
      document.querySelectorAll("[role='status'], [aria-live]"),
    ).toHaveLength(1);
    await reply.send("text", { text: " there." });
    expect(spoken()).toBe(WRITING);
    await reply.send("done", DONE);
    expect(spoken()).toBe("Hi there.");
    expect(document.querySelectorAll("[role='status']")).toHaveLength(1);
  });
});

describe("the box and its button", () => {
  it("sends on Enter, but not while composing", async () => {
    await awake();
    type("hello");
    await enter({ isComposing: true });
    expect(calls).toHaveLength(1);
    await enter();
    expect(calls).toHaveLength(2);
    expect(box().value).toBe("");
  });

  it("is Stop while a reply is written, and Enter does nothing", async () => {
    const send = await asked();
    expect(button().textContent).toBe("Stop");
    expect(button().getAttribute("aria-disabled")).toBe("false");
    expect(suggestion().getAttribute("aria-disabled")).toBe("true");
    type("next");
    await enter();
    await press(suggestion());
    expect(calls).toHaveLength(2);
    expect(box().value).toBe("next");
    await send.reply.send("done", DONE);
    expect(suggestion().getAttribute("aria-disabled")).toBe("false");
  });

  it("is the same button after it changes", async () => {
    await awake();
    type("hello");
    const before = button();
    await press(before);
    expect(button()).toBe(before);
    expect(before.textContent).toBe("Stop");
  });

  // A press meant for Stop, as the reply ends, must not send the next message.
  it.each(["done", "a cut"])(
    "ignores a press for 500 ms after %s",
    async (how) => {
      const { reply } = await asked();
      type("half typed");
      if (how === "done") await reply.send("done", DONE);
      else await reply.end();
      await press(button());
      await pass(499);
      await press(button());
      expect(calls).toHaveLength(2);
      expect(box().value).toBe("half typed");
      await pass(1);
      await press(button());
      expect(calls).toHaveLength(3);
    },
  );

  it("still sends on Enter in that time", async () => {
    const { reply } = await asked();
    type("half typed");
    await reply.send("done", DONE);
    await enter();
    expect(calls).toHaveLength(3);
    // And the new reply can be stopped at once.
    await press(button());
    expect(calls[2].signal.aborted).toBe(true);
  });

  it("ignores the second click of a double one", async () => {
    await awake();
    type("hello");
    await press(button());
    fireEvent.click(button(), { detail: 2 });
    await pass();
    expect(calls[1].signal.aborted).toBe(false);
    expect(button().textContent).toBe("Stop");
    fireEvent.click(button(), { detail: 1 });
    await pass();
    expect(calls[1].signal.aborted).toBe(true);
  });

  // Enter held on the button would press it again and again.
  it("takes no press from a key held down", async () => {
    await asked();
    const held = fireEvent.keyDown(button(), { key: "Enter", repeat: true });
    const first = fireEvent.keyDown(button(), { key: "Enter" });
    expect([held, first]).toEqual([false, true]);
  });

  it("keeps the keyboard on a suggestion that finds no service", async () => {
    const { reply } = await asked();
    await reply.send("done", DONE);
    suggestion().focus();
    await press(suggestion());
    await calls[2].answer("", { status: 405 });
    expect(statusLine()).toBe(OFFLINE);
    expect(document.activeElement).toBe(suggestion());
  });

  it("sends at once after the visitor's own Stop", async () => {
    await asked();
    await press(button());
    type("next");
    await press(button());
    expect(calls).toHaveLength(3);
  });

  it("stops on Escape, which is otherwise left to the OS", async () => {
    const view = await awake();
    expect(view.escape()).toBeNull();
    type("hello");
    await enter();
    act(() => view.escape()!());
    await pass();
    expect(calls[1].signal.aborted).toBe(true);
    expect(view.escape()).toBeNull();
  });

  it.each([
    ["a laptop", false, true],
    ["a phone", true, false],
  ])("on %s takes the focus on open: %s", async (_, phone, focused) => {
    vi.stubGlobal("matchMedia", () => ({ matches: phone }));
    await awake();
    expect(document.activeElement === box()).toBe(focused);
  });
});

describe("How I made it fast", () => {
  const speed = () =>
    screen.queryByRole("button", { name: "How I made it fast" });
  const card = () =>
    screen.queryByRole("heading", {
      name: "I made my GPT-2 program about 20x faster.",
    });

  it("waits for a reply", async () => {
    const { reply } = await asked();
    expect(speed()).toBeNull();
    await reply.send("text", { text: "Hi" });
    expect(speed()).toBeNull();
    await reply.send("done", DONE);
    expect(speed()!.closest("[data-row]")!.textContent).toContain("Hi");
  });

  it("adds its card once, at the end, and takes the focus there", async () => {
    const { reply } = await asked();
    await reply.send("done", { ...DONE, reason: "length" });
    type("again");
    await enter();
    const second = await calls[2].stream();
    await second.send("done", DONE);
    expect(screen.getAllByRole("button", { name: /How I made/ })).toHaveLength(
      1,
    );
    await press(speed()!);
    expect(card()).toBeTruthy();
    expect(speed()).toBeNull();
    const log = screen.getByRole("list", { name: "Conversation" });
    const added = card()!.closest("li")!;
    expect(log.lastElementChild).toBe(added);
    expect(added.textContent).toMatch(/^From Beself/);
    expect(document.activeElement).toBe(added);

    // Later messages go after it, and it stays where it is.
    type("more");
    await enter();
    const third = await calls[3].stream();
    await third.send("done", DONE);
    expect(speed()).toBeNull();
    expect(log.lastElementChild).not.toBe(added);
    expect(screen.getAllByRole("heading", { name: /20x faster/ })).toHaveLength(
      1,
    );
    expect(card()!.closest("li")).toBe(added);
  });

  it("is under a recorded reply too", async () => {
    await offline();
    expect(speed()).toBeNull();
    await press(suggestion());
    await press(speed()!);
    expect(card()).toBeTruthy();
  });
});

describe("closing the window", () => {
  it("aborts the reply", async () => {
    const view = await asked();
    view.unmount();
    expect(calls[1].signal.aborted).toBe(true);
  });
});
