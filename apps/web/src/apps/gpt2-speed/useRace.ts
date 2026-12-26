// The window's side of the race: it starts a worker on a press, takes its
// reports, and ends it when the race is over, the page is hidden, the worker
// fails or the window closes.
import { useCallback, useEffect, useRef, useState } from "react";
import type { AppApi } from "@/os/apps/types";
import type { RaceReport } from "./race";

export type RaceState =
  | { status: "idle" | "hidden" | "failed" }
  | { status: "running"; report: RaceReport | null }
  | { status: "done"; report: Extract<RaceReport, { kind: "done" }> };

export function useRace(api: Pick<AppApi, "subscribeVisible">) {
  const [state, setState] = useState<RaceState>({ status: "idle" });
  // Ends the race that is running, or null when none is.
  const end = useRef<(() => void) | null>(null);

  const stop = useCallback(() => {
    end.current?.();
    end.current = null;
  }, []);

  useEffect(() => stop, [stop]);

  const start = useCallback(() => {
    if (end.current) return;
    let worker: Worker;
    try {
      // Written as one expression with a literal path: the build looks for it.
      // The worker then loads from this site's own address, which the live
      // Content-Security-Policy allows.
      worker = new Worker(new URL("./race.worker.ts", import.meta.url));
    } catch {
      setState({ status: "failed" });
      return;
    }
    // Not visible is a hidden page or a closing window: a window here cannot be
    // minimised. Both end the race, and only the first has anything to say.
    const unsubscribe = api.subscribeVisible((visible) => {
      if (visible || end.current !== mine) return;
      stop();
      if (document.visibilityState === "hidden") {
        setState({ status: "hidden" });
      }
    });
    const mine = () => {
      worker.terminate();
      unsubscribe();
    };
    end.current = mine;
    // A message that was already on its way from an ended worker is dropped.
    worker.onmessage = ({ data }: MessageEvent<RaceReport>) => {
      if (end.current !== mine) return;
      if (data.kind === "done") {
        stop();
        setState({ status: "done", report: data });
      } else {
        setState({ status: "running", report: data });
      }
    };
    worker.onerror = () => {
      if (end.current !== mine) return;
      stop();
      setState({ status: "failed" });
    };
    setState({ status: "running", report: null });
  }, [api, stop]);

  return { state, start };
}
