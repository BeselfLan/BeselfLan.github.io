// A reply as a visitor gets it: the model's, with D9 applied. The service and
// scripts/record.ts both write through this.
import type {
  ChatDone,
  ChatMessage,
} from "../../../packages/content/src/gpt2.ts";
import { refusal, sendable } from "./filter.ts";
import type { Model, ReplyOptions } from "./model.ts";

export async function reply(
  model: Pick<Model, "reply">,
  messages: readonly ChatMessage[],
  // `send` gets the text that may be shown, piece by piece.
  { send, ...options }: Omit<ReplyOptions, "onText"> & { send: Send },
): Promise<ChatDone> {
  let text = "";
  let sent = 0;
  let withheld = false;
  const upTo = (shown: string) => {
    if (shown.length <= sent) return;
    send(shown.slice(sent));
    sent = shown.length;
  };
  const done = await model.reply(messages, {
    ...options,
    onText: (piece) => {
      text += piece;
      const shown = sendable(text);
      if (shown !== undefined) return upTo(shown);
      withheld = true;
      return false;
    },
  });
  // A reply with no text is withheld too.
  if (withheld || !text || refusal(text, "gpt2")) {
    return { ...done, reason: "withheld" };
  }
  upTo(text);
  return done;
}

type Send = (piece: string) => void;
