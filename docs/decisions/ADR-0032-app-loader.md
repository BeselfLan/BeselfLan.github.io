# ADR-0032: One loader for every app, with early fetches and no 300 ms hold

## Status

Accepted 2026-12-26 for #217, from the owner's request for a benchmark of how
long features take to load, reduced as far as is reasonable. It amends:

- plan 4.1: `AppDefinition.component` is an `AppComponent<Args>` made by
  `lazyApp`, not a `LazyExoticComponent`;
- plan 8.3: an app's chunk is no longer downloaded on the first open only. It
  is still outside the first load.

`plan.txt` is local and git-ignored, so this file is the record in the repo.
The main session amends the plan after the merge.

## Context

Opening an app for the first time took about 350 ms, although its code arrived
in about 40. Each app was a `React.lazy` behind `Suspense`, and when React has
shown a fallback it holds the content that replaces it for 300 ms
(`globalMostRecentFallbackTime + 300 - now()` in the React build that Next
16.4.5 ships). `React.lazy` also keeps a failed import, so Reload after a
chunk that did not load showed the crash again.

## Decision

1. **One factory, `lazyApp(() => import("./XApp"))`** (`os/apps/lazyApp.tsx`),
   in every app's `index.ts` and in the template, so an app made with
   `npm run new-app` gets all of this. An app whose code is there renders in
   the same commit as its window. Otherwise the window shows the skeleton until
   the code lands. There is no `Suspense`, so no hold. It reads the code through
   `useSyncExternalStore`, so code that lands between the first render and the
   effects is not missed. Override: give one app a `Suspense` and a
   `React.lazy` of its own inside its component.
2. **A failed download can be retried.** The download is shared and a failure
   is forgotten. The error is state of the one mounted window: an early fetch
   that failed never crashes a later open, and a closed window hears nothing.
   Reload downloads again.
3. **When code is fetched early** (`os/apps/preload.ts` for the link,
   `os/apps/preloadDesktop.ts` for the other two):

   | what               | when                                           | with saveData |
   | ------------------ | ---------------------------------------------- | ------------- |
   | a link's app       | as soon as the script runs, before hydration   | fetched       |
   | every app          | once the desktop shows and the browser is idle | not fetched   |
   | the app of a press | pointer-enter or focus of what opens it        | not fetched   |
   - "A link's app" is what `parseDeepLink` gives, so no link fetches an app it
     cannot open.
   - "Idle" is `requestIdleCallback` with a 3 s timeout, or 1 s after the
     desktop where that is missing (Safari). The apps go one at a time, in
     registry order, so at most one fetch competes with the wallpaper, and the
     run stops at the first failure. Override: fetch them all together.
   - saveData is `navigator.connection.saveData`, read at each use. Safari and
     Firefox do not have it, which counts as off.

4. **A control says which app it opens with `data-opens-app="<id>"`**, and one
   pair of listeners on the document (`pointerover`, `focusin`) does the rest.
   Apps need no registry import and no new `AppApi` member, and the store knows
   nothing about it. It is on the dock, the App Grid, Start here, the search
   results, the Projects panel's buttons and tech chips, and Skills' "Used in"
   chips. It is not on the Terminal's `open`, which is typed, or on the menus,
   whose `MenuItem` has no place for it: the idle fetch covers both. Override:
   a `preloadProps(id)` helper spread on each control.
5. **The idle fetch takes all eight apps**, about 30 KB gzip (26.6 KB Brotli)
   of scripts and styles at `e527c36`: Skills 8.2, Projects 6.6, Terminal 5.6,
   GPT-2 Speed Test 3.2, About 2.1, Browser 2.1, Video Player 1.3, Hello 1.1.
   Leaving out the three least likely would save 5.6 KB and leave phones, which
   have no hover, with a skeleton. Override: a list of ids to skip.
6. **The desktop's two fetches are a chunk of their own**, imported by the
   kernel when the desktop shows. With them in the first load it grew by about
   0.57 KB gzip, over the 0.5 KB the issue allows; with them apart it grows by
   about 0.42. The price is one request of under 1 KB on the desktop, and no
   fetch on pointer or focus until it lands. The file imports types only and
   takes the apps as an argument, because a value shared with the first load
   costs that load an export. Override: import it statically in `kernel.ts`.
7. **Loading an app's code starts nothing.** Early fetches run no app code
   beyond module start-up, never delay the first paint and never raise an
   unhandled rejection. `tests/unit/apps/moduleStart.test.ts` checks every
   registered app for a worker, a request, a frame, a timer, a listener or a
   storage write at import.

## How it is tested

Unit tests pin the factory and the fetches. `tests/e2e/app-loading.spec.ts`
runs on the test export (ADR-0031): no skeleton once the early fetches are
done, an app within 100 ms of its code, and a Reload that downloads again.

- **The time is the smallest of four apps**, each opened on an empty desktop
  500 ms after the last one closed. Without the hold the smallest is under
  20 ms (single opens reached 66 with four workers), and with it about 300.
  With other windows left open `React.lazy` passed, because their updates
  revealed a held app early. The test is tagged `@timing` and may retry once,
  as the boot's timing tests do, so `--grep @timing` runs it with them.
- **Nothing in it is tagged `@dev`.** It adds no surface: `dev.spec.ts` opens
  every app on `next dev`, and the desktop's tagged tests run with the fetches
  installed. What it checks exists only in a build.

## Consequences

- An app now mounts in the same commit as its window, during the enter
  animation. A second open already did.
- Reload can fetch a chunk that failed to download. It cannot help when a
  redeploy has removed the old file names (only a page reload does), or when a
  module throws while it starts, because Turbopack keeps that error. The idle
  fetch makes the first case rare: an open page already has its apps.
- The stylesheets of Projects and Skills now load on the desktop, in registry
  order. Their selectors are all prefixed, and must stay so.
- An app that suspends by itself brings its own `Suspense`.
- Every visitor without saveData downloads every app's first chunk, so it
  should stay under about 30 KB gzip, with heavy parts behind an `import()`
  inside the component (`docs/APPS.md` section 10).
