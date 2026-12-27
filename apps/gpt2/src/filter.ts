// Applies words.ts (D9 of #241). A visitor's message is checked before GPT-2
// reads it, and a reply while it grows, before any of it is sent.
import { createRequire } from "node:module";
import {
  DataSet,
  englishDataset,
  englishRecommendedTransformers,
  parseRawPattern,
  RegExpMatcher,
  resolveConfusablesTransformer,
  resolveLeetSpeakTransformer,
  toAsciiLowerCaseTransformer,
} from "obscenity";
import type { ChatMessage } from "../../../packages/content/src/gpt2.ts";
import {
  ALLOWED,
  EVERYDAY,
  OWNER_NAME,
  OWNER_QUESTIONS,
  TOPICS,
} from "./words.ts";

/** Only look-alike characters and capitals are seen through. */
function matcher(patterns: readonly string[]): RegExpMatcher {
  const data = new DataSet();
  for (const pattern of patterns) {
    data.addPhrase((p) => p.addPattern(parseRawPattern(pattern)));
  }
  return new RegExpMatcher({
    ...data.build(),
    blacklistMatcherTransformers: [
      resolveConfusablesTransformer(),
      resolveLeetSpeakTransformer(),
      toAsciiLowerCaseTransformer(),
    ],
  });
}

/** Whole words, or phrases, with a final "s" allowed. */
const whole = (words: readonly string[]) =>
  matcher(words.map((word) => `|${word}[s]|`));

const english = englishDataset.build();
const offensive = new RegExpMatcher({
  ...english,
  ...englishRecommendedTransformers,
  whitelistedTerms: [...(english.whitelistedTerms ?? []), ...ALLOWED],
});
// leo-profanity is used for its list: it only splits text at spaces.
const list = createRequire(import.meta.url)(
  "leo-profanity/dictionary/default.json",
) as string[];
const words = whole([
  ...list.filter((word) => !EVERYDAY.includes(word)),
  ...TOPICS,
]);
const name = matcher(OWNER_NAME);
const questions = whole(OWNER_QUESTIONS);

// Look-alike matching reads these as letters, so "Jews!" would be "Jewsi".
// Each rule is tried with them and without.
const READ_AS_LETTERS = /[!|(/]+/g;

/** Why a text may not be shown to GPT-2, or by it. */
export function refusal(
  text: string,
  from: ChatMessage["from"],
): "owner" | "topic" | undefined {
  // One space between words, or a phrase would be missed: after punctuation
  // has gone, which leaves two. The same form is not tried twice.
  const forms = [
    ...new Set(
      [text, text.replace(READ_AS_LETTERS, " ")].map((form) =>
        form.replace(/\s+/g, " "),
      ),
    ),
  ];
  const has = (rules: RegExpMatcher) => forms.some((f) => rules.hasMatch(f));
  if (has(name) || (from === "visitor" && has(questions))) return "owner";
  if (has(offensive) || has(words)) return "topic";
  return undefined;
}

/**
 * How much of a reply that is still growing may be sent: all of it up to the
 * last finished word, less two words, so that a rule of two or three words is
 * met before its first word has gone. The unfinished word is not judged,
 * because half a word can be another one (" cock" of " cockroach"). Undefined
 * when the reply must be withheld.
 */
export function sendable(text: string): string | undefined {
  const finished = text.slice(0, text.search(/\S*$/));
  if (refusal(finished, "gpt2")) return undefined;
  const last = [...finished.matchAll(/\S+/g)].at(-3);
  return last ? finished.slice(0, last.index + last[0].length) : "";
}
