// An app's deep link (D16): each parameter and its check, named once. Each app's
// index.ts uses it, so it is in the page's first chunk.

import { isId } from "@beself/content";
import type { AppDefinition } from "./types";

type Link<Args> = NonNullable<AppDefinition<Args>["deepLink"]>;

type Checks<Args> = {
  [K in keyof Args]-?: (
    value: string,
  ) => value is NonNullable<Args[K]> & string;
};

/** An id's shape, at most 64 characters. Not whether it exists. */
export const isContentId = (value: string): value is string =>
  value.length <= 64 && isId(value);

/** Any text but the empty one. */
export const isText = (value: string): value is string => value !== "";

/**
 * The `deepLink` of an app. `parse` keeps a declared parameter that passes its
 * check, drops the rest and never returns null. `format` writes the args that
 * are set, in the declared order, and never throws: a throw would fall back to
 * the bare path and hide the bug. Neither adds a key the link did not carry.
 * Every arg is optional, because a link may carry none: an app with a required
 * one cannot use this.
 */
export function linkParams<Args extends object>(
  checks: Checks<Args>,
): Link<Partial<Args>> {
  const entries = Object.entries(checks) as [
    keyof Args & string,
    (value: string) => boolean,
  ][];
  return {
    parse: (params) => {
      const args: Record<string, string> = {};
      for (const [name, check] of entries) {
        const value = params.get(name);
        if (value !== null && check(value)) args[name] = value;
      }
      return args as Partial<Args>;
    },
    format: (args) => {
      const params: Record<string, string> = {};
      for (const [name] of entries) {
        const value = args[name];
        if (value) params[name] = String(value);
      }
      return params;
    },
  };
}
