// The service as built, run by plain node: it starts, answers, and ends on
// SIGTERM with its child.
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { CHAT } from "./build.ts";
import { post, until } from "./http.ts";
import { randomWeights, scratch } from "./support.ts";

const root = join(import.meta.dirname, "..");
const tsc = join(root, "../../node_modules/typescript/bin/tsc");
const dir = scratch();

// Asks the OS for a free port instead of binding a fixed one.
const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

describe("the built service", () => {
  it(
    "answers, and ends on SIGTERM with one writing and one waiting",
    { timeout: 60_000 },
    async () => {
      execFileSync(process.execPath, [tsc, "-p", "tsconfig.build.json"], {
        cwd: root,
      });
      const port = await freePort();
      const service = spawn(
        process.execPath,
        [join(root, "dist/apps/gpt2/src/index.js")],
        {
          env: {
            ...process.env,
            PORT: String(port),
            GPT2_WEIGHTS: randomWeights(dir),
            GPT2_PROGRAM: CHAT,
          },
        },
      );
      // Not in a finally: a test that runs out of time never gets there.
      onTestFinished(() => void service.kill("SIGKILL"));
      let out = "";
      service.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
      service.stderr.on("data", (chunk: Buffer) => (out += chunk.toString()));
      const exit = new Promise((resolve) =>
        service.on("exit", (code, signal) => resolve([code, signal])),
      );
      await until(() => out.includes("listening"));
      const url = `http://127.0.0.1:${port}`;
      const woken = await post(`${url}/api/gpt2/wake`, "").done;
      expect(woken.body).toBe('{"state":"ready"}');
      // ps lists the program while the service holds it.
      const child = Number(
        execFileSync("ps", ["-o", "pid=", "--ppid", String(service.pid)], {
          encoding: "utf8",
        }),
      );
      onTestFinished(() => {
        try {
          process.kill(child, "SIGKILL");
        } catch {
          // Gone, as it should be.
        }
      });
      const chatting = (text: string) =>
        post(
          `${url}/api/gpt2/chat`,
          JSON.stringify({ messages: [{ from: "visitor", text }] }),
        );
      // Frozen, so that the reply is not over before the next one waits.
      process.kill(child, "SIGSTOP");
      const first = chatting("hi");
      await until(() => first.body().includes("writing"));
      // The next in line must not start the program again.
      const next = chatting("ho");
      await until(() => next.body().includes("waiting"));
      process.kill(child, "SIGCONT");
      const sent = performance.now();
      service.kill("SIGTERM");
      expect(await exit).toEqual([0, null]);
      expect(performance.now() - sent).toBeLessThan(5_000);
      expect(() => process.kill(child, 0)).toThrow("ESRCH");
      // A reply that was cut off is no failure of GPT-2's.
      await until(() => out.match(/"ended"/g)?.length === 2);
      expect(out.match(/"ended":"left"/g)).toHaveLength(2);
    },
  );
});
