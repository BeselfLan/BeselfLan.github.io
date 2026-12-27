// The window's recorded answers, for when there is no service: the three
// suggestions, answered by the same code as a visitor's messages, filter
// included. Prints the JSON of apps/web/src/apps/gpt2-chat/recordings.json.
//   GPT2_PROGRAM=... GPT2_WEIGHTS=... npm run -s record -w apps/gpt2 -- --seed 1
import { parseArgs } from "node:util";
import {
  SUGGESTIONS,
  type Recordings,
} from "../../../packages/content/src/gpt2.ts";
import { Model } from "../src/model.ts";
import { reply } from "../src/reply.ts";

const { values } = parseArgs({ options: { seed: { type: "string" } } });
const seed = Number(values.seed);
const { GPT2_PROGRAM: program, GPT2_WEIGHTS: weights } = process.env;
if (!Number.isInteger(seed) || !program || !weights) {
  console.error("usage: GPT2_PROGRAM and GPT2_WEIGHTS set, and --seed <n>");
  process.exit(1);
}

const model = new Model({ program, weights, seed });
const recordings: Recordings = {
  date: new Date().toISOString().slice(0, 10),
  seed,
  replies: [],
};
try {
  // Loaded first, so that the reading is not part of any speed.
  await model.wake();
  for (const question of SUGGESTIONS) {
    let text = "";
    const { reason, ...done } = await reply(
      model,
      [{ from: "visitor", text: question }],
      { send: (piece) => (text += piece) },
    );
    // For whoever picks the run: a reply that was cut reads unfinished.
    console.error(`seed ${seed}: ${reason}`);
    if (reason === "withheld") {
      throw new Error(`seed ${seed} has a withheld reply: take another`);
    }
    recordings.replies.push({ question, text, ...done });
  }
  console.log(JSON.stringify(recordings, null, 2));
} finally {
  await model.stop();
}
