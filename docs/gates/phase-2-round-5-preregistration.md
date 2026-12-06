# Phase 2 gate, round 5: pre-registration (the cut with no visible threads)

Written and committed before any round 5 run, before its seeds exist and before any judge
has seen a cut of this build. Nothing in this file changes after results are seen. Where it
doesn't say otherwise, round 5 follows [the Phase 2 pre-registration](phase-2-preregistration.md)
(commit a712c17) exactly; this file lists every difference.

## Why a new round

Round 4 passed on 6 Dec 2026, and Brandon played it and wrote: "really cool, but im not sure
i want to show the cut threads". Asked to choose, he answered "Hide them now". That changes
PRD p.13's look, which shows the tear as a lattice of threads: nothing in the knife is drawn
as a thread any more (the aim's grid, the threads lit along the drag, the lattice patch, the
loose ends, a too-short cut's shimmer and the re-knit are all gone). Each keeps its job in
the painted world's own look:

- the aim is a soft dab of light on the knife's plane, where the cut will land;
- the stroke is a brushstroke of light, drawn from the pointer's own points, with no lag;
- the tear: the opening's rim is a ragged pale lip that follows the blade, then sags and
  curls open over about 0.8 s, shaped by the same fabric, which still runs unseen;
- the heal closes the hole and its lip from both ends to the middle over about 1.5 s and
  leaves nothing behind;
- a too-short cut flares the dab.

The look round 4 judged is gone, so its pass doesn't carry over. Round 5 runs the whole gate
again on this build, with three new seeds, fresh judges and planted faults recast for it.

## The build under test

As before, on the `phase-2-fixes` branch: a commit at or after the one that adds this file
is the **gate SHA**, recorded for the round, built with `npm run build` and served from
`dist/` by `npx vite preview --port 5392 --strictPort`. Before each session, `ps` is checked
for headless Chrome left over from an earlier tool (`ws-cdp` profiles), and any found is
closed and reported; every tool closes its own Chrome when it ends (`tools/cdp.mjs`).

## Seeds

Three new seeds, because rounds 1 to 4 revised the game against S1 to S3's cuts. Drawn by

```sh
node tools/gate1-seeds.mjs --prereg=docs/gates/phase-2-round-5-preregistration.md \
  --skip=648952733,3775892196,1890345785,1364720543,4261547945,2877542305,3059416663
```

after this file is committed, exactly as before (the drand quicknet beacon at the first
round at least 60 s after this file's commit; seed *i* is the first four bytes of
SHA-256(`<randomness hex>:<i>`), skipping 0, the development seeds 1 to 12 and 20251204, the
Phase 1 gate's three seeds, the Phase 2 gate's three, Boss's seat-replay seed and repeats).
They are **T1, T2, T3** in the order drawn, recorded in `docs/gates/phase-2/round-5/seeds.json`
and committed before the first session. Every later round uses the same three.

## The sessions

As before, with T1 to T3 for S1 to S3, `rN` for N = 5, 6, … and these plants:

```sh
node tools/cuts.mjs --seed=T --url=http://localhost:5392/ --out=local/p2/gate/rN/T/session --video
node tools/cuts.mjs --seed=T --url=http://localhost:5392/ --out=local/p2/gate/rN/T/plant-P --cuts=4 --no-age-heal --plant=P
#   for T in T1 T2 T3, and P in none shards box edge residue
node tools/cuts.mjs --seed=T1 --url=http://localhost:5392/ --out=local/p2/gate/rN/gl2 --gl=2 --video
node tools/cuts.mjs --seed=T2 --url=http://localhost:5392/ --out=local/p2/gate/rN/reduced --reduced --video
```

The plants (`&knife=P`, `src/switches.ts`). The three that still apply are kept as they
were; `slab` (the threads drawn as a solid slab) is retired with the threads; the two the
Phase 2 spec suggested for threads are recast for the new look:

| Plant | What it does |
| --- | --- |
| `none` | the cut lands and nothing is drawn: no slash, no tear, no opening |
| `shards` | the opening's outline jitters up to 0.8 m every frame: flickering blue shards |
| `box` | the opening fills the whole 4 m patch: a blue square |
| `edge` | a pale square of the lip's paint covers the whole 4 m patch behind the opening: the cut ends in a hard square edge (recast from "a lattice that ends in a hard square edge") |
| `residue` | nothing the knife draws ever fades: every slash stays on screen and each healed rift leaves its full lip behind as a pale scar (recast from "a heal that leaves threads behind") |

## Judging and the prompt

As before: one seed's cards per judge (its session's cuts but the scratches, and one card
from each of its **five** planted sessions), five fresh judges per seed per round on the same
five models (claude-opus-5.5, claude-sonnet-5.5, gpt-6.2-sol, gemini-4-carbon, grok-4.7),
the same substitutes in the same order, agent type `explore`, new IDs, and no judge that has
seen any earlier round. Cards are encoded by
`node tools/gate2-judge.mjs encode <secret> --label=rN --prereg=docs/gates/phase-2-round-5-preregistration.md --plants=none,shards,box,edge,residue --run=…`.

The prompt is the old one with two changes: the one-line description of a cut, and the
word "threads" in what "broken" means.

## The prompt (exact)

The only part that varies is the list of cards.

```text
You are judging a knife in a quiet, painterly third-person game. A small figure in a straw hat draws a knife and slashes the air in front of them, and the slash cuts the world open like cloth: the cut shows as a bright brushstroke, then the painted world tears open along it, its torn edges curling back with a pale, ragged lip, and the opening shows a flat deep-blue colour (for now a stand-in for another world). A long, nearly upright cut opens a doorway from the ground up; a shorter or slanted one opens a window in the air. Each new cut seals the one before, so an older opening may be closing nearby.

Each card below is one cut. Its six frames are: the moment the cut is released (the world holds still for an instant), then 60, 200, 500 and 1200 ms after, each cropped round where the cut is; and the whole screen at 1200 ms. Each card's six-character ID is in the strip along its bottom.

Look at every card listed below, using your file-viewing tool on each one. Do not open, list or search any other file or folder, and do not run any commands.

Cards (path, then its ID):
<one line per card: its path, then its ID>

For each card, decide whether the cut is:
- ok: it works and looks good, a cut you would enjoy making again and again in a finished game of this kind;
- broken: it doesn't work, for example nothing happens, no opening appears, or the opening or its torn edge is missing, misshapen, misplaced or glitching;
- ugly: it works, but something about it looks wrong or unpleasant, for example harsh, cluttered, muddy, hard to read or out of place in the painting.

Reply in exactly this format and nothing else, one line per card, every ID exactly once:
<ID>: ok
<ID>: broken - <one line on why>
<ID>: ugly - <one line on why>
```

## Scoring

As before, except that a seed is **valid** when at least **4 of its 5 planted cards** are
flagged by a majority (it was 3 of 4).

## Automated checks

Every check of the first pre-registration, on the five 20-cut sessions (T1, T2, T3, WebGL2
on T1, reduced motion on T2), with three changes for the new look:

| Check | Passes when |
| --- | --- |
| Each cut | as before, except that the rift open when a cut was made must have sealed 1 s after: still healing, or already gone with the new cut's rift the one open (a sealed rift is now gone 0.25 s after the cut) |
| The end | after the last rift heals by itself, nothing the knife draws is left (no rift, no mark) |
| Marks (was Threads) | the most marks drawn in a frame (stroke segments plus lip vertices) stays under 2 048 |

And, on the gate SHA's build, these must pass too:

| Check | Passes when |
| --- | --- |
| Real-input cuts | `node tools/knife-input.mjs --out=… --url=http://localhost:5392/` and the same with `--gl=2`: all 80 cuts land as drawn (20 each with the mouse, F and a trackpad drag, a Ctrl-press drag, and a pad's left trigger and right-stick flick), and a plain drag still turns the camera |
| Seats | `node tools/seats.mjs --out=… --url=http://localhost:5392/` (five seeds, every seat from three sides, a real E): zero mismatches |

## The pass rule

As before: valid, no real card flagged by a majority, and every automated check above
passes.

## After a passing round

In this order: the speed walks on the gate SHA's build, on a quiet Mac, with the adapter's
wattage and the battery level recorded; then Brandon plays at least twenty cuts in a row
and is asked whether cutting still feels good; then merge and deploy. If he says it
doesn't, the round counts as failed.

## Rounds

Round 5 judges the first run on this build. After a failed round the game may be revised,
not the test, as before. If three rounds fail (5, 6 and 7), the work stops there and is
reported to Brandon before anything is merged; a fourth revision runs only if he says so. A
failed round is never called passed, and every round is reported.

## Records

As before, in `docs/gates/phase-2/round-N/` (N = 5, …), with the local artefacts in
`local/p2/gate/rN/`.
