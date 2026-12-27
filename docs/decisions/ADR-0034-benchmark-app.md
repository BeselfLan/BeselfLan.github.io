# ADR-0034: The benchmark is a workspace of its own, and every limit says how it is known

## Status

Accepted 2026-12-27 for #220, from the owner's request to time a deploy and a
load, and to prove a lower bound where nothing more can be gained.

## Context

The figures in #214 to #218 came from throwaway scripts. One of them counted the
crash screen as an open app, and "ready" changed its meaning between them, so
their figures cannot be compared.

## Decision

1. **`apps/bench` is a workspace.** `openSite` is a small API over a real
   browser, and `load` and `deploy` are thin commands on it. Nothing of it is in
   an image but its `package.json`, which `npm ci` asks for. Override: an HTTP
   service over the same API.
2. **Three words have one meaning:**
   - **ready:** the wallpaper and the dock are on the screen with their
     pictures, and the dock has stopped sliding;
   - **drawn:** the app and its pictures in view are on the screen, while the
     window may still be fading in;
   - **seen:** the fade is over too. Budgets for an app use this one.
3. **The list of apps is the registry of the checkout that is measured,** so a
   new app with a dock icon or a tile needs no edit. One that is opened from
   inside another app needs a line in `registry.ts`, or it is not timed.
   Override: read the dock and the App Grid from the page, which misses such apps.
4. **The site is served as in production:** its own Caddyfile and Brotli copies,
   over HTTP/2, on an imitated line. `deploy` uses the live Compose files under
   the fixed project name `beselfos-bench`, which no option changes.
5. **Budgets stay outside `npm run check`.** Times on a busy machine would fail
   at random. `load --check` compares times only on the processor the budgets
   were set on, and sizes everywhere.
6. **A limit is proven, a floor of this design, or absent** ("measured only"),
   and `docs/PERFORMANCE.md` says which. "Proven" is only for steps that cannot
   overlap, and only for the site as it is built and the tests as they are run:
   naming a file earlier can take a round trip away. A deploy and the opening of
   an app have a floor and no proof.
7. **The document is written by hand.** A command that generates it, and one that
   times the tests, were planned and dropped: the tests' own output has the
   lengths, and the arguments need a person. Override: `load` prints Markdown,
   which can be pasted in.

## Consequences

- The document's figures are those of one commit and one machine. They age, and
  only a new run and an edit bring them up to date.
- **The tool's `min` is not a proven limit.** It takes the order of the requests
  as given, so it can be too high: 278 ms, not 267, on the desktop. It has to fit
  any build, so the document works the limit out by hand.
- GitHub does not run the benchmark's browser tests (ADR-0037).
