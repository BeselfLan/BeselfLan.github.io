// @vitest-environment node
import { describe, expect, it } from "vitest";
import { isFilterId, type FilterId } from "@/apps/projects/filters";
import { isTabId } from "@/apps/skills/tabs";
import { isContentId, linkParams } from "./linkParams";
import type { AppDefinition } from "./types";

// What the type check refuses. The assertions are the `@ts-expect-error` lines:
// `npm run typecheck` fails if one of them stops being an error.

describe("the types of linkParams", () => {
  it("refuses an app with a required arg, which no link can promise", () => {
    const link = linkParams<{ id: string }>({ id: isContentId });
    // @ts-expect-error parse gives a Partial, so `id` may be missing.
    const refused: AppDefinition<{ id: string }>["deepLink"] = link;
    const accepted: AppDefinition<{ id?: string }>["deepLink"] = link;
    expect(accepted).toBe(refused);
  });

  it("refuses a check of another type", () => {
    linkParams<{ filter?: FilterId }>({ filter: isFilterId });
    // @ts-expect-error a tab is not a filter.
    linkParams<{ filter?: FilterId }>({ filter: isTabId });
    // @ts-expect-error nor is any id.
    linkParams<{ filter?: FilterId }>({ filter: isContentId });
  });

  it("refuses a missing or unknown parameter", () => {
    // @ts-expect-error `tab` has no check.
    linkParams<{ item?: string; tab?: string }>({ item: isContentId });
    // @ts-expect-error `tab` is not an arg.
    linkParams<{ item?: string }>({ item: isContentId, tab: isContentId });
  });
});
