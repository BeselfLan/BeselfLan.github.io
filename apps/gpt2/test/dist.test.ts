// The service as built, run by plain node: it starts, answers, and ends on
// SIGTERM with its child.
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
    "answers, and ends on SIGTERM in the middle of a reply",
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
      let out = "";
      service.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
      service.stderr.on("data", (chunk: Buffer) => (out += chunk.toString()));
      const exit = new Promise((resolve) =>
        service.on("exit", (code, signal) => resolve([code, signal])),
      );
      try {
        await until(() => out.includes("listening"));
        const url = `http://127.0.0.1:${port}`;
        const woken = await post(`${url}/api/gpt2/wake`, "").done;
        expect(woken.body).toBe('{"state":"ready"}');
        // pgrep lists the program while the service holds it.
        const children = () =>
          execFileSync("ps", ["-o", "pid=", "--ppid", String(service.pid)], {
            encoding: "utf8",
          });
        const child = Number(children());
        const visit = post(
          `${url}/api/gpt2/chat`,
          '{"messages":[{"from":"visitor","text":"hi"}]}',
        );
        await until(() => visit.body().includes("writing"));
        const sent = performance.now();
        service.kill("SIGTERM");
        expect(await exit).toEqual([0, null]);
        expect(performance.now() - sent).toBeLessThan(5_000);
        expect(() => process.kill(child, 0)).toThrow("ESRCH");
        // The reply that was cut off is no failure of GPT-2's.
        await until(() => out.includes('"ended"'));
        expect(out).toContain('"ended":"left"');
      } finally {
        service.kill("SIGKILL");
      }
    },
  );
});
