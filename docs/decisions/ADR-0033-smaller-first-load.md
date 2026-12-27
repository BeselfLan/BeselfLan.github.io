# ADR-0033: A smaller first load: no Zod in the browser, light animations, inlined styles

## Status

Accepted 2026-12-26 for #218, from the owner's request for less bloat and a
faster first load. It amends:

- plan D9: Zod checks content at build time and in tests, not in the browser;
- plan D6: animations use `m` elements with a small feature set;
- plan 8.3: the first-load limit is 223,000 bytes of gzip, counted and checked
  as below.

`plan.txt` is local and git-ignored, so this file is the record in the repo.
The main session amends the plan after the merge.

## Context

The first load was 264,569 bytes of JavaScript (gzip). About 30,000 of them
were Zod, checking again content that the build had already checked, and most
of `motion`'s features had no user: the site only fades and slides.

## Decision

1. **Content is parsed at build time.** `@beself/content` is plain data and
   types, `./schema` the schemas, `./validate` the parsed content. The
   server-only root layout imports `./validate`, so `next build` throws on a bad
   record. That holds in the site image, which skips the type check (ADR-0030).
   Override: import `./validate` where the data is read.
2. **The browser uses hand-written guards.** A media answer is checked by
   `isMediaManifestEntry` (`packages/content/src/media.ts`), whose tables are
   typed from the schema; `media.test.ts` runs both over one table. The stored
   settings are checked against `SETTINGS_OPTIONS`, one table that also gives
   the type and the defaults, so there is no schema to compare it with. The
   stored key and shape did not change.
3. **`m` elements with `domMin`** (animation, exit and the renderer), through
   `OsMotion` inside `Screen` and `Laptop`, wrapped from outside so a resize or
   a boot stage does not re-render every animated element. No layout, drag or
   gesture feature is loaded. Override: one word in `OsMotion.tsx`
   (`domAnimation` or `domMax`).
4. **The styles are inside the HTML** (`experimental.inlineCss`). Override:
   delete that line.
5. **One hook**, `useOsReducedMotion` (`os/store/reducedMotion.ts`), for the
   boot and the desktop. The desktop now follows a change of the system setting
   at once. Apps and `WindowFrame` keep motion's `useReducedMotionConfig`.
6. **The two Ubuntu Mono files stay preloaded.** The boot log is the first text
   a visitor reads and uses both weights, so the font would visibly swap.
7. **Guards.** ESLint reports `zod`, the content package's deep imports, the
   full `motion` and a prop whose feature is not loaded. `index.test.ts` loads
   the content with a `zod` that throws. `tests/e2e/first-load.spec.ts` reads
   the built export: the size, no `_zod` in any script, the styles in the HTML.

## The limit

The size is every `<script src>` of `out/index.html` without `noModule`, gzip
level 9, in bytes. The limit is the size when it was set, 220,558, up to the
next 1,000, plus 2,000. It never goes above 225,000. The browser suite is where
it is enforced, and GitHub runs that suite in the `browser` job (ADR-0037).

## Measured

On 2026-12-26, against `v2` at 156e5b5, served as the image serves it (Brotli,
HTTP/2), medians of 5 runs. The phone profile is 4x CPU, 150 ms and 1.6 Mbit/s.

|                                  | before    | stylesheets linked | inlined   |
| -------------------------------- | --------- | ------------------ | --------- |
| first-load JavaScript, gzip      | 264,569 B | 220,558 B          | 220,558 B |
| `index.html`, raw                | 26.9 KB   | 26.7 KB            | 170.6 KB  |
| phone, first paint               | 1104 ms   | 1072 ms            | 372 ms    |
| phone, desktop ready             | 2675 ms   | 2411 ms            | 2333 ms   |
| phone, blocked main thread       | 420 ms    | 325 ms             | 248 ms    |
| phone, repeat visit, first paint | 300 ms    | 300 ms             | 312 ms    |
| phone, repeat visit, blocked     | 411 ms    | 300 ms             | 278 ms    |
| desktop, first paint             | 276 ms    | 272 ms             | 208 ms    |

"Desktop ready" is with the boot skipped. Inlining was to be left out if it
broke a page, made a repeat visit's first paint on the phone over 50 ms worse,
or its blocked main thread over 10% worse. None of the three happened.

## Consequences

- Content records are the data files' own objects, not copies made by Zod. No
  code may change one.
- After a deploy that leaves the styles alone, a returning visitor downloads
  them again inside the HTML, about 10 KB with Brotli.
- A client without Brotli gets a much larger first HTML, about 39 KB of gzip,
  because the styles are in it three times and gzip cannot see that far back.
- `next dev` still links its stylesheets; the two exports inline them.
