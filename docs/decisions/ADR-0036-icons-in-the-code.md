# ADR-0036: The entry icons are in the code, drawn into the page

## Status

Accepted 2026-12-27 for #230.

## Context

The first open of Projects asked for one icon file for each featured entry. On
the simulated phone it was fully seen after 350 ms, against 174 for a second
open.

## Decision

1. **The build carries the text of every SVG of `public/icons/entries`** in the
   code of the apps that show them (`lib/entryIcons`, one `import.meta.glob`).
   `next.config.ts` has a rule that reads `?raw` as text. The files stay, and a
   new icon is still "put the file in the folder".
2. **`os/ui/SvgIcon` draws the text into the page.** It is put in as HTML, so it
   must be the repository's own. `icons.test.ts` lists the elements and
   attributes an icon may use, shapes, gradients and clips, and lets `href` and
   `url()` point only into the file. So an icon cannot run, load or cover
   anything. A name joins the lists only if it can do none of the three. Ids
   get `useId` added, so two pictures never share one.
3. **Projects and the Browser's start page use it.** Without it the Browser
   would ask for files that Projects no longer leaves in the cache. An address
   with no SVG in the code is an `<img>`, as before.
4. **The glob takes whole modules.** With `import: "default"`, Turbopack 16.4.5
   renames a text module's export in a build and still reads `default`, so every
   icon silently fell back to its file. Only the browser tests see this.

The dock and the App Grid are part of the first load, where the rough trials of
#230 showed no gain. Skills has no icon files.

**Override:** to shut the pictures inside an `<img>` again, give `Icon` the
address `"data:image/svg+xml," + encodeURIComponent(svg)` in `EntryPicture`,
and change the tests that look for `[data-svg-icon]`.

## Measured

Projects, first open, medians of 5 visits in ms, `drawn / seen`, `apps/bench`
on dba308b and on this change built on it:

| | before | drawn in the page | `data:` |
| --- | --- | --- | --- |
| Phone | 364 / 364 | 129 / 192 | 194 / 214 |
| Desktop | 196 / 196 | 154 / 156 | 162 / 163 |

Opened again, it is fully seen after 174 to 175 ms on the phone. Two later runs
on the phone, of 5 and 11 visits, saw the first open fully after 208 and 209 ms,
so it is 17 to 34 ms behind a second open and the 30 ms of #230 are not met in
every run. No file is waited for any more. What is left is the first drawing of
the app, after which the window still fades in.

`data:` was to be taken if it came within 10 ms of the drawn version in both
figures on the phone. It did not.

## Consequences

- A changed icon changes the code files of two apps, Projects and the Browser,
  which each grow by 2.2 KB of gzip.
- **The search asks for its icons itself.** It keeps the separate files, and no
  longer finds them in the cache after Projects was opened.
- A new folder of SVGs is one `import.meta.glob` line where it is used.
- Safari and Firefox were not tried.
