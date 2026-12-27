// npm run bench -- <command>
import { load } from "./load.ts";

const COMMANDS: Record<string, (args: string[]) => Promise<void>> = {
  load,
};

const [name = "", ...args] = process.argv.slice(2);
if (!Object.hasOwn(COMMANDS, name)) {
  console.error(`commands: ${Object.keys(COMMANDS).join(", ")}`);
  process.exit(2);
}
await COMMANDS[name](args);
