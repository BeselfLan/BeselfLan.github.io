import { z } from "zod";

const ConfigSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535),
  /** The file that `npm run weights` writes. */
  GPT2_WEIGHTS: z.string().min(1),
  /** cpp/chat.cpp, compiled by cpp/build.sh. */
  GPT2_PROGRAM: z.string().min(1),
  /**
   * The header a front proxy puts a visitor's address in, such as
   * CF-Connecting-IP (D8). Unset or empty, the connection's address counts.
   */
  ADDRESS_HEADER: z.string().optional(),
});

export type Config = z.infer<typeof ConfigSchema>;

/** Throws on a missing or invalid required key. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  return ConfigSchema.parse(env);
}
