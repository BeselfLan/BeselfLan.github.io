// The converter on a made-up safetensors file, and, where the real weights are
// (GPT2_WEIGHTS), that the program writes the owner's README with them.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { convert, sha256, tensorNames, WEIGHTS } from "../scripts/weights.ts";
import { Program } from "../src/program.ts";
import { CHAT } from "./build.ts";
import { scratch, tokenizer } from "./support.ts";

const dir = scratch();
const shape = {
  positions: 4,
  vocabulary: 5,
  layers: 2,
  heads: 1,
  width: 2,
};

/** Each tensor holds its own number twice, and the file lists them backwards. */
function safetensors(path: string, names: string[], dtype = "F32"): void {
  const header: Record<string, unknown> = {};
  const numbers: number[] = [];
  for (const [i, name] of [...names.entries()].reverse()) {
    const start = numbers.length * 4;
    numbers.push(i, i);
    header[name] = { dtype, data_offsets: [start, start + 8] };
  }
  const json = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(8);
  length.writeBigUInt64LE(BigInt(json.length));
  writeFileSync(
    path,
    Buffer.concat([
      length,
      json,
      Buffer.from(Float32Array.from(numbers).buffer),
    ]),
  );
}

describe("the converter", () => {
  const names = tensorNames(shape.layers);
  const source = join(dir, "model.safetensors");
  const target = join(dir, "model.bin");

  it("writes the header and then the tensors in the owner's order", () => {
    safetensors(source, names);
    convert(source, target, shape);
    const bytes = readFileSync(target);
    expect([...new Int32Array(bytes.buffer, bytes.byteOffset, 8)]).toEqual([
      20261126, 4, 5, 2, 1, 2, 0, 0,
    ]);
    const numbers = new Float32Array(new Uint8Array(bytes.subarray(32)).buffer);
    expect([...numbers]).toEqual(names.flatMap((_, i) => [i, i]));
    // make_refs.py's order, which gpt2.cpp takes them in.
    const layer = (i: number) =>
      [
        "ln_1.weight ln_1.bias attn.c_attn.weight attn.c_attn.bias",
        "attn.c_proj.weight attn.c_proj.bias ln_2.weight ln_2.bias",
        "mlp.c_fc.weight mlp.c_fc.bias mlp.c_proj.weight mlp.c_proj.bias",
      ]
        .join(" ")
        .split(" ")
        .map((name) => `h.${i}.${name}`);
    expect(names).toEqual([
      "wte.weight",
      "wpe.weight",
      ...layer(0),
      ...layer(1),
      "ln_f.weight",
      "ln_f.bias",
    ]);
    expect(tensorNames(12)).toHaveLength(148);
  });

  it("refuses a file without one of them, or of another type", () => {
    safetensors(source, names.slice(1));
    expect(() => convert(source, target, shape)).toThrow("wte.weight");
    safetensors(source, names, "F16");
    expect(() => convert(source, target, shape)).toThrow("float32");
  });
});

const weights = process.env.GPT2_WEIGHTS;

describe.skipIf(!weights)("the real weights", () => {
  it("are the pinned file", { timeout: 60_000 }, async () => {
    expect(await sha256(weights!)).toBe(WEIGHTS.sha256);
  });

  it(
    "continue the README's prompt with the README's text",
    { timeout: 120_000 },
    async () => {
      // Always the likeliest word and no penalty, as ./gpt2 generate does.
      const program = new Program({
        command: CHAT,
        args: [weights!, "0", "40", "1", "1"],
      });
      try {
        await program.start();
        const ids = tokenizer.encode("Hello, I'm a language model,");
        let pos = ids.length - 1;
        for (let i = 0; i < pos; i++) await program.read(i, ids[i]!);
        let id = ids[pos]!;
        for (let n = 0; n < 20; n++) {
          id = await program.next(pos++, id, []);
          ids.push(id);
        }
        const text = tokenizer.decode(ids);
        console.log(text);
        expect(text).toBe(
          "Hello, I'm a language model, not a programming language. I'm a language model. I'm a language model. I'm a",
        );
      } finally {
        await program.stop();
      }
    },
  );
});
