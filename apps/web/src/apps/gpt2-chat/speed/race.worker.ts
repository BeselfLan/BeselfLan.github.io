// The race's own thread, so the page stays smooth. useRace.ts makes one per
// race and ends it with terminate().
import { runRace } from "./race";

runRace({
  now: () => performance.now(),
  // Chromium stops a busy worker up to 2 s late, and an idle one at once. So
  // closing the window ends the race within about one turn.
  pause: () => new Promise((resolve) => setTimeout(resolve, 0)),
  report: (report) => self.postMessage(report),
}).catch((error: unknown) => {
  // A rejected promise does not reach the page's `error` event. A throw does.
  setTimeout(() => {
    throw error;
  });
});
