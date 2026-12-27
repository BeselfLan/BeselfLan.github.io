# Adding content

All site content lives in `packages/content` and is checked by zod and by
`packages/content/src/content.test.ts`. This page covers adding a project. The
example uses the invented id `my-project`.

## Where content is checked

The check is made while the site is built, not in the browser (ADR-0033).

| Import                     | What it gives                      | Who imports it                        |
| -------------------------- | ---------------------------------- | ------------------------------------- |
| `@beself/content`          | the data as written, and the types | anything, the browser included        |
| `@beself/content/schema`   | the zod schemas                    | tests and Node; type imports anywhere |
| `@beself/content/validate` | `validContent`, the data parsed    | the server-only root layout           |
| `@beself/content/gpt2`     | GPT-2 Chat's contract, no content  | the chat and its service              |

- A bad record stops `npm run build`, also in the site image, which skips the
  type check. The content tests catch it earlier (`content.test.ts`).
- The browser gets the data objects themselves, so they must parse to exactly
  what they are: a trailing space that zod would trim fails the test.
- A new field of a media manifest entry also needs its check in
  `packages/content/src/media.ts`, which the browser uses. It is a type error
  until it has one. Add its rows to `media.test.ts`.

## Add a project

1. **Data object.** Add an entry to `packages/content/src/data/projects.ts`
   with the id `my-project`.
   - Every id in `tech` must exist in `packages/content/src/data/skills.ts`.
   - A featured entry needs 3 to 5 bullets and a known start date.
   - Add the matching row to `INVENTORY` in
     `packages/content/src/content.test.ts`, at the entry's place in `order`:
     the rows pin the order a visitor sees. The test that compares the entry
     list to `INVENTORY` fails until you do, so the steps do not work without
     this line.
2. **Icon.** Add `apps/web/public/icons/entries/my-project.svg`. It is
   required for featured entries, and `content.test.ts` fails without it. The
   file may have ids, and there is no list to keep: the build puts every SVG of
   the folder into the code of the apps that show it (ADR-0036).
   `icons.test.ts` says what is wrong with a file.
3. **Optional video.** `scripts/media/convert.sh` is not in the repo yet; issue
   #12 adds it. Until then, leave `media` out of the entry.
4. **Optional website window.** Add `embed: {}` to show the entry's
   `links.site` in the Browser app. The site must allow being framed (no
   `X-Frame-Options`, no `frame-ancestors`), must use https, and must not be
   this portfolio's own address. `note` is one line under the toolbar. Add the
   row to `EMBEDS` in the content test. The live server shows the site only if
   its origin is in the Content-Security-Policy in `deploy/web/Caddyfile`. List
   a site only while its owner controls the address.
5. **Optional app.** If the project has its own app on this site, add
   `launch: { app: "<app id>", label: "<button text>" }`. The app must be
   registered (`docs/APPS.md`).
6. **Run the tests.** `npm run check`.
