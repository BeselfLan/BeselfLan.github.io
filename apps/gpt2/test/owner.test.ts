// The five files are GPT2-In-Cpp's at 71af14d, byte for byte, and the
// tokenizer's two are openai-community/gpt2's at 607a30d7.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sha256 } from "../scripts/weights.ts";

const FILES = {
  "cpp/gpt2-in-cpp/gpt2.cpp":
    "908287367713bdea4bc059cc847b237fc50e213b19a97e1474d7d9f6f1ac2d55",
  "cpp/gpt2-in-cpp/gpt2.hpp":
    "a9ecd8e175ef1735e490e79a73c9a001b637bdc199223b8a905a64a0559594d2",
  "cpp/gpt2-in-cpp/ops.cpp":
    "c962cf4b44b75fdbe11362de62d8b00b3c2241a3c0ca8961995c9b3feeb3dc75",
  "cpp/gpt2-in-cpp/ops.hpp":
    "a6f70dbc2ee7e32a399e5dab3f8b71c675fb45a4692506429856d7625f6dc12d",
  "cpp/gpt2-in-cpp/testlib.hpp":
    "0d8839e1b3aaecf36dcb8d2a691412c82ed311c2094a4ce073bf8f524964d4c2",
  "tokenizer/vocab.json":
    "196139668be63f3b5d6574427317ae82f612a97c5d1cdaf36ed2256dbf636783",
  "tokenizer/merges.txt":
    "1ce1664773c50f3e0cc8842619a93edc4624525b728b188a9e0be33b7726adc5",
};

describe("files taken from elsewhere", () => {
  it.each(Object.entries(FILES))("%s is unchanged", async (file, hash) => {
    expect(await sha256(join(import.meta.dirname, "..", file))).toBe(hash);
  });
});
