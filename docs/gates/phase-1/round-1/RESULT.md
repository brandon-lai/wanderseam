# Phase 1 gate, round 1: FAIL

Run on the gate build 891d0d5 (see `build.json`), WebGPU, 1440×900, DPR 1, against the
pre-registration at 4bb1e5f. Seeds 648952733, 3775892196 and 1890345785.

## Validity

Valid. The judges caught all 12 planted frames (4 of 4 on every seed; the rule needs 3 of 4).
All 15 answers were scorable; no substitutes.

## Judges

Three real frames were flagged by a majority (3 of 5 or more):

| Seed | ID | Frame | Flags | What the judges saw |
| --- | --- | --- | --- | --- |
| 3775892196 | 8f65f4 | walk t=76.0 s | 3 | a dark, hard-edged band of shaded foreground grass across the bottom of the frame |
| 1890345785 | 9d242d | walk t=137.8 s | 3 | the figure running into the end of a stone wall, as if inside it |
| 1890345785 | 899f00 | sweep 18 at −200,−200 | 4 | the camera risen to about 40° above a low wall, looking steeply down with no horizon |

Real frames flagged by any judge: 3 (seed 648952733), 9 (3775892196), 68 (1890345785). On
seed 1890345785, 64 of the 68 are one judge's (claude-sonnet-5.5) "plain grass fills most of
the frame". Every answer is in `<seed>/answers/`, and `score.md` lists every flag with its
reason.

## Automated checks

| Seed | Physics and camera checks (steps) | Walk image checks (frames) | Sweep (91 views) |
| --- | --- | --- | --- |
| 648952733 | 0 failures (36,094) | 0 failures (36,087) | 0 |
| 3775892196 | 0 failures (36,092) | **1 failure: `flat` 120 at 75.2 s** (36,094) | 0 |
| 1890345785 | 0 failures (36,092) | 0 failures (36,093) | 0 |

The `flat` failure is the same place as 8f65f4: the huge tree's shadow over the grass painted
one flat dark tone (`3775892196/walk/fails/75.2-flat.jpg`).

## What changes for round 2

The game, never the test. Each change is in the README (Playing, the meadow table, and Found
by rendering) with its reason:

1. Shaded grass keeps its blade strokes and its light-to-dark ramp instead of going one flat
   tone (8f65f4 and the `flat` failure).
2. Walls tumble at every end (9d242d). The plan written with this result was to stop the end
   stones overhanging their colliders, but measuring the frame showed the figure was 1.4 m
   clear of the wall: the wall ran downhill toward the camera and ended at the figure's side
   as a 0.84 m stump whose base showed lower on screen than the feet. Each line's last two
   points now step down to 0.6 and 0.15 of the wall's height, the stones drop their upper
   courses as it falls, the colliders step down with them, and no stone hangs past a line's
   ends. This changes every seed's layout hash (seed 1 is now acb83e65).
3. The follow camera's sightlines start at the figure's chin, not its middle, and a rise is
   capped at 20° before it swings round; a steeper rise is the last resort (899f00, which now
   renders at 19° with the horizon in frame).
4. A Space press that ends a sit no longer also hops: 10cad3, flagged by two judges, was the
   figure hopping off a bench as it stood.
