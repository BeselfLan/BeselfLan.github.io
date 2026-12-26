# ADR-0030: The site image's build does not check types; CI does

## Status

Accepted 2026-12-26, from the owner's request recorded in #216: benchmark a
deploy and reduce it as far as is reasonable. It adds to plan D20 (tests gate
the deploy) and does not change it.

## Context

`next build` type-checks the project before it compiles. In the image build
that took about 7 s of an ordinary deploy, to check a commit that CI had
already checked.

## Decision

1. **`next.config.ts` skips the check only when `SKIP_TYPECHECK` is `1`.** Any
   other value, or none, checks. So `npm run build` and `npm run check` still
   fail on a type error, on a workstation and in CI.
2. **Only `deploy/web/Dockerfile` sets it,** on the `next build` line. A test
   fails when another tracked file does.
3. **CI checks instead.** The `check` job (`.github/workflows/web.yml`) must
   pass before a pull request merges into `v2`. GitHub does not require the
   branch to be up to date with `v2`, so two pull requests can each pass and
   still not fit together. Only the run on the **push to `v2`** checks the
   merged result. So a deploy takes only a commit whose run on `v2` is green
   (`docs/DEPLOY.md`, section 6).

Override: delete `SKIP_TYPECHECK=1` from the Dockerfile. The packages the check
needs are already installed there.

## Consequences

- A commit with a type error that is built by hand, without a green run, gives
  an image. Nothing in the build stops it.
- The types packages and TypeScript stay under `dependencies` of `apps/web`:
  Next asks for them even when it does not check.
- With the other changes of #216, build plus container swap after a source
  change takes about 7 to 8 s, as the median of repeated deploys. The first
  one after a pause took 9 to 13 s, and why is not established.
