# How fast the site is, and how fast it could be

Opening the site, deploying it and testing it: before the speed work of December
2026 (e527c36), now (4c19484), and the least it could be. Measured on 2026-12-27
on an AMD EPYC-Rome with 8 cores, in Chromium 156 without a graphics card.

## The answer

| | Before | Now | Limit | Kind of limit |
| --- | --- | --- | --- | --- |
| Phone: first paint | 1,232 ms | 392 ms | | measured only |
| Phone: the desktop is ready | 3,192 ms | 2,611 ms | 1,369 ms | proven, as built |
| Phone: a link to Projects | 3,372 ms | 2,856 ms | 1,369 ms | proven, as built |
| Phone: opening Projects | 529 ms | 193 ms | 152 ms | floor of this design |
| Desktop: first paint | 288 ms | 220 ms | | measured only |
| Desktop: the desktop is ready | 868 ms | 787 ms | 267 ms | proven, as built |
| Desktop: a link to Projects | 993 ms | 918 ms | 267 ms | proven, as built |
| Desktop: opening Projects | 336 ms | 153 ms | 135 ms | floor of this design |
| Deploying a small change | [20.8 s][d216] | 7.7 s | 6.8 s | floor of this design |
| `npm run check` | [73.6 s][d214] | 28.1 s | 24.4 s | proven, as run |
| Web unit tests | [48.4 s][d214] | 19.2 s | 16.8 s | proven, as run |
| Browser tests | [636 s][d215] | 118.5 s | 99.8 s | proven, as run |

"Now" comes from the commands under [Use it](#use-it): medians of five, of three
for `npm run check` with warm caches (41.7 s without). A second run agreed within
3%. The tests ran once, the browser tests with the site already built (141.4 s
without). Linked figures are from earlier issues.

**What is left to gain:** most of all the first load on a phone, 1.2 s above its
limit. Over half of that is the phone running our scripts, and a quarter is
fonts. Opening an app has little left but the window's fade. Of a deploy, about
1 s is our own code; the rest is Next and Docker.

**What did not get better:** opening an app a second time takes as long as
before. A deploy took [7.2 s][d216] when #216 ended, a little less than now. The
first one after other work misses the goal of 8 s (10.8 s in this session).

## Three kinds of limit

- **Proven:** worked out from steps that cannot overlap. The sizes and lengths
  are measured, the rest is argued. It holds for the site as it is built and the
  tests as they are run. Fewer bytes, a file named earlier or put into the HTML,
  shorter tests, or more of them at once lower it.
- **Floor of this design:** measured with as little of ours as possible. No proof:
  another design could be faster. **A deploy and opening an app have only this.**
- **Measured only:** a time, with no claim about how low it could go.

## The proofs

### Opening the site

The benchmark imitates a slow line. On the phone, a round trip (from asking for a
file to its first byte) takes 150 ms and 209,664 bytes cross in a second; on the
desktop 40 ms and 1,310,720 bytes. "Ready" means that the wallpaper and the dock
are on the screen with their pictures, at rest.

1. The HTML names ten scripts. None can be asked for before the first byte of
   the HTML is here: one round trip.
2. The first byte of a script takes another round trip. Then all ten must cross.
   The HTML may still be arriving meanwhile, so its bytes are not added.
3. The scripts draw the desktop and ask for its five pictures, which the HTML
   does not name: a third round trip, then their bytes.

| | Phone | Desktop |
| --- | --- | --- |
| Three round trips | 450 ms | 120 ms |
| Scripts, 190,777 bytes | 910 ms | 146 ms |
| Pictures, 1,871 bytes | 9 ms | 1 ms |
| **The least it can take** | **1,369 ms** | **267 ms** |

On this build each step waits for the one before, so no order of requests is
faster. With any one of the scripts held back, no dock came and no picture was
asked for. If the HTML named the pictures, a load would not need the third round
trip: 1,219 and 227 ms, for two round trips and all 192,648 bytes.

- **The tool's `min` is not this limit.** `minimumMs` (`profiles.ts`) goes by
  the order it saw: what had arrived before a request counts as needed for it.
  On the phone its lowest of five is 1,369. On the desktop it is 278, because the
  HTML had always ended before a script was asked for. Nothing forces that.
- **A link** goes through the same steps. A script asks for its app's code, so
  the third round trip stays even with the pictures named. The limit leaves that
  code out: for Projects it would add 37 ms on the phone (7,674 bytes).
- **The imitated line** leaves out the connection's set-up, usually two more round
  trips on a first visit. Files came up to 1.9 ms sooner than the sum allows.

### The tests

A worker runs one test file (or one browser test, or one job) at a time, and
none is split. So a run takes at least as long as its longest piece, and at
least all the work divided by the workers. The larger of the two is the limit.

| | All the work | At once | Work / at once | Longest piece |
| --- | --- | --- | --- | --- |
| Web unit tests | 67.2 s | 4 | **16.8 s** | 5.9 s |
| Browser tests | 399.3 s | 4 | **99.8 s** | 39.1 s |
| `npm run check`, 12 jobs | 48.8 s | 2 | **24.4 s** | 20.8 s |

This is a proof for these lengths, not for every machine. The unit tests' work is
what one worker needs alone, assuming that neighbours make no file quicker. The
other two were timed with neighbours, so on a quieter machine they can be lower.

## What fills the gap

**A first load,** in ms, from one-off browser traces: the visits closest to the
first table, of five and three. The stretches follow one another, so they add up.

| Stretch | Phone | Limit | Over | Desktop | Limit | Over |
| --- | --- | --- | --- | --- | --- | --- |
| Until the last script is here | 1,644 | 1,210 | 434 | 328 | 226 | 102 |
| Scripts run, until they ask for pictures | 679 | 0 | 679 | 152 | 0 | 152 |
| Pictures arrive, the dock slides in | 290 | 159 | 131 | 300 | 41 | 259 |
| **Ready** | **2,613** | **1,369** | **1,244** | **780** | **267** | **513** |

- **First, on the phone:** five fonts share the line, 67,004 bytes or 320 ms. The
  scripts are asked for after 232 ms, not 150. The rest is small gaps.
- **Last:** the pictures and the dock's slide of 300 ms overlap, so their times
  cannot be added. The dock came to rest 13 ms after the pictures were drawn on
  the phone, and 128 ms after on the desktop.
- **A link** ends with the short boot's 400 ms fade instead: in six traced visits
  the app was on the screen 6 to 27 ms after it.

**Opening an app** (`load`), in ms from the click until it is seen clearly:

| | Phone: before | now | now, again | Desktop: before | now | now, again |
| --- | --- | --- | --- | --- | --- | --- |
| Projects | 529 | 193 | 176 | 336 | 153 | 143 |
| Skills | 376 | 214 | 182 | 339 | 155 | 138 |
| Video Player | 604 | 303 | 159 | 397 | 136 | 135 |
| Terminal | 332 | 155 | 157 | 328 | 135 | 135 |
| Browser | 343 | 164 | 152 | 323 | 139 | 135 |

About and Hello are in between, and the lowest "again" is the floor. The window
fades in for 120 ms and the screen changes every 16.7 ms, so the fade is over at
the eighth change, after 133 ms. Little else is left, so a first and a second
opening are now close. Only Video Player on the phone waits for a picture.

**A deploy** is a build of 5.8 s and a swap of 1.9 s, in which Docker replaces
the container and waits for its answer. With an almost empty app the build takes
4.9 s and the swap the same. A first build after other work took
[8 to 15 s][p236] and read more from the disk. That fits a compiler that is no
longer in memory, but it is not proven.

**The tests:** 35 of the 263 browser tests run two at a time, to save memory.
`npm run check` starts its longest job near the end. GitHub also runs the browser
tests for every pull request, in about 4 minutes.

## Slow on purpose

- **The boot,** 15.8 s on a computer's first visit (ADR-0029). "Ready" is timed
  without it. Phones and links get a 400 ms fade instead; with that, a phone was
  ready after 2.8 s in three traced visits.
- **The window's fade,** 120 ms, **the dock's slide,** 300 ms, and **apps fetched
  early,** so that a first opening waits for no code (ADR-0032).

## What would go lower, and what it costs

Proposals, none of them decided. "Tried" means measured on a changed copy of the
build, medians of five visits (#220). The other gains are sums, and a trial can
differ: the slide costs the phone 80 ms, not only the 13 ms above.

| Change | Gain | Cost |
| --- | --- | --- |
| Run less script at the start | phone 679 ms, the second stretch above | Much work. Floor of this design, an almost empty page on Next: 1,247 ms, desktop 276 |
| Fetch the two Ubuntu Mono fonts later | phone 113 ms: 23,732 bytes on its line | The boot log changes font while it is read (ADR-0033) |
| A shorter fade before a link's app | phone 196 ms, desktop 230: the longest from the last picture drawn to the app shown, in six traced visits | A harder cut |
| No slide of the dock | tried: phone 80 ms, desktop 132 | A plainer start |
| Name the five pictures in the HTML | tried: nothing alone, 175 ms on both without the slide | A second list to keep right. A visitor's saved wallpaper may be another one |
| A shorter window fade | phone 121 ms, desktop 50: Video Player again, seen minus drawn (159 − 38, 135 − 85) | Windows pop in |
| A page for each app that names its code | none today | The code is already there 0.5 to 0.7 s before the app shows |
| Web tests earlier in `scripts/check.ts` | 3.7 s (28.1 − 24.4) | More memory at once; the host stops a job at 3 GB |
| Deploy files to a folder, without an image | most of the 1.9 s swap, untried | No rollback to an older image |

## Use it

Both `bench` commands need Docker, and `load` needs a build (`npm run build`).
`deploy` takes the last commit and leaves the live site alone.

```sh
npm run bench -- load                      # 5 min
npm run bench -- load . ../other-checkout  # a feature, before and after
npm run bench -- load --check              # exit 1 when over a budget
npm run bench -- deploy                    # 1 min
npm run check                              # each job's time; their sum is the work
npm run test -w apps/web                   # -- --maxWorkers=1 gives the work
npm run test:e2e > e2e.log                 # each test's time, and the work:
grep -oE '\([0-9.]+m?s\)$' e2e.log | tr -d '()' | awk '/ms$/ {t += $0 / 1000; next} {t += $0} END {print t}'
```

- **To change a budget,** run `load` twice and put the higher median plus 25% in
  `apps/bench/src/budgets.ts`. Times count only on the processor named there.
- **A new app with a dock icon or a tile needs nothing,** and shares one budget.
  Others in the site's registry need a line in `apps/bench/src/registry.ts`.
- **"Noisy"** marks a figure whose lowest and highest are over 25% of the median
  apart, mostly because the machine had other work. Run it again alone.
- **One-off trials** (the traces, the held-back scripts, the almost empty app)
  have no command. Issue #220 describes them.

## Not measured

GPT-2 Speed Test (it has no line in `registry.ts`), Safari, Firefox, a real phone,
a graphics card (probably quicker), setting up the connection, and Cloudflare.

[d214]: https://github.com/BeselfLan/BeselfLan.github.io/issues/214#issuecomment-8098057383
[d215]: https://github.com/BeselfLan/BeselfLan.github.io/issues/215#issuecomment-8098594517
[d216]: https://github.com/BeselfLan/BeselfLan.github.io/issues/216#issuecomment-8100664520
[p236]: https://github.com/BeselfLan/BeselfLan.github.io/pull/236
