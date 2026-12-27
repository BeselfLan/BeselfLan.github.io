// Fetches GPT-2 small and writes the file the C++ program loads:
//   node scripts/weights.ts <folder>
// It gives the same bytes as the owner's make_refs.py, without Python: the
// numbers are only moved. Both files are checked against a sha256.
import { createHash } from "node:crypto";
import {
  closeSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";

const REVISION = "607a30d783dfa663caf39e06633721c8d4cfcd7e";
const SOURCE = {
  url: `https://huggingface.co/openai-community/gpt2/resolve/${REVISION}/model.safetensors`,
  bytes: 548_105_171,
  sha256: "248dfc3911869ec493c76e65bf2fcf7f615828b0254c12b473182f0f81d3a707",
};
export const WEIGHTS = {
  name: "gpt2_124M.bin",
  bytes: 497_759_264,
  sha256: "1fd9584ef58714331212348852a85cc385a859b79c378be3ac8e94ce947a0e06",
};

export interface Shape {
  positions: number;
  vocabulary: number;
  layers: number;
  heads: number;
  width: number;
}

const GPT2_SMALL: Shape = {
  positions: 1024,
  vocabulary: 50257,
  layers: 12,
  heads: 12,
  width: 768,
};

/** The tensors in the order make_refs.py writes them and gpt2.cpp takes them. */
export function tensorNames(layers: number): string[] {
  const perLayer = [
    "ln_1.weight",
    "ln_1.bias",
    "attn.c_attn.weight",
    "attn.c_attn.bias",
    "attn.c_proj.weight",
    "attn.c_proj.bias",
    "ln_2.weight",
    "ln_2.bias",
    "mlp.c_fc.weight",
    "mlp.c_fc.bias",
    "mlp.c_proj.weight",
    "mlp.c_proj.bias",
  ];
  return [
    "wte.weight",
    "wpe.weight",
    ...Array.from({ length: layers }, (_, i) =>
      perLayer.map((name) => `h.${i}.${name}`),
    ).flat(),
    "ln_f.weight",
    "ln_f.bias",
  ];
}

interface Tensor {
  dtype: string;
  data_offsets: [number, number];
}

/** A safetensors file is a length, that much JSON, and the numbers. */
export function convert(
  source: string,
  target: string,
  shape: Shape = GPT2_SMALL,
): void {
  const from = openSync(source, "r");
  const to = openSync(target, "w");
  try {
    const chunk = Buffer.alloc(4 << 20);
    const read = (at: number, length: number, into = chunk) => {
      if (readSync(from, into, 0, length, at) !== length) {
        throw new Error(`${source} is shorter than it says`);
      }
      return into.subarray(0, length);
    };
    const length = Number(read(0, 8).readBigUInt64LE());
    const header = JSON.parse(
      read(8, length, Buffer.alloc(length)).toString(),
    ) as Record<string, Tensor | undefined>;
    const data = 8 + length;

    const { positions, vocabulary, layers, heads, width } = shape;
    const magic = 20261126;
    writeSync(
      to,
      Int32Array.of(magic, positions, vocabulary, layers, heads, width, 0, 0),
    );
    for (const name of tensorNames(layers)) {
      const tensor = header[name];
      if (tensor?.dtype !== "F32") {
        throw new Error(`${source} has no float32 tensor ${name}`);
      }
      const [start, end] = tensor.data_offsets;
      for (let at = start; at < end; at += chunk.length) {
        writeSync(to, read(data + at, Math.min(chunk.length, end - at)));
      }
    }
  } finally {
    closeSync(from);
    closeSync(to);
  }
}

export async function sha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

async function check(
  path: string,
  want: { bytes: number; sha256: string },
): Promise<void> {
  const bytes = statSync(path).size;
  const hash = await sha256(path);
  if (bytes !== want.bytes || hash !== want.sha256) {
    throw new Error(
      `${path} is not the expected file: ${bytes} bytes, sha256 ${hash}`,
    );
  }
}

/** Puts the checked weights in `folder`, and nothing half-made. */
async function fetchWeights(folder: string): Promise<string> {
  mkdirSync(folder, { recursive: true });
  const target = join(folder, WEIGHTS.name);
  if (existsSync(target)) {
    await check(target, WEIGHTS);
    return target;
  }
  const download = join(folder, "model.safetensors.download");
  const partial = `${target}.part`;
  try {
    console.log(`downloading ${SOURCE.url}`);
    const response = await fetch(SOURCE.url);
    if (!response.ok || !response.body) {
      throw new Error(`the download failed with status ${response.status}`);
    }
    await pipeline(
      Readable.fromWeb(response.body as ReadableStream),
      createWriteStream(download),
    );
    await check(download, SOURCE);
    convert(download, partial);
    await check(partial, WEIGHTS);
    renameSync(partial, target);
  } finally {
    rmSync(download, { force: true });
    rmSync(partial, { force: true });
  }
  return target;
}

if (import.meta.main) {
  const [folder] = process.argv.slice(2);
  if (!folder) {
    console.error("usage: node scripts/weights.ts <folder>");
    process.exit(1);
  }
  console.log(`${await fetchWeights(resolve(folder))} is ready`);
}
