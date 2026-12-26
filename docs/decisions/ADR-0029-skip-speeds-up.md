# ADR-0029: A press during the boot speeds it up, and a second one skips it

## Status

Accepted 2026-12-25, from the owner's request recorded in #194: "change the
skip button so when it's clicked the loading speeds up fast instead of
immediantly skipping". It amends:

- ADR-0027: its Context ("the Skip button and an 'any key' press still skip
  it") and its decision 5, where the button and any key skip at once;
- plan D15;
- plan 3.2's logo text, "Press any key to skip";
- plan 3.4 (what a keydown, pointerdown or touch does during the boot);
- the Phase 3 [TEST] line "Space lands on the desktop in < 1 s";
- Appendix D's "skip < 1 s".

It also updates the "today" figures of ADR-0027 and ADR-0028. Those two files
are not edited.

`plan.txt` is local and git-ignored, so this file is the record in the repo.
The main session amends the plan after the merge.

## Context

The Skip button, any key and any tap ended the boot at once: the log stopped
where it was and the desktop faded in. The owner asked for the log to race to
its end instead.

## Decision

1. **The first press speeds the boot up, and a second one goes straight to the
   desktop.** The button keeps the name "Skip". Every remaining line is still
   printed.

   | step                     | no press     | after one press         |
   | ------------------------ | ------------ | ----------------------- |
   | the lines left           | up to 12.1 s | at most 1.2 s, speeding |
   | hold on the finished log | 1.5 s        | 0.25 s                  |
   | fade to the desktop      | 0.4 s        | 0.4 s                   |
   | press to desktop         |              | about 1.9 s at most     |

   A press on the BeselfOS logo adds up to 0.5 s, because the logo finishes
   first. Override: one press skips, as before.

2. **Any key, tap or click does what the button does.**
3. **One press counts once.** A click is a pointerdown and then a click, a held
   Enter sends a click with every repeat, and Space clicks on release. So every
   key, pointer and click event goes through one filter (`os/boot/press.ts`):
   a press within 400 ms of the last one that counted is ignored, so is a held
   key, and a click counts only when no key or pointer event came in the 400 ms
   before it (some assistive technology sends a click on its own). An ignored
   press does not restart the 400 ms, or someone tapping quickly would never
   get out. The filter reads each event's own `timeStamp`. Override: listen to
   pointerdown and keydown only, and drop the button's `onClick`.
4. **State.** `boot.hurried`, false at the start of each boot, set by
   `os.boot.hurry()` in the stages where `skip()` is allowed. The stage does
   not change.
5. **Timing.** `hurryTimes(count)` in `bootScript.ts` is a pure function. The
   lines left take `min(HURRY_MAX_MS, count x HURRY_LINE_MS)`, and each line's
   share falls in a straight line from `HURRY_RAMP` parts to 1, so the log
   speeds up. The times are not rounded, or some gaps would grow by 1 ms.

   | constant        | value | override                                |
   | --------------- | ----- | --------------------------------------- |
   | `HURRY_MAX_MS`  | 1200  | raise it to see more of each line       |
   | `HURRY_LINE_MS` | 40    | with fewer than 30 lines left, per line |
   | `HURRY_RAMP`    | 4     | 1 for an even speed                     |
   | `HURRY_HOLD_MS` | 250   | how long the finished log stays         |

   With fewer than 30 lines left, 40 ms a line: 1.2 s for the last 5 lines
   would be no speed-up.

6. **The timers are added, not restarted.** The stage's own timers stay armed
   and the fast ones run beside them, so every line, and the end, comes at the
   earlier of its two times. A press near the end can therefore never make the
   boot longer: restarting a 0.25 s hold 1.4 s into the 1.5 s one would add
   0.15 s. The clock effect does not run again, so each stage is still marked
   once (#124). Both end timers check the stage first, because both can come
   due before React clears either. Override: restart the timers on a press,
   and move the stage marks into their own effect.
7. **Screen readers** would hear seven headers in a second. While hurried, the
   live region says only the last one.
8. **Reduced motion:** one press goes to the desktop, with no racing text.
9. **The logo's hint** is "Press any key to speed up", then "Press again to
   skip" after a press. With reduced motion it stays "Press any key to skip".
   Override: one fixed sentence.
10. **The contact line names LinkedIn**, from `profile.linkedin`:
    `Contact: <email>  <github>  <linkedin>`, with no protocol, `www.` or
    trailing slash. With the field unset the line is as before. Override: drop
    the part.

## Consequences

- A boot with no press is as before, apart from the longer contact line, which
  takes 22 ms more. Measured with `buildBootScript` at random 0.5:

  |          | lines | lines' time | boot-log stage (+1,500 hold) | full boot scheduled (+2,200 fixed) |
  | -------- | ----- | ----------- | ---------------------------- | ---------------------------------- |
  | before   | 56    | 12,032 ms   | 13,532 ms                    | 15,732 ms                          |
  | this ADR | 56    | 12,054 ms   | 13,554 ms                    | 15,754 ms                          |

  These replace the 59 lines and 16.1 s of ADR-0027 and the 54 lines and
  15.4 s of ADR-0028 as today's figures. Both are inside the 11-14 s band.

- A press early in the log reaches the desktop in about 1.85 s: 1.2 s of
  lines, 0.25 s of hold and 0.4 s of fade. It was 0.4 s.
- Getting to the desktop at once now takes two presses at least 0.4 s apart.
  `?boot=skip` and the fast boot are unchanged.
- A trace's `ms` is what a stage scheduled when it started. A press can end the
  stage sooner.
- The contact line is 77 characters, so it wraps on a narrow screen.
- Files changed: `os/boot/**`, `os/store/boot.ts` and its test, and
  `boot.spec.ts`. No other e2e spec presses during a boot.
