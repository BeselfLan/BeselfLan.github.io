// The one place that starts Docker, and the clean-up that goes with it.
import { execFileSync } from "node:child_process";
import { constants } from "node:os";

export const docker = (args: string[], env = process.env): string => {
  const options = {
    env,
    encoding: "utf8" as const,
    stdio: ["ignore" as const, "pipe" as const, "pipe" as const],
    // Its own process group, so that Ctrl+C does not stop Docker's client half
    // way. Node's handler waits until the call has returned, and the clean-up
    // then finds what was made.
    detached: true,
  };
  return execFileSync("docker", args, options).trim();
};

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
