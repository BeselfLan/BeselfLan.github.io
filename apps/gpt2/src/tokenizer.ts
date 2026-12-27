// GPT-2's byte-pair tokenizer, the same ids as tiktoken's "gpt2". Nothing is
// cached: the words are what visitors write, which is kept nowhere (D10).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface Tokenizer {
  /** The id of <|endoftext|>, which GPT-2 writes when it has finished. */
  readonly end: number;
  encode(text: string): number[];
  /** A token's UTF-8 bytes, which may be part of a character. */
  bytes(id: number): Uint8Array;
  decode(ids: readonly number[]): string;
}

// GPT-2's way of cutting text into words before any pair is merged.
const WORDS =
  /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\p{White_Space}\p{L}\p{N}]+|\p{White_Space}+(?!\P{White_Space})|\p{White_Space}+/gu;

/** vocab.json writes every byte as a character that can be seen. */
function byteCharacters(): string[] {
  const visible = (b: number) => (b > 32 && b < 127) || (b > 160 && b !== 173);
  let next = 256;
  return Array.from({ length: 256 }, (_, b) =>
    String.fromCharCode(visible(b) ? b : next++),
  );
}

/**
 * The nearest tokenizer/ above this file: beside src/ in the repo, and above
 * dist/ once built.
 */
function findFiles(from: string): string {
  for (let dir = from; ; dir = dirname(dir)) {
    const files = join(dir, "tokenizer");
    if (existsSync(join(files, "vocab.json"))) return files;
    if (dirname(dir) === dir) throw new Error(`no tokenizer/ above ${from}`);
  }
}

export function loadTokenizer(dir = findFiles(import.meta.dirname)): Tokenizer {
  const read = (name: string) => readFileSync(join(dir, name), "utf8");
  const ids = new Map(
    Object.entries(JSON.parse(read("vocab.json")) as Record<string, number>),
  );
  // One pair a line, the first to be merged first, under a version line.
  const ranks = new Map(
    read("merges.txt")
      .split("\n")
      .slice(1)
      .filter(Boolean)
      .map((pair, rank) => [pair, rank]),
  );
  const characters = byteCharacters();
  const byteOf = new Map(characters.map((c, b) => [c, b]));
  const words: string[] = [];
  for (const [word, id] of ids) words[id] = word;

  const idOf = (part: string): number => {
    const id = ids.get(part);
    if (id === undefined) throw new Error("a token is not in vocab.json");
    return id;
  };

  function merge(parts: string[]): string[] {
    for (;;) {
      let best = Infinity;
      let at = -1;
      for (let i = 0; i + 1 < parts.length; i++) {
        const rank = ranks.get(`${parts[i]} ${parts[i + 1]}`);
        if (rank !== undefined && rank < best) {
          best = rank;
          at = i;
        }
      }
      if (at < 0) return parts;
      const [left, right] = [parts[at], parts[at + 1]];
      const merged: string[] = [];
      for (let i = 0; i < parts.length; i++) {
        if (parts[i] === left && parts[i + 1] === right) {
          merged.push(left + right);
          i++;
        } else {
          merged.push(parts[i]!);
        }
      }
      parts = merged;
    }
  }

  const encoder = new TextEncoder();
  const bytes = (id: number): Uint8Array =>
    Uint8Array.from(words[id] ?? "", (c) => byteOf.get(c)!);

  return {
    end: idOf("<|endoftext|>"),
    encode: (text) =>
      (text.match(WORDS) ?? []).flatMap((word) =>
        merge(Array.from(encoder.encode(word), (b) => characters[b]!)).map(
          idOf,
        ),
      ),
    bytes,
    decode: (list) =>
      new TextDecoder().decode(
        Uint8Array.from(list.flatMap((id) => [...bytes(id)])),
      ),
  };
}
