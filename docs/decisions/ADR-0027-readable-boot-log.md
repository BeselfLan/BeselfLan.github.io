# ADR-0027: A readable boot log: time per line by its words, a held last screen, and hint lines

## Status

Accepted 2026-11-29, from the owner's request quoted in #164. It amends:

- plan D15 ("target 3.5-4.5 s");
- plan 3.2 (the boot-log stage's "computed" duration now includes the hold);
- plan 3.3 (the 2200 ms budget, the 18-60 ms clamp, the +/-30% jitter and
  "~2.2-2.6 s");
- the Phase 3 [TEST] lines ("summed delay <= 2600 ms", "reaches the desktop in
  < 6 s");
- Appendix B's last paragraph;
- Appendix D's "Full boot < 6 s".

`plan.txt` is local and git-ignored, so this file is the record in the repo.
The main session amends plan 3.3 after the merge.

## Context

Before this change 56 lines shared a budget of 2200 ms, about 20 ms a line plus
150 ms a header, and the total was capped at 2600 ms (#73). That reads as a
blur: the owner asked on 2026-11-29 for a log that can be read, and for hints
that point visitors to Skills, Experience and About.

A visitor sees the full log once per browser session. Phones, reduced motion,
deep links and a reload in the same tab fast-boot, and the Skip button and an
"any key" press still skip it. That makes a longer log acceptable.

## Decision

1. **Each line's time grows with its words.** A line's base time is
   `LINE_BASE_MS + MS_PER_WORD x words`, held between `LINE_MIN_MS` and
   `LINE_MAX_MS`. A word is a whitespace-separated token of the printed text,
   without the status column, so the label padding counts as nothing. The
   clamp applies to the base, before the jitter, so the random draws can never
   change the total. A header line adds `HEADER_PAUSE_MS` after the clamp, and
   that pause is not jittered. The jitter is +/-15% and is rescaled so the
   jittered bases sum to the sum of the bases. Delays are differences of
   rounded running totals, as before. Override: clamp after the jitter, and
   accept a total that varies by a few ms.
2. **The constants, and the band.** They live in `bootScript.ts` only:

   | constant          | value |
   | ----------------- | ----- |
   | `LINE_BASE_MS`    | 60    |
   | `MS_PER_WORD`     | 22    |
   | `LINE_MIN_MS`     | 120   |
   | `LINE_MAX_MS`     | 400   |
   | `HEADER_PAUSE_MS` | 200   |
   | `JITTER`          | 0.15  |
   | `LOG_MAX_MS`      | 15000 |
   | `END_HOLD_MS`     | 1500  |

   Today's 59 lines take 12,388 ms. The band for today's content is 11-14 s,
   and `bootScript.test.ts` fails when the content leaves it, which is the cue
   to retune. `LOG_MAX_MS` scales every delay, header pauses included, when the
   lines would run longer. Override: `MS_PER_WORD` 25 gives 13,165 ms, and 30
   gives 14,320 ms, which is outside the band.

3. **The finished log is held for `END_HOLD_MS`.** After the last line, the
   boot-log stage lasts 1500 ms longer, so the hints and "Reached target" can
   be read before the desktop fades in. The hold lives inside
   `bootLogDuration()`, which returns the sum of the delays plus
   `END_HOLD_MS`, and 0 for an empty script. Every reader of the stage length
   already calls that one function, so none can miss the hold. The hold is not
   subject to `LOG_MAX_MS`. Override: a separate `bootLogStageMs()` beside it,
   or cap the sum of the lines and the hold at `LOG_MAX_MS`.
4. **Three hint lines**, `info` lines in the summary group, after `Contact:`
   and before `Reached target BeselfOS Desktop`, with this text:
   - `Hint: open Skills for the languages and tools I use`
   - `Hint: open Projects > Experience for the roles I've held`
   - `Hint: open About for my education and how to reach me`

   They are fixed strings in `bootScript.ts` next to `HEADERS`, because they
   hold no personal data. A unit test ties "Skills", "Projects" and "About" to
   the `name`s of the registered dock apps, so renaming an app breaks the test
   instead of the hint. Override: edit the strings in `bootScript.ts` and the
   rows in `bootScript.test.ts`.

5. **Nothing else changes.** Fast and skip boots stay at 0 ms. The stage
   timings in `stages.ts`, the Skip button, the "any key" skip, the log's look
   and the live region stay as they are. The live region still repeats headers
   only, so the hints are visual: the desktop is the accessible pointer.

## Consequences

- The full boot is scheduled at about 16.1 s: the fixed stages (lid 1000,
  power-on 300, firmware 500, desktop-enter 400) add up to 2.2 s, the lines to
  12.4 s, and the hold to 1.5 s. `boot.spec.ts` holds the schedule to
  14.7-17.7 s, and the wall time to within 1.6 s of the schedule.
- Adding content lengthens the log by about 0.1-0.4 s per line, up to the
  15 s cap.
- A test that sits through a full boot of `/` waits for about 16 s, so the
  e2e files that were not about the boot now fast-boot the way a same-tab
  reload does, with `beselfos:booted` set in an init script, or load
  `?boot=skip`. Those that test the boot itself wait 30 s:
  `desktop.spec.ts` (the `openDesktop()` helper and the Restart test),
  `smoke.spec.ts`, `window.spec.ts` and `integration.spec.ts`.
- `stages.ts`, `os/store/**`, `BootLog.tsx`'s markup and classes, the Skip
  button and the listeners do not change.
