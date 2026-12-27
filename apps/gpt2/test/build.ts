// Vitest's global setup: compiles cpp/ into build/, unless the program there
// was made from these sources. About 3 s and 150 MB when it compiles.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
export const CHAT = join(ROOT, "build", "chat");

export default function build(): void {
  const hash = createHash("sha256").update(process.env.CXX ?? "");
  for (const file of globSync("cpp/**/*.{cpp,hpp,sh}", { cwd: ROOT }).sort()) {
    hash.update(file).update(readFileSync(join(ROOT, file)));
  }
  const made = hash.digest("hex");
  const record = `${CHAT}.sha256`;
  if (existsSync(CHAT) && existsSync(record)) {
    if (readFileSync(record, "utf8") === made) return;
  }
  const built = spawnSync("sh", [join(ROOT, "cpp", "build.sh"), CHAT], {
    encoding: "utf8",
  });
  if (built.status !== 0) {
    throw new Error(built.stderr.trim() || "cpp/build.sh failed");
  }
  writeFileSync(record, made);
}
