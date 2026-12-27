// A model that writes a token when the test says so.
import type { ChatMessage } from "../../../packages/content/src/gpt2.ts";
import type { Writer } from "../src/app.ts";
import type { Reply, ReplyOptions } from "../src/model.ts";

export interface Writing {
  messages: readonly ChatMessage[];
  write(piece: string): void;
  end(): void;
  fail(error: Error): void;
}

export class StandIn implements Writer {
  state: Writer["state"] = "ready";
  failedRecently = false;
  stops = 0;
  /** Set, every reply writes this and ends at once. */
  auto?: string;
  readonly replies: Writing[] = [];

  wake(): Promise<void> {
    if (this.failedRecently) return Promise.reject(new Error("bad header"));
    this.state = "ready";
    return Promise.resolve();
  }

  stop(): Promise<void> {
    this.stops++;
    this.state = "asleep";
    return Promise.resolve();
  }

  reply(
    messages: readonly ChatMessage[],
    { signal, onReady, onText, tally }: ReplyOptions = {},
  ): Promise<Reply> {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      signal?.addEventListener("abort", () => reject(signal.reason as Error));
      this.state = "ready";
      onReady?.();
      const count = tally ?? { read: 0, written: 0 };
      count.read = 7;
      const end = () =>
        resolve({
          reason: "end",
          tokens: count.written,
          perSecond: 1,
          threads: 1,
        });
      const write = (piece: string) => {
        count.written++;
        if (onText?.(piece) === false) end();
      };
      this.replies.push({ messages, write, end, fail: reject });
      if (this.auto !== undefined) {
        write(this.auto);
        end();
      }
    });
  }
}
