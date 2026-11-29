# ADR-0026: Entry copy is a short description plus measured results, and a skill's usage text is optional

## Status

Accepted 2026-11-29, from the owner's request quoted in #161. It amends plan
1.2, 1.4 and 4.4. `plan.txt` is local and git-ignored, so this file is the
record in the repo.

## Context

The old rules produced bullets that list activity without a result (for
example a count of training iterations with no outcome), and usage text for
skills with nothing behind it. The old rules were:

- Plan 1.2: 3 to 5 bullets per featured entry, and a one-sentence summary.
- Plan 1.4: every featured entry has 3 or more bullets, and every skill is
  used by an entry or has `howIUsedIt`.
- Plan 4.4: `howIUsedIt` is required.

## Decision

1. `Entry.summary` is 1 to 3 sentences: what the project is and what the owner
   did in it. It is shown only in the Projects detail panel and the noscript
   list. Override: shorten each summary to its first sentence.
2. `Entry.bullets` holds 0 to 4 results in the XYZ form ("accomplished X, as
   measured by Y, by doing Z"), and only results that are measured. A featured
   entry may have no bullets, and the schema no longer requires one. A featured
   entry still needs a known start date. Override: un-feature the entries with
   no bullets.
3. `Skill.howIUsedIt` is optional. On a skill an entry uses, it is first
   person, 2 to 3 sentences, and names one of those entries. When it is unset,
   the Skills panel shows the description and no "How I've used it" heading. A
   skill may have neither an entry nor `howIUsedIt`. Override: restore the text
   for any skill.

## Consequences

- `schema.ts`: the field is optional, and the rule that a featured entry needs
  a bullet is gone.
- `content.test.ts` checks the counts and lists the 12 description-only skills
  by id.
- `SkillPanel.tsx` renders the section only when the text is set.
- Code that reads `howIUsedIt` must handle `undefined`. `skills.spec.ts` reads
  Python's text with `!`, which is safe because `content.test.ts` requires it
  to be set.
- `docs/CONTENT.md` still states the old bullet rule until #26 updates it.
