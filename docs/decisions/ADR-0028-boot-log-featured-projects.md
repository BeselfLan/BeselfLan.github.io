# ADR-0028: The boot log lists only the featured projects, then one "...and N more" line

## Status

Accepted 2026-11-29, from the owner's request recorded in #170. It amends:

- plan Appendix B: the projects group ("featured projects first (order field),
  then non-featured") and the last paragraph's line count and time;
- plan 1's summary ("a systemd-style log that lists every project, ...");
- plan 3.3's "Today: 59 lines, 12,388 ms + 1,500 ms hold, full boot about
  16.1 s";
- the "about 16 s" notes in D15, the Phase 3 [TEST] and Appendix D, which become
  about 15.4 s.

It updates ADR-0027's "today" figures. ADR-0027's rules, constants and band are
unchanged, and its file is not edited.

`plan.txt` is local and git-ignored, so this file is the record in the repo.
The main session amends the plan after the merge.

## Context

ADR-0027 made each line readable, so the log's length now shows: 59 lines and a
full boot of about 16 s. 15 of those lines were projects. 6 of them are GitHub
repos that the Projects app does not show until a chip is picked (D22 opens it
on Featured). On 2026-11-29 the owner asked for the featured projects only, plus
one line for the rest.

## Decision

1. **The projects group lists the featured projects, then one line for the
   rest.** It prints one `Mounted /projects/<id>` line for each featured entry,
   in today's order. Then, if any non-featured entries are left, it prints one
   more line with status `ok`:

   `...and N more projects (open Projects to see them all)`

   N is computed from the content, never written by hand. Today it is 6:
   fnaf-project, pong, flappybird, poker-trainer, honeypot and
   edu-video-generator. With N = 1 the line reads "...and 1 more project (open
   Projects to see them all)". With N = 0 the line is left out. Override: say
   "projects" for any N, or print the line for N = 0 as "...and 0 more".

2. **The line's `ids` are the hidden entries' ids**, in the list's order, so
   every entry and skill id is still printed exactly once. Override: leave the
   ids empty and drop the invariant for projects.
3. **Only the projects group changes.** Hackathons, experience, education,
   languages, skills and hobbies stay as they are. The new line is timed by
   ADR-0027's rules like any line (10 words, 280 ms, no pause) and has no
   left/right split. The label column is measured only over lines that have a
   left part, so hidden ids no longer widen it.
4. **Small calls.**
   - The list is split with two `filter`s over `bootGroups().projects`,
     `featured` and not `featured`. Each keeps that list's order and copies it,
     so the shared object is never changed. Nothing depends on `bootGroups()`
     sorting featured entries first. Override: slice at the first non-featured
     entry, which relies on that sort.
   - With no featured project but some hidden, the group prints its header and
     the one line, with the same wording. Today's content cannot do this.
     Override: special wording for it.
   - The line's text is built by a private `moreProjects(count)` in
     `bootScript.ts`, next to the hints. It is fixed UI text with no personal
     data. Override: export it.
   - "Projects" is tied to the dock: a unit test checks that the app name in the
     line is the `name` of a dock app, as it does for the hints, so renaming the
     app breaks the test and not the visitor's pointer.

## Consequences

- The log drops from 59 to 54 lines and from 12,388 to 11,670 ms. The new
  figures, measured with the unchanged `buildBootScript` at random 0.5:

  |                   | lines | lines' time | boot-log stage (+1,500 hold) | full boot scheduled (+2,200 fixed) |
  | ----------------- | ----- | ----------- | ---------------------------- | ---------------------------------- |
  | before (ADR-0027) | 59    | 12,388 ms   | 13,888 ms                    | 16,088 ms                          |
  | after this ADR    | 54    | 11,670 ms   | 13,170 ms                    | 15,370 ms                          |

  The six removed lines took 998 ms (fnaf-project 170, pong 148, flappybird 170,
  poker-trainer 170, honeypot 148, edu-video-generator 192), and the new line
  adds 280 ms. The projects group goes from 3,228 ms to 2,510 ms. The jitter is
  rescaled to keep the sum, so these totals hold for any random draw.

- 11,670 ms is inside ADR-0027's band of 11-14 s, so no constant changed, and
  `boot.spec.ts`'s 14.7-17.7 s bounds stand.
- The log is now 670 ms above the band's floor. Un-featuring about three
  projects takes it below 11 s, and the band tests then fail on purpose, which
  is ADR-0027's cue to retune.
- Featuring a project adds a line of about 0.15-0.26 s. Adding a non-featured
  project changes only N, except that the first one adds the 280 ms line.
- The label column narrows from 39 to 36 characters. The longest left part is
  now `Mounted /projects/trivia-knockouts` (34 characters), not
  `Mounted /projects/edu-video-generator` (37). The hackathon and club lines
  move with it. Padding is not counted as words, so the timing does not change.
- The hidden projects are reached through the Projects app's "All" and
  "Projects" chips. The noscript list was already featured-only.
- The line is `ok`, not a header, so the live region stays "Loading my
  projects..." through it, as with every other line. The log is `aria-hidden`.
- Files changed: `bootScript.ts`, `bootScript.test.ts` and `boot.spec.ts`.
  Unchanged: the content package (including `bootGroups()`), `stages.ts`,
  `os/store/**`, `BootLog.tsx`, `BootSequence.tsx` and every e2e file outside
  `boot.spec.ts`.
