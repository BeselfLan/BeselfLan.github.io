# ADR-0035: The same knowledge has one home

## Status

Accepted 2026-12-26 for #219, from the owner's request for less bloat and for
code reused through design patterns. It replaces the reading of plan 3.4 that
the code quoted, "a file may repeat a small helper". The rule that one app
never imports another app's folder stays.

`plan.txt` is local and git-ignored, so this file is the record in the repo.
The main session amends the plan after the merge.

## Context

Each app repeated the id pattern and the functions that read and write its
link. The kind, category and years texts were written in the search, the
Terminal and the panels, with a test to catch the copies drifting apart. Three
places had their own "load once" slot.

## Decision

1. **The same knowledge has one home:** `os/apps/` for what an app's
   `index.ts` needs (`linkParams`), `lib/` for what app components and the
   search share (`labels`, `url`, `loadOnce`).
2. **A helper needs three users,** or two where a difference between the copies
   would be a bug. Code that only looks alike stays apart.
3. **`lib/labels`, `lib/url` and `lib/search` never enter the first load.** No
   file under `os/`, `app/`, `content/` or `media/`, nor `lib/loadOnce.ts`,
   imports a value from them, and `lib/search.test.ts` checks it. An app's
   `index.ts` may import only what `everyApp.test.ts` lists. That is why the
   two texts are in two files and not in `packages/content`, whose index is in
   the first load.
4. **`packages/content/src/schema.ts` keeps its own id pattern.** The API
   compiles that file alone, and the browser must not load it, because it brings
   Zod (ADR-0033). `media.ts` has the other copy, and `media.test.ts` runs both
   over one table.
5. **One test over the registry.** A rule that holds for every app is checked
   once, in `tests/unit/apps/everyApp.test.ts`, which a new app passes with no
   edit. An app's own test keeps only its own values.

## Consequences

- A change to a label or to the years text is one edit, and it shows on the
  panels, in the search and in the Terminal.
- A new app declares its link as a list of parameters. An app with a required
  arg cannot use `linkParams`, and the type check says so.
