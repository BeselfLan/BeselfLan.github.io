// @vitest-environment node
import { describe, expect, it } from "vitest";
import { getApp } from "./registry";

// What each app's link means (D16), pinned through the registry with literal
// values, so that a change to how links are read or written shows up here.

const linkOf = (id: string) => {
  const link = getApp(id)?.deepLink;
  if (!link) throw new Error(`no link for ${id}`);
  return link;
};

const parse = (id: string, query: string) =>
  linkOf(id).parse(new URLSearchParams(query)) as Record<string, string>;

const at64 = "a".repeat(64);

type Row = [app: string, query: string, args: Record<string, string>];

const good: Row[] = [
  ["projects", "item=tetris-asm", { item: "tetris-asm" }],
  ["projects", "filter=hackathon", { filter: "hackathon" }],
  [
    "projects",
    "filter=volunteer&item=pong",
    { item: "pong", filter: "volunteer" },
  ],
  ["projects", `item=${at64}`, { item: at64 }],
  ["skills", "app=skills&item=python", { item: "python" }],
  ["skills", "tab=all", { tab: "all" }],
  ["skills", "tab=tool", { tab: "tool" }],
  ["skills", "tab=tool&item=git", { item: "git", tab: "tool" }],
  ["skills", `item=${at64}`, { item: at64 }],
  ["browser", "site=trivia-knockouts", { site: "trivia-knockouts" }],
  ["browser", `site=${at64}`, { site: at64 }],
  ["hello", "name=Ann", { name: "Ann" }],
  ["hello", "name=%20", { name: " " }],
  ["hello", `name=${"a".repeat(10_000)}`, { name: "a".repeat(10_000) }],
];

/** Values that no parameter takes: an id, a filter or a tab. */
const rejected = [
  "",
  "Python",
  "a-",
  "-a",
  "a--b",
  "a b",
  "bogus!",
  "a".repeat(65),
  "a".repeat(10_000),
  "../x",
  "%00",
  "python%0A",
  "__proto__",
  "https://example.com",
  "//x",
];

/** Each app's parameters that check what they take. */
const checked: [app: string, param: string][] = [
  ["projects", "item"],
  ["projects", "filter"],
  ["skills", "item"],
  ["skills", "tab"],
  ["browser", "site"],
];

const bad: Row[] = [
  ["projects", "", {}],
  ["skills", "boot=full&app=skills&x=1", {}],
  ["browser", "app=browser", {}],
  ["projects", "filter=Hackathon", {}],
  ["projects", "filter=bogus", {}],
  ["skills", "tab=practice", {}],
  ["skills", "tab=bogus", {}],
  // Another app's parameter.
  ["projects", "tab=tool&site=pong&name=Ann", {}],
  ["skills", "filter=hackathon&site=pong&name=Ann", {}],
  ["browser", "item=pong&filter=all&tab=all", {}],
  ["hello", "item=pong", {}],
  // `get` reads the first of a repeated parameter, so a bad first one drops it.
  ["projects", "item=Pong&item=pong", {}],
  ["projects", "filter=bogus&filter=all", {}],
  ["skills", "item=Git&item=git", {}],
  ["skills", "tab=bogus&tab=tool", {}],
  ["browser", "site=A&site=pong", {}],
  ["hello", "name=&name=Ann", {}],
  // One bad parameter does not take the good one with it.
  ["projects", "item=pong&filter=Featured", { item: "pong" }],
  ["projects", "item=Pong&filter=all", { filter: "all" }],
  ["skills", "item=git&tab=Tools", { item: "git" }],
  ["skills", "item=Git&tab=tool", { tab: "tool" }],
  ["hello", "name=", {}],
];

describe("parse", () => {
  it.each([...good, ...bad])("%s ?%s", (app, query, expected) => {
    const args = parse(app, query);
    expect(args).not.toBeNull();
    expect(args).toStrictEqual(expected);
    expect(Object.keys(args)).toStrictEqual(Object.keys(expected));
  });

  it.each(checked)("%s drops an absurd %s", (app, param) => {
    for (const value of rejected) {
      const written = parse(app, `${param}=${value}`);
      expect(written, value.slice(0, 80)).toStrictEqual({});
      const escaped = new URLSearchParams({ [param]: value });
      expect(linkOf(app).parse(escaped), value.slice(0, 80)).toStrictEqual({});
    }
  });
});

it("parses what it formats back to the same args", () => {
  for (const [app, query] of [...good, ...bad]) {
    const args = parse(app, query);
    const back = new URLSearchParams(linkOf(app).format(args));
    expect(linkOf(app).parse(back), query.slice(0, 80)).toStrictEqual(args);
  }
});

describe("format", () => {
  it.each<[string, Record<string, unknown>, Record<string, string>]>([
    ["projects", {}, {}],
    ["projects", { item: "pong" }, { item: "pong" }],
    ["projects", { filter: "all" }, { filter: "all" }],
    ["projects", { item: "x", filter: "all" }, { item: "x", filter: "all" }],
    ["projects", { item: undefined, filter: undefined }, {}],
    ["projects", { item: "", filter: "" }, {}],
    ["projects", { other: "x" }, {}],
    ["skills", {}, {}],
    ["skills", { item: "git", tab: "tool" }, { item: "git", tab: "tool" }],
    ["skills", { item: undefined, tab: undefined }, {}],
    ["skills", { item: "", tab: "" }, {}],
    ["browser", {}, {}],
    ["browser", { site: "pong" }, { site: "pong" }],
    ["browser", { site: "" }, {}],
    ["hello", {}, {}],
    ["hello", { name: "Ann Lee" }, { name: "Ann Lee" }],
    ["hello", { name: "" }, {}],
  ])("%s writes %j", (app, args, expected) => {
    // Args are frozen in the store.
    expect(linkOf(app).format(Object.freeze(args))).toStrictEqual(expected);
  });

  it("writes the parameters in the order of the address bar", () => {
    const projects = linkOf("projects").format({ filter: "all", item: "pong" });
    expect(Object.keys(projects)).toStrictEqual(["item", "filter"]);
    const skills = linkOf("skills").format({ tab: "tool", item: "git" });
    expect(Object.keys(skills)).toStrictEqual(["item", "tab"]);
  });
});
