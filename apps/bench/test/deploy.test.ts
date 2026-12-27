import { describe, expect, it } from "vitest";
import { claim, deployTable, mark, remove, ships } from "../src/deploy.ts";

/** A Docker that has `has` under each kind of list, and notes every call. */
const fake = (has: Record<string, string> = {}) => {
  const calls: string[] = [];
  const run = (args: string[]) => {
    calls.push(args.join(" "));
    return has[args[0]] ?? "";
  };
  return { calls, run };
};
const OURS = "--filter label=com.docker.compose.project=beselfos-bench";

describe("the change that is built", () => {
  it("puts the value into the signature, and stops without its marker", () => {
    expect(mark('<div data-signature="">', "v1")).toBe(
      '<div data-signature="v1">',
    );
    expect(() => mark("<div>", "v1")).toThrow('no data-signature=""');
  });

  it("is looked for in the page, then in its scripts", async () => {
    const site: Record<string, string> = {
      "http://x/": '<script src="/a.js" async=""></script>',
      "http://x/a.js": '"data-signature":"v2"',
    };
    const get = async (url: string) => site[url];
    expect(await ships("http://x/", "v2", get)).toBe(true);
    expect(await ships("http://x/", "v3", get)).toBe(false);
  });
});

describe("the project of its own", () => {
  it.each([
    ["ps", "docker rm -f -v a b"],
    ["network", "docker network rm a b"],
    ["volume", "docker volume rm a b"],
  ])("is refused when `%s` lists something", (kind, command) => {
    const { calls, run } = fake({ [kind]: "a\nb" });
    expect(() => claim(run)).toThrow(command);
    expect(calls).toHaveLength(3);
    for (const call of calls) expect(call).toContain(OURS);
  });

  it("is claimed by a name, under the project's label", () => {
    const { calls, run } = fake();
    claim(run);
    expect(calls[3]).toBe(
      "create --name beselfos-bench-deploy --label com.docker.compose.project=beselfos-bench caddy:2-alpine",
    );
  });

  it("loses only what its label lists", () => {
    const { calls, run } = fake({ ps: "c", network: "n", images: "i\ni" });
    remove(run);
    const lists = calls.filter((call) => call.includes("--filter"));
    for (const call of lists) expect(call).toContain(OURS);
    expect(calls.filter((call) => !lists.includes(call))).toEqual([
      "rm -f -v c",
      "network rm n",
      "rmi i",
    ]);
  });
});

it("sets the first deploy apart from the later ones", () => {
  const of = (ms: number) => ({ build: ms, swap: 100, deploy: ms + 100 });
  expect(deployTable([of(9000), of(2000), of(3000), of(2100)])).toBe(
    [
      "| Figure | First deploy | Later, 3 rounds |",
      "| --- | --- | --- |",
      "| Build | 9,000 | 2,100 (2,000–3,000, noisy) |",
      "| Swap, up to the answer with the change | 100 | 100 (100–100) |",
      "| Whole deploy | 9,100 | 2,200 (2,100–3,100, noisy) |",
    ].join("\n"),
  );
});
