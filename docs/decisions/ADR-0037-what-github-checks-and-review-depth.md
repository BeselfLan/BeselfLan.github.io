# ADR-0037: What GitHub checks, and how deep a review goes

## Status

Accepted 2026-12-27, from the owner's request (#233).

## Context

GitHub ran only `npm run check`. The browser suite ran by hand on one shared
host, one heavy job at a time, so every developer and reviewer waited in a
queue, and a pull request could merge without the suite. From #214 to #230,
reviews took about 23 agent hours against 23 of building, the wait for that
queue included. One internal tool took six rounds and 15 hours. But on #228,
full reviews found five lost checks that all remaining tests passed.

## Decision

1. **Every pull request and every push to `v2` runs two jobs**
   (`.github/workflows/web.yml`). `check` refuses files that must not be
   committed, then runs `npm run check`: lint, types and unit tests. `browser`
   runs `npm run test:e2e`: both exports built from nothing, then the whole
   suite in Chromium. A failed run keeps a screenshot of each failed test for
   7 days.
2. **What GitHub does not do** stays with the developer and the reviewer: the
   browser tests of `apps/bench`, a planted fault, and a look at the site.
3. **A red `browser` is not merged.** Rerun it once. A test that fails now and
   then gets an issue; no rerun until green, and no global retry.
4. **A review is full or light.**
   - **Full:** what the site runs on or a visitor can use, and any change that
     removes, merges or loosens a test or a check.
   - **Light:** internal tools, docs, content data, and tests that are only
     added. One review, one look at the fixes, then the main session decides
     what is left.

## Consequences

- A fault in a tool or a text may be found later.
- A run on GitHub is slower than one on a fast host with nothing else to do,
  but up to 20 jobs run at once on the free plan, and they cost nothing for a
  public repository.
- `browser` shows a result, but only a repository setting, which is the
  owner's, can make GitHub refuse a merge without it.

## Override

A plan may name the higher review level. Deleting the `browser` job restores the
old way: the suite by hand on the host.
