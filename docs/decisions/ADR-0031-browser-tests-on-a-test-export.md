# ADR-0031: The browser tests run on a test export, in parallel

## Status

Accepted 2026-12-26, from the owner's request to find what makes testing slow
and fix it (#215). It amends plan D20 where the specs run on `next dev`.

## Context

The browser suite took 10.6 minutes: 237 tests, one at a time. `next dev`
needed so much memory that the host could not run a second browser beside it,
and twelve tests sat through the real 15 s boot, plus one more in a
`beforeAll` that only compiled the route.

## Decision

1. **The specs load a test export:** the production build plus the dev-only
   `page.dev.tsx` routes, made by `next build` in `apps/web/build/.e2e` when
   `E2E_EXPORT` holds that name, and served as static files. The real `out/`
   never holds those routes, and a test checks it. `integration.spec.ts` keeps
   testing the real `out/`. The folder name starts with a dot because a build
   copies worker sources in as `.ts` files, which the type check would
   otherwise read. The test export skips the build's type check.
2. **Four workers, tests in parallel.** `E2E_WORKERS` overrides it. One
   Playwright run at a time on a host. The run peaks at about 2.7 GB, and the
   host stops a job at 3 GB. If a run nears that, `E2E_WORKERS=3` takes about
   500 MB off the export phase for about 30 s, and nothing off the `dev` phase:
   the `dev` project keeps its two browsers unless the value is 1, so lower the
   project's own `workers` in `playwright.config.ts` for that one.
3. **The tests tagged `@dev` also run on `next dev`** (one project, `dev`,
   two workers). Only the development build reports a shared or missing `key`,
   an unknown DOM prop, an attribute that differs in hydration, or a Strict
   Mode fault. The suite used to run wholly on `next dev`, so each surface of
   the site keeps at least one test there: the menus, the calendar, the toasts,
   Alt+Tab, the App Grid, the search, the Start here card, the power screens,
   the login card and every app. `smoke.spec.ts` and `dev.spec.ts` are tagged
   whole. A new panel needs one tagged test. A fault in a state that no tagged
   test reaches now passes unless the export shows it: that is what is given up
   against running every test twice.
4. **A test keeps real time only where the boot's timing is its subject.**
   Otherwise it gets past the boot with two presses, as a visitor can
   (ADR-0029, `endBoot`), or runs Playwright's clock on from the boot log in
   250 ms steps (`runUntil`). No bound changed.
5. **`E2E_SERVER=export`** runs one spec on the test export only, and
   **`E2E_SERVER=dev`** runs every spec on `next dev`, one worker, no build.
6. **A plan names the one test level that owns each rule** (#228). What node
   or jsdom can check is owned there, because CI runs `npm run check` and not
   this suite; a browser test joins the parts or checks what only a browser
   can: layout, focus, paint and real time.

### The boot, test by test

| Test                                                | How                              | What it still proves                                                                |
| --------------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------- |
| reaches the desktop within 1.6 s of its schedule    | real                             | all of it                                                                           |
| stages play in order with their durations           | real                             | all of it                                                                           |
| `integration.spec.ts`, the journey (two full boots) | real                             | all of it, on the build that ships                                                  |
| the log's font, wrapping, newest line, projects     | clock                            | the same checks on the finished log                                                 |
| boot screens animate, pointer passes through        | two presses                      | the same checks; `desktop-enter` is reached by a press                              |
| the lid opens and is flat after                     | two presses                      | the lid's whole second, `power-on`, flat at the end; fewer log frames               |
| a reload fast-boots                                 | two presses                      | the flag is set and the reload is fast, by its marks                                |
| `?boot=full` beats the flag and a link              | clock                            | the same checks; `boot-log` length on the app's clock                               |
| reduced motion                                      | first half real, second clock    | the fast boot by its marks; no lid or CRT motion in a full boot                     |
| three hints, then a 1.5 s hold                      | clock to the first hint          | the hints, and the hold in real time                                                |
| Power Off and the power button                      | clock from the second boot's log | shutdown, lid and button in real time; a full-length second boot on the app's clock |
| Restart replays the full boot, lid open             | clock from the log               | the stages, the lid, a full-length log on the app's clock                           |
| `desktop.spec.ts`, Restart replays the boot         | two presses                      | Restart leaves the desktop, plays the log and returns                               |

No test now plays Restart's full log in real time. It uses the same stage clock
as the boots that stay real.

### Playwright 1.64's clock

- `setTimeout`, `setInterval`, `requestAnimationFrame`, `Date` and
  `performance.now` are faked. They run at real speed until `runFor`.
- `performance.mark` entries are dropped, so a test that reads the boot's marks
  cannot use it.
- CSS animations and `Element.animate` stay on real time.
- `page.waitForFunction` with `polling: "raf"` keeps working.
- A length measured across one large `runFor` or `fastForward` is only the
  number passed in.

## Consequences

- A run builds what is out of date first. An export is fresh while its
  `index.html` is newer than every source file and folder and the lockfile, and
  the `NEXT_PUBLIC_*` values, the `.env` files and each source's size and
  change time are those it was built with (kept in
  `apps/web/build/*.built.json`), so a file put back with `cp -p` rebuilds too.
  The index takes the time its build began, so an edit made during a build
  rebuilds. An export built by hand has no record and is built again. Under
  `E2E_SERVER=export`, `out/` is the caller's to build, and one built by hand is
  checked by modification times only.
- A new spec imports `test` from `fixtures.ts` and gets the error guard.
- `fixtures.ts`, `exportServer.ts`, `dev.spec.ts` and `tools.spec.ts` belong to
  `lead`, because a change to them reaches every spec.

## Override

`E2E_SERVER=dev` restores the old way of running for one command. To time the
boot alone: `npm run test:e2e -w apps/web -- --grep @timing --workers=1`.
