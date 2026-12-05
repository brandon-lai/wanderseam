# Phase 1 gate, round 2: PASS

Round 2 is revision 1 of the three the pre-registration allows. It ran on gate commit
00545eb (see `build.json`), WebGPU, 1440×900, DPR 1, against the pre-registration at
4bb1e5f.
- **The game** is 0bd5734: round 1's fixes, listed at the end of `../round-1/RESULT.md`.
- **The served dist**, `main-DqNak6NC.js`, is byte-identical to a clean build of that commit.
- **The seeds** are round 1's: 648952733, 3775892196 and 1890345785. They were drawn once and
  never re-rolled.
- **The judges** were 15 fresh subagents, five per seed on the same five models.

All three parts of the pass rule hold:

| Part of the rule | Needs | Round 2 |
| --- | --- | --- |
| Planted frames caught by a majority | 3 of 4 on every seed | 4 of 4 on every seed |
| Real frames flagged by a majority | none | none: 0 of 151 on each seed, and no real frame drew more than one flag |
| Automated check failures | none | none: 0 in 108,280 physics steps, 108,237 walk images and 273 sweep views |

## Validity

The test is valid: the judges caught all 12 planted frames. All 15 answers were scorable, so no
substitute judges were used.

| Seed | Camera in rock | Hole | Painterly off | Flora off |
| --- | --- | --- | --- | --- |
| 648952733 | a86910: 5 | 74d63c: 4 (J4 said ok) | f7fc99: 5 | 1f0e91: 5 |
| 1890345785 | 06515c: 5 | 085e50: 5 | 9993e2: 5 | 63d259: 4 (J2 said ok) |
| 3775892196 | 4faddf: 5 | f0edc5: 5 | bb69de: 5 | 8bd44d: 4 (J5 said ok) |

The automated image checks also catch some plants, though the rule doesn't count them:
- the hole on all three seeds;
- flora off on all three (`flat`);
- the camera in the rock on two of three (`flat`);
- painterly off on none. Only the judges catch that one.

The numbers are in each seed's `views/views-summary.json`.

## Judges

No real frame was flagged by a majority. No real frame drew more than one flag.

| Seed | Real frames flagged by any judge | J1 claude-opus-5.5 | J2 claude-sonnet-5.5 | J3 gpt-6.2-sol | J4 gemini-4-carbon | J5 grok-4.7 |
| --- | --- | --- | --- | --- | --- | --- |
| 648952733 | 19 | 0 | 0 | 0 | 0 | 19 |
| 1890345785 | 6 | 0 | 0 | 0 | 0 | 6 |
| 3775892196 | 4 | 3 | 0 | 0 | 0 | 1 |

`score.md` lists every flag with its reason, and every answer is in `<seed>/answers/`. I looked
at each flagged frame at full size (`<seed>/frames/`). Each single-judge flag falls into one of
these:

- **The deliberate edge, 19 frames, all J5 on seed 648952733.**
  - J5 flagged the 3 walk frames taken as the walk reached the edge (c4f32c, c8a3f5 and
    4d98c4, at 476 to 493 s) and all 16 edge-sweep views (75 to 90).
  - Its reason each time: "untextured white terrain with contour lines".
  - That is the pencil-and-bare-canvas edge, which the prompt describes as deliberate. The
    other four judges flagged none of these frames. J5 didn't flag the other two seeds'
    edges either.
  - It does say the canvas reads blank from inside the band. Phase 1's "Before Phase 2"
    list has an item for it.
- **Clouds with a straight cut base, 5 frames, J5 on seed 1890345785:** 0b6bda, d01aa8,
  7548b2, e7e2db and 6d5cd4, read as a "rectangular gap".
  - This is real. The cloud shader cuts every cloud's base at one height (`BASE_V` in
    `src/engine/sky.ts`), so a wide cloud gets a ruler-straight underside.
  - It's on the "before Phase 2" list.
- **c00db1 (walk 137.8 s), J5 on seed 1890345785:** "the figure is clipped into a wall, only
  head and shoulders showing".
  - The sample times come from the pre-registered seeded draw, so this is the same moment
    round 1 sampled as 9d242d, which drew 3 flags.
  - At full size the whole figure shows, from hat to boots. It stands beside the wall's end,
    which now steps down instead of ending as a cut slab.
  - Three judges flagged this moment in round 1; one does now.
- **Dark walls at mid-distance, 3 frames, J1 on seed 3775892196:**
  - e1649d (walk 207.3 s), 6e3d27 (sweep 18) and 4cec08 (sweep 37), described as "flat black
    strips" and "a black gash".
  - This is real. Seen from their shaded side at 100 to 200 m, the dry-stone walls go
    nearly black, and the Kuwahara pass merges their stones into one tone.
  - It's on the "before Phase 2" list.
- **e0b791 (sweep 72), J5 on seed 3775892196:** "boulder has a black broken untextured
  cavity".
  - This is partly real. The larger rock's shaded side is one flat slate plane, and at that
    distance it can read as a hole.
  - It's on the "before Phase 2" list.

J4, gemini-4-carbon, flagged no real frame on any seed. It's the judge that singled out every
engine capture in Phase 0.

## Automated checks

| Seed | Physics and camera checks (steps) | Walk image checks (frames) | Sweep (91 views) |
| --- | --- | --- | --- |
| 648952733 | 0 failures (36,093) | 0 failures (36,076) | 0 |
| 3775892196 | 0 failures (36,094) | 0 failures (36,079) | 0 |
| 1890345785 | 0 failures (36,093) | 0 failures (36,082) | 0 |

The sweeps' own physics and camera checks ran 5,889, 5,924 and 5,893 steps with 0 failures.

The extremes, in the same seed order:

| Measure | 648952733 | 3775892196 | 1890345785 | Limit |
| --- | --- | --- | --- | --- |
| Farthest from the centre | 558.36 m | 558.15 m | 558.22 m | the curve back starts at 530 m, and the edge band ends at 580 m |
| Steepest ground stood on | 33.0° | 31.0° | 34.5° | 35° |
| Largest flat region | 91 blocks | 38 blocks | 50 blocks | 120 |
| Figure's share of frame height, median | 0.099 | 0.099 | 0.101 | 0.085 to 0.115 |

The figure's share stayed between 0.097 and 0.103 on every seed. There were no page errors.

**Itinerary.** Every step finished on every seed:
- every point of interest reached, with no recoveries;
- 70 m of open ground crossed;
- a run and a hop onto a rock, landing on top;
- a sit on the bench;
- the idle wide shot;
- an orbit and a zoom;
- the edge, met both walking and running, and curved back.

The walk then wanders between random free points until 600 s. On each seed the first of those
picks found no free point and was skipped, and the clock stops the last one mid-walk. Both are
filler, not itinerary steps (`<seed>/walk/actions.json`).

## Notes

- **A misreadable line in round 1's RESULT.md.** "seed 1 is now acb83e65" means the world
  at `?seed=1`, not gate seed 648952733. The gate seeds' layout hashes are e714116b,
  9731d081 and ef3664f5 (`../determinism.json`).
- **The SHA in the walk records.** The walk and sweep records say `ac402e3`, which is the
  commit that added `build.json` on top of the gate commit. The tools record the checkout's
  HEAD, and the dist was not rebuilt (`build.json`, `shaNote`).
- **Renamed frame files.** These frames, and round 1's, were renamed after collecting so
  their names keep minus signs: sweep 19 at −200,−200 is `…-at-m200,m200-…`. Before, the
  minus was dropped and the name pointed at the wrong spot. `tools/gate1-judge.mjs collect`
  now names them this way.
- **Local files.** The videos and full frame sets aren't committed. They're at
  `local/p1/gate/r2/<seed>/walk/` (`video.mp4`, `samples/`, `images.jsonl` and
  `trace.jsonl`) and `local/p1/gate/r2/<seed>/views/`.
