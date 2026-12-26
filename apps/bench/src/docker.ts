// The one place that starts Docker, and the clean-up that goes with it.
import { execFileSync } from "node:child_process";
import { constants } from "node:os";

export const docker = (args: string[]): string =>
  execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

/**
 * Runs `cleanup` once: when the returned function is called, or when the
 * process ends first, Ctrl+C included. It must be synchronous.
 */
export function onExit(cleanup: () => void): () => void {
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    process.off("exit", run);
    for (const name of signals) process.off(name, stop);
    cleanup();
  };
  const stop = (name: NodeJS.Signals) => {
    run();
    process.exit(128 + constants.signals[name]);
  };
  process.on("exit", run);
  for (const name of signals) process.on(name, stop);
  return run;
}
