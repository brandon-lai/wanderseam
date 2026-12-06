# Phase 2 gate: pre-registration

Written and committed before any gate run, before the gate's seeds exist and before any
judge has seen a cut. Nothing in this file changes after results are seen. If the design
turns out to be invalid, a new pre-registration is written in a new file, and the report
says so. It follows the Phase 1 gate's design ([phase-1-preregistration.md](phase-1-preregistration.md))
wherever the two can match.

## The gate

PRD roadmap, Phase 2: "The knife: thread fabric, cut, tear and heal; the rift shows a flat
colour." Gate: "Cutting still feels good after 20 cuts in a row."

Read here as three things, all of which must hold:

1. **Every cut looks right**: on three world seeds nobody tuned against, twenty cuts in a
   row each, no cut is called broken or ugly by a majority of fresh judges, who do catch
   cuts planted to be broken.
2. **The twentieth cut behaves as the first did**: every cut becomes what it should, opens,
   seals the one before, and costs no more than the first five did, with no long task, no
   page error and no failed check, on WebGPU, on WebGL2 and under reduced motion.
3. **Brandon plays it** and says cutting feels good (see "After a passing round").

Sound is not part of this gate: there is none yet (Brandon's call; the PRD's tearing sound
comes with Phase 4's audio).

## The build under test

- A commit on the `phase-2` branch at or after the one that adds this file: the **gate SHA**,
  recorded for each round.
- The production bundle: `npm run build`, served from `dist/` by
  `npx vite preview --port 5392 --strictPort`. The same files Vercel serves.
- Google Chrome on this Mac, headless with the real GPU, driven over CDP (`tools/cdp.mjs`,
  `gpu: true`). Viewport 1440×900 CSS pixels at device pixel ratio 1.
- WebGPU for the judged sessions: `tools/cuts.mjs` stops if `window.__ws.backend` is not
  `WebGPU`. One session on WebGL2 (`?gl=2`) and one under emulated
  `prefers-reduced-motion: reduce`, for the automated checks.
- One GPU job at a time on this Mac, with the load average recorded at each session's start
  and end.

## Seeds

- Recipe: Lone Tree Meadow (the only recipe so far).
- Three seeds, drawn by
  `node tools/gate1-seeds.mjs --prereg=docs/gates/phase-2-preregistration.md --skip=648952733,3775892196,1890345785`
  after this file is committed, exactly as Phase 1 drew its own:
  - the drand quicknet beacon (chain `52db9ba7…e971`), at the first round whose time is at
    least 60 s after the committer time of the commit that adds this file;
  - the tool checks that the beacon's randomness is SHA-256 of its signature;
  - seed *i* is the first four bytes of SHA-256(`<randomness hex>:<i>`) as an unsigned
    big-endian integer, for *i* = 1, 2, 3, …, skipping 0, every seed used in development
    (1 to 12 and 20251204), the Phase 1 gate's three seeds (`--skip`) and repeats, until
    there are three: **S1, S2, S3** in the order drawn.
- The draw is recorded in `docs/gates/phase-2/seeds.json` and committed before the first
  gate session.
- The seeds are never re-rolled or replaced, and every round uses the same three.

## The sessions

Per round, on the gate SHA, in this order, one at a time:

```sh
# The three judged sessions, and each seed's four planted sessions
node tools/cuts.mjs --seed=S --url=http://localhost:5392/ --out=local/p2/gate/rN/S/session --video
node tools/cuts.mjs --seed=S --url=http://localhost:5392/ --out=local/p2/gate/rN/S/plant-P --cuts=4 --no-age-heal --plant=P
#   for S in S1 S2 S3, and P in none slab shards box
# The two sessions for the automated checks only
node tools/cuts.mjs --seed=S1 --url=http://localhost:5392/ --out=local/p2/gate/rN/gl2 --gl=2 --video
node tools/cuts.mjs --seed=S2 --url=http://localhost:5392/ --out=local/p2/gate/rN/reduced --reduced --video
```

A **session** is twenty cuts in a row, driven through the test hook
(`window.__ws.play.knife`) the way the mouse makes them: the right button held to draw the
knife, then a left-button drag across the screen, released. It is fixed by the seed
(`tools/cuts.mjs`, its `plan()`, from a PRNG seeded by the world seed alone):

- each cut is one of:
  - **a dragged doorway** (30%): 2.3 to 2.9 m long, within 22° of vertical, drawn up, or
    down (30% of them), bowed up to 0.15 m;
  - **a window** (40%): 0.8 to 2.4 m at 48° to 90° from vertical, or (30% of them) 0.8 to
    1.5 m within 25° of vertical (too short for a doorway); half of them bowed up to 0.3 m;
  - **a quick doorway** (10%): F held, Space tapped;
  - **a scratch** (10%): 0.15 to 0.35 m, which must only shimmer;
  - **a window straight across** (10%; never the first cut): about 1.6 m across the
    middle of the plane, 1.2 to 1.9 m up, tilted up to 0.3 m and bowed up to 0.2 m, where
    the last rift most likely is;
- each drag takes 220 to 650 ms (a scratch 120 to 250 ms);
- after each cut the knife stays drawn for a pause of 1.3 to 2.6 s (after a scratch, 0.4 to
  0.9 s); then, after 30% of cuts (not the last), the knife is sheathed and the figure
  walks 2.5 to 5.5 s in a direction up to 60° off the camera's, and draws the knife again;
- if the knife refuses (a wall closer than 1 m), the camera turns away (a 260 px look drag)
  until it doesn't, at most six times, and the turns are logged;
- after the twentieth cut the knife is sheathed and the session waits for the open rift to
  heal by itself (20 s after it was cut, then its 1.5 s seal and 0.6 s fade).

Each cut gets a **strip**: from the page's screencast (every composited frame, JPEG q85,
1440×900), the first frame swapped at or after its release and 60, 200, 500 and 1200 ms
after (their actual offsets recorded). A **planted session** is the same seed's first four
cuts with a fault planted in what the knife draws (`&knife=P`, `src/switches.ts`):

| Plant | What it does |
| --- | --- |
| `none` | the cut lands and nothing is drawn: no slash, no tear, no opening |
| `slab` | the threads are drawn nine times wider and opaque: a solid cream slab |
| `shards` | the opening's outline jitters up to 0.8 m every frame: flickering blue shards |
| `box` | the opening fills the whole 4 m patch: a blue square |

The 20-cut sessions' videos (H.264, 4 Mb/s, 30 fps) are kept locally, not committed. A
session that doesn't complete (a tool error, a browser crash) is rerun from the start on the
same seed and build, before any judge sees that seed's cuts, and the report says so.

## Judging

- **What a judge sees**: one seed's **cards**. A card is one cut. Its session's cuts are
  every cut but the scratches (which are meant to draw nothing). Each planted session gives
  one card: a cut drawn at random from its non-scratch cuts at encoding.
- **A card** (`tools/gate2-judge.mjs encode`): the strip's five frames, each cropped round
  the knife's plane (its reach, 4.4 m across and from 0.3 m below the ground to 3.6 m above,
  on screen at release; 16:10, 10% to spare, at least 480 px wide, the whole frame if it
  doesn't fit), plus the whole frame at 1200 ms: six cells of 640×400 (lanczos3), 3×2, each
  labelled with its time, and the card's ID in a strip along the bottom. JPEG q90.
- Each card gets a random 6-hex ID, new every round, and each judge's copy a random 8-hex
  file name. For each judge the seed's cards go in a fresh random order into a new `/tmp`
  folder that holds only that judge's cards.
- **Five judges per seed per round**, each a fresh subagent with no conversation history,
  started through this CLI's task tool as agent type `explore`, with its model set
  explicitly: claude-opus-5.5, claude-sonnet-5.5, gpt-6.2-sol, gemini-4-carbon, grok-4.7.
- **Substitutes**, used in this order if a judge's answer can't be scored: gpt-6.1-sol,
  gemini-4-argon, claude-haiku-5.5, gpt-5.6-sol. Every substitution is reported.
- Each judge gets the prompt below and nothing else: no PRD, no code, no hint which cards
  are which.
- The ID-to-card mapping and the prompts are kept outside the repository, in the build
  session's private folder, until every judge in the round has answered.
- Every round uses new judges, never one that has seen an earlier round.

## The prompt (exact)

The only part that varies is the list of cards.

```text
You are judging a knife in a quiet, painterly third-person game. A small figure in a straw hat draws a knife and slashes the air in front of them, and the slash cuts the world open like cloth: the cut shows as a bright line, then the world tears along it into a lattice of fine pale threads that pull apart, fray and sway, and the opening shows a flat deep-blue colour (for now a stand-in for another world). A long, nearly upright cut opens a doorway from the ground up; a shorter or slanted one opens a window in the air. Each new cut seals the one before, so an older opening may be closing nearby.

Each card below is one cut. Its six frames are: the moment the cut is released (the world holds still for an instant), then 60, 200, 500 and 1200 ms after, each cropped round where the cut is; and the whole screen at 1200 ms. Each card's six-character ID is in the strip along its bottom.

Look at every card listed below, using your file-viewing tool on each one. Do not open, list or search any other file or folder, and do not run any commands.

Cards (path, then its ID):
<one line per card: its path, then its ID>

For each card, decide whether the cut is:
- ok: it works and looks good, a cut you would enjoy making again and again in a finished game of this kind;
- broken: it doesn't work, for example nothing happens, no opening appears, or the opening or threads are missing, misshapen, misplaced or glitching;
- ugly: it works, but something about it looks wrong or unpleasant, for example harsh, cluttered, muddy, hard to read or out of place in the painting.

Reply in exactly this format and nothing else, one line per card, every ID exactly once:
<ID>: ok
<ID>: broken - <one line on why>
<ID>: ugly - <one line on why>
```

## Scoring

- A card is **flagged by a judge** when the judge's line for it says `broken` or `ugly`.
- An answer **can't be scored** if the judge's run fails or returns nothing, a line is
  missing for any card it was given, it names an ID it wasn't given, it gives one ID two
  different verdicts, or it says (outside its verdict lines) that it couldn't view the
  cards. Each judge that can't be scored, substitutes included, is replaced by the next
  substitute, until five are valid or the substitutes run out.
- Answers are saved verbatim before scoring and never edited. The parser accepts the
  format's small variants (Markdown bold or code fences, a dash or colon after the ID).
- **Majority**: more than half of the valid judges for that seed (three of five). A seed
  needs at least three valid judges; with fewer once the substitutes run out, the round is
  invalid.
- **Valid**: for every seed, at least **3 of its 4 planted cards** are flagged by a
  majority. If any seed falls short, the round is **invalid**: neither a pass nor a fail.

## Automated checks

Every one of the five 20-cut sessions (S1, S2, S3, WebGL2, reduced motion) must pass all
of these (`summary.json` and `cuts.json` from `tools/cuts.mjs`). The planted sessions are
not checked.

| Check | Passes when |
| --- | --- |
| Each cut | no cut has a failure: a scratch lands nothing; every other cut lands, becomes what it should (a doorway or a window), has an open rift 1 s after release at least 0.9 m wide for a doorway or 0.2 m for a window, and if a rift was open when it was cut, that rift is sealing 1 s after |
| The end | after the last rift heals by itself, nothing the knife draws is left (no rift, no thread) |
| The hook's checks | zero failures of every check in `src/play/checks.ts` (the Phase 1 gate's step and frame checks) on every physics step and frame of the session |
| Page errors | none |
| Long tasks | none: no main-thread task of 50 ms or more after play starts (`PerformanceObserver`, `longtask`) |
| Frames | no frame over 50 ms, and at most 3 over 25 ms |
| The knife's cost | its time per frame (fabric, threads and opening) at p99 at most 1.0 ms, and at most 3.0 ms on any frame |
| No drift | over the 1.5 s after each landed cut's release, the median across the last five landed cuts of the p95 frame time is no more than 1.0 ms above the first five's, and of the knife's worst frame no more than 0.5 ms above |
| Finite | no non-finite value in any frame's record (the figure's share of the frame excepted, which this tool doesn't measure) |
| Threads | the most threads drawn in a frame stays under the buffer's 10 000 |

## The pass rule

A round **passes** when all of these hold:

1. it is valid;
2. **no real card** (a cut of S1, S2 or S3) is flagged by a majority;
3. **every automated check passes** on all five 20-cut sessions.

Otherwise it **fails**.

## After a passing round

Brandon plays the gate SHA's production build, cutting as he likes, at least twenty cuts in
a row. What he says is recorded in the report. If he says cutting doesn't feel good, that
round counts as failed, and the next round follows the rules below.

## Rounds

- Round 1 judges the first gate run. After a failed round, the game may be revised (its
  source and assets). The test does not change: not the sessions, plants, cards, prompt,
  thresholds, models or pass rule. A bug fix to a tool that doesn't change what it measures
  is allowed and reported.
- Each new round reruns every session on the new gate SHA, with fresh judges and new IDs.
- At most three revisions, so at most four rounds. If round 4 fails, the report says so
  honestly and Brandon decides what happens next. A failed gate is never called passed.
- Every round is reported, pass or fail.

## Records

- **Committed** to `docs/gates/phase-2/round-N/`:
  - every judge's raw answer, with its model, and its prompt;
  - the score table and the ID-to-card mapping (after every judge has answered);
  - every card, in cut order, labelled with what it is (half size);
  - each 20-cut session's `summary.json` and `cuts.json`.
- **Local and gitignored** (`local/p2/gate/`), with their paths in the report: the videos,
  the frame traces (`trace.jsonl`), the strips at full size and the planted sessions.
