// The reply's text/event-stream, as the contract describes it.
import type { Response } from "express";
import { LIMITS, type ChatEvents } from "../../../packages/content/src/gpt2.ts";

export interface EventStream {
  send<Name extends keyof ChatEvents>(name: Name, data: ChatEvents[Name]): void;
  /** Without a `done` sent before, the window takes the reply for cut off. */
  end(): void;
}

export function eventStream(res: Response): EventStream {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    // No proxy on the way stores it, compresses it or holds it back. Nothing
    // here buffers, so each write leaves at once.
    "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  const write = (text: string) => {
    if (res.closed) return;
    res.write(text);
    // The heartbeat counts from the last thing sent.
    beat.refresh();
  };
  // Keeps proxies, and the window, from taking a quiet wait for a dead line.
  const beat: NodeJS.Timeout = setTimeout(
    () => write(":\n\n"),
    LIMITS.heartbeatMs,
  );
  return {
    send: (name, data) =>
      write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`),
    end() {
      clearTimeout(beat);
      res.end();
    },
  };
}
