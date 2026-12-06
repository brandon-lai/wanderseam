# Phase 2 gate, round 1: FAIL

Run on the gate build d00aed0 (bundle `main-C2ifFe7n.js`), production build served by
`vite preview` on port 5392, headless Chrome at 1440×900, DPR 1, against the
pre-registration at a712c17. Seeds S1 1364720543, S2 4261547945, S3 2877542305
([seeds.json](../seeds.json)).

## Validity

Valid. The judges caught all 12 planted cuts (4 of 4 on every seed; the rule needs 3 of 4).
All 15 answers were scorable, so no substitutes were used. One judge missed one plant:
gemini-4-carbon called S2's shards "ok".

## Judges

**16 real cuts were flagged by a majority** (3 of 5 or more): 6 of 20 on S1, 6 of 18 on S2
and 4 of 17 on S3. The pass rule allows none.

| Seed | ID | Cut | Flags |
| --- | --- | --- | --- |
| 1364720543 | a9f9f6 | 4, window | 3 |
| 1364720543 | 3cc9d2 | 5, window | 3 |
| 1364720543 | 30b8ec | 10, window | 3 |
| 1364720543 | c21a2a | 12, straight across | 3 |
| 1364720543 | 4b6a42 | 14, window | 3 |
| 1364720543 | 9d1aba | 20, window | 3 |
| 4261547945 | 41f8b2 | 14, window | 5 |
| 4261547945 | 536230 | 2, window | 4 |
| 4261547945 | 38b761 | 10, straight across | 4 |
| 4261547945 | a5e8ef | 4, window | 3 |
| 4261547945 | 804297 | 15, doorway | 3 |
| 4261547945 | 4707ca | 18, window | 3 |
| 2877542305 | 18f83e | 18, window | 5 |
| 2877542305 | fdad28 | 4, quick doorway | 4 |
| 2877542305 | ab3298 | 16, window | 4 |
| 2877542305 | d97e59 | 8, quick doorway | 3 |

Real cuts flagged by each judge (S1, S2, S3):

| Judge | Real | Planted |
| --- | --- | --- |
| J1 claude-opus-5.5 | 0, 4, 3 | 12 |
| J2 claude-sonnet-5.5 | 0, 1, 4 | 12 |
| J3 gpt-6.2-sol | 8, 7, 3 | 12 |
| J4 gemini-4-carbon | 20, 18, 17 | 11 |
| J5 grok-4.7 | 11, 11, 6 | 12 |

gemini-4-carbon flagged every real cut on every seed. That doesn't decide anything by itself,
since every majority needs two more judges, but its reasons name the same things the others
do. Every answer is in `answers/<seed>/`, and `score.md` lists every flag with its reason.

## What the judges saw

The majority cuts' reasons come down to three things. I checked each against the
full-size strips in `local/p2/gate/r1/` (not committed):

1. **The lattice reads as a big white grid stamped on the meadow.** Every judge but
   claude-sonnet-5.5 said so on some cut. Judges called it "a large rigid white wireframe grid", "graph paper", "caged" and
   "barred", and said it "dwarfs the tiny window". The lattice stays at full strength out
   to 0.6 to 1.75 m from the cut and only fades past that. At +1200 ms, with the opening
   settled, it is still a block of bright cells roughly 2.5 m square, with a pale haze
   between the threads. The aim's own grid (1.7 m around the plane's centre) lies over it
   as long as the knife is drawn, so judges saw a "double-stacked" grid.
2. **The old rift lingers beside or over the new one.** "A muddy
   double blot", "the closing lattice crosses the new window", "a stray blue speck", "the
   old doorway collapses into a small blue square". A new cut sets the open rift healing at
   the normal pace, a 1.5 s zip and then a 0.6 s fade, so for every one of the five frames
   after release both rifts are on screen. The specks are real. As the zip passes, the
   hole's edge collapses onto the cut through the fabric's points, but those points lag
   their targets on soft springs (1.3 Hz at the cut), so pieces of blue are left open
   behind the zip. In fdad28 the figure had walked past the old doorway, so its lattice
   correctly lies over the figure's legs, and it stays there for two seconds.
3. **A slash drawn over an open rift disappears into it** (c21a2a, 9d1aba and a9f9f6 among the
   majority cuts, and more that one or two judges flagged). The slash is drawn 2 cm in front of the plane.
   The hole's rim curls up to 16 cm toward the player, and the hole is opaque and writes
   depth, so the old blue hides the new slash at release and at +60 ms.

gemini-4-carbon also called several doorways' edges "jagged" or "stair-stepped". No other
judge said so. The hole's edge does run between the lattice's points, 17 cm apart.

## Automated checks

Every check passed on all five 20-cut sessions (`automated.txt`, from
`tools/gate2-auto.mjs`; each session's `summary.json` and `cuts.json` is in `sessions/`).

| Session | Backend | Frames | Worst frame | Knife p99 / max | Most threads | Load avg (1 min) start, end |
| --- | --- | --- | --- | --- | --- | --- |
| S1 1364720543 | WebGPU | 7,321 | 16.8 ms | 0.4 / 1.7 ms | 2,226 | 5.36, 4.21 |
| S2 4261547945 | WebGPU | 7,220 | 16.8 ms | 0.5 / 2.4 ms | 2,240 | 5.44, 5.06 |
| S3 2877542305 | WebGPU | 7,061 | 16.8 ms | 0.4 / 1.8 ms | 2,233 | 4.24, 5.60 |
| WebGL2, S1 | WebGL2 | 7,322 | 16.8 ms | 0.4 / 1.8 ms | 2,226 | 5.28, 6.66 |
| Reduced motion, S2 | WebGPU | 5,095 | 16.8 ms | 0.4 / 1.6 ms | 2,240 | 7.33, 4.82 |

Across all five sessions there were no cut failures, no hook-check failures, no page errors,
no long tasks, no frames over 25 ms, no drift, and no non-finite values. The reduced-motion
session has fewer frames because the game skips frames when nothing moves, and reduced motion
stills the aim's ripple and the cloth's sway.

**One tool fix, reported as the pre-registration requires.** The first reduced-motion
session stopped at cut 5 with "no screencast frame after … within 6000 ms". Chrome sends no
screencast frame while nothing on screen changes, and under reduced motion that can happen
when a strip is due. 95d6486 changed `tools/cuts.mjs` so that a strip due on a still screen
takes the last frame sent, which is the frame on screen. This doesn't change what is
measured, and the game's bundle is the same file. That session was then rerun from the start
(its `summary.json` records 95d6486). The failed run's log is kept locally as
`local/p2/gate/r1/reduced-failed-1.log`.
