// What the content lists, for a test that needs ids or counts. Both read the
// raw records and never call featuredEntries(), entriesByKind(), bootGroups(),
// skills() of the provider or an app's filter, because the tests check those:
// the test states the rule itself. packages/content/src/content.test.ts pins
// the real records and their order.
import { content, type Entry, type Skill } from "@beself/content";

/** The ids of the entries `keep` accepts, in `order`. */
export const listed = (keep: (e: Entry) => boolean = () => true): string[] =>
  content.entries
    .filter(keep)
    .toSorted((a, b) => a.order - b.order)
    .map((e) => e.id);

/** The skills `keep` accepts, in the order they are written. */
export const listedSkills = (
  keep: (s: Skill) => boolean = () => true,
): Skill[] => content.skills.filter(keep);
