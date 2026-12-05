# Phase 1 gate: the walkable world

**PRD roadmap, Phase 1:** "Walkable world. Character, camera, recipe system, generator, world
edges." **Gate:** "10 minutes walking 3 seeds with no ugly or empty spot."
**Live:** https://wanderseam.vercel.app ([production check](#production-check)) ·
**Repo:** https://github.com/brandon-lai/wanderseam

## Verdict: PASS, at round 2

- **Round 1 failed** under the pre-registration as written: three real frames were flagged
  by a majority of judges, and one automated image check failed. Each traced to a cause in
  the game, and the game was revised (one revision of the three allowed). The test never
  changed. [round-1/RESULT.md](phase-1/round-1/RESULT.md)
- **Round 2 passed**, on fresh judges and new frame IDs:
  - valid: all 12 planted frames caught by a majority, 4 of 4 on every seed;
  - no real frame flagged by a majority: 0 of 151 on each seed, and no real frame drew
    more than one flag;
  - every automated check at zero failures over 108,280 physics steps, 108,272 checked
    frames, 108,237 screencast frames and 273 sweep views.

  [round-2/RESULT.md](phase-1/round-2/RESULT.md)
- **The design was fixed before any gate run:**
  [the pre-registration](phase-1-preregistration.md), commit 4bb1e5f (16:32:42Z, 5 Dec 2026),
  unchanged since. The seeds were drawn after it from a public randomness beacon
  ([seeds.json](phase-1/seeds.json), commit 891d0d5).

### Read honestly

- **The walks are a pilot, not a person.** The test hook drives the player's own input
  path (keys, mouse, wheel and a virtual pad), on a fixed itinerary and a seeded wander.
  It covers what the spec listed, but a person wanders differently: Brandon's own walk on
  production is the check this gate can't make.
- **Each round's fixes were rules for every world, never edits to the gate's seeds.** Between
  the rounds, the gate seeds were rendered only at the poses of round 1's flagged frames,
  to find each cause and check each fix ([round-2/build.json](phase-1/round-2/build.json)).
  The fixes changed every seed's layout hash.
- **Single judges still flag things.** No real frame in round 2 has more than one flag, but
  29 drew one (19, 6 and 4 on the three seeds), and a single flag is still a reader telling
  us something. I looked at each at full size
  ([round-2/RESULT.md](phase-1/round-2/RESULT.md)):
  - grok-4.7 read the deliberate edge on seed 648952733 as "untextured white terrain" 19
    times: the 3 walk frames at the edge and all 16 edge views. The prompt says the edge
    fades to canvas on purpose. No other judge flagged it, and grok didn't flag the other
    two seeds' edges;
  - grok-4.7 read the flat bases of the cumulus as "rectangular gaps" in the sky on seed
    1890345785 five times. That one is real: `src/engine/sky.ts` cuts each cloud's base
    with a hard 1.5 px edge. It's first on the list before Phase 2;
  - claude-opus-5.5 called the field walls on seed 3775892196 "flat black strips" at
    distance, three times. Also real: seen from their shaded side at 100 to 200 m, they
    go nearly black;
  - grok-4.7 read one rock's flat shaded face as a "black cavity" (e0b791). It also saw the
    figure "clipped into a wall" at round 1's moment (c00db1), though the whole figure
    shows; that moment fell from three flags to one.
- **The Phase 0 recheck still has one dissenting judge.** gemini-4-carbon singles out every
  engine capture, as it did in both Phase 0 runs. Its cues moved from smears to geometry:
  faceted rock, cylindrical limbs, outlined clouds, uniform grain, stamped flowers, a
  mannequin. In the Phase 1 gate the same model, a fresh judge on each seed, flagged no
  real frame on any of the three (0 of 453) and caught 11 of the 12 planted frames.

## Before the walkable world

The spec asked for three things first: fix the look, rerun the Phase 0 blind test once, and
make the live `?perf=1` overlay agree with the bench.

### The look fixes

All fourteen items on Phase 0's "before Phase 1" list, gemini-4-carbon's cues first, each in
its own commit and logged with its evidence in [phase-1/look-fixes.md](phase-1/look-fixes.md):

| # | Fix | Result |
| --- | --- | --- |
| 1 | The boulder painted in planes | 20 cut planes, a value each; the sides sit down into shadow |
| 2 | Flowers and grass tips kept out of the Kuwahara smear | A detail mask shrinks the filter's radius by up to 55%; near flowers read as five-petal dabs |
| 3 | The canvas grain broken up | Warped threads, two weaves trading places, tooth in patches |
| 4 | A round trunk with bark | 20 sides, bent and lobed, fissured plates sized to survive the brush |
| 5 | A stronger accent | Peak warm chroma 0.219 against 0.099 for every other warm pixel (`tools/pixel-stats.mjs`) |
| 6 | More detail density | Clump tones, dry clumps, flower colour drifts, crown greens |
| 7 | The figure | The Phase 1 walker: one skinned low-poly mesh in code, 18 bones, idle, walk, run, hop and sit |
| 8 | A shaped cast-shadow edge | A narrow, wandering threshold; the tree's shadow ends in one broken edge |
| 9 | Real shadow maps | A 2048² sun map that follows the subject, texel-snapped; 0.27 ms on WebGPU |
| 10 | Cloud-shadow phasing follows the camera | Every view opens with its foreground in cloud shade and its subject in sun |
| 11 | WebGL2's bimodal Kuwahara | Not reproduced in eight runs; GRID stays 3 |
| 12 | Brush 0 at DPR 1 | A radius floor; the two-pixel stairs on leaf edges are gone |
| 13 | Rendering on demand when frozen | 0 frames drawn in 2 s of a frozen capture or reduced motion |
| 14 | The triplanar ground up close | Checked from the walking camera; no stretching, seams or tiling, because the core is never steeper than 16.4° |

Item 15 stays in Phase 5, as the spec says.

### The Phase 0 recheck: PASS

Run once on the fixed engine (5f0c19d), before the walkable world was built, with
everything as pre-registered for Phase 0 and five fresh judges on the same five models.
Records: [phase-0/recheck-p1/](phase-0/recheck-p1/README.md).

| Judge | Model | Singled out | Engine captures singled out |
| --- | --- | --- | --- |
| J1 | claude-opus-5.5 | the 4 controls | 0 |
| J2 | claude-sonnet-5.5 | the 4 controls | 0 |
| J3 | gpt-6.2-sol | the 4 controls | 0 |
| J4 | gemini-4-carbon | all 8 renders | **4** |
| J5 | grok-4.7 | the 9 references, by subject | 0 |

Every control was singled out by 4 of 5, so the run is valid, and no engine capture by more
than 1, against a majority of 3. **J4 still singles out the engine.** Its round 1 cues (a
grey blob of a rock, smeared flowers, a smeared shadow, a hole in a cloud) are gone; what it
names now is in [Before Phase 2](#before-phase-2).

### The live `?perf=1` overlay: fixed

It read post 14.9 to 19.6 ms while the frame held 16.7 ms. There were two causes
([phase-1/perf-overlay.md](phase-1/perf-overlay.md), reproduced by `tools/perf-agree.mjs`):

- **The bug: overlapping timestamps.** On Apple's tile-based GPUs a pass's begin timestamp
  is written while the previous pass is still shading, so each pass's begin-to-end time
  included the wait for everything queued before it. The overlay now lays the passes on one
  GPU timeline and charges each only its exclusive time.
- **The clock.** At 60 fps the scene keeps this GPU about a third busy, so it clocks down
  and every pass takes about twice as long as in the bench. `?perf=1` now draws each frame
  six times to hold the clock and reports the time per draw, and says so on screen.

With the clock held, the live readout agrees with `tools/bench.mjs`: every budget line
within 0.06 ms and the total within 0.1 ms, at DPR 1 and 2, in capture mode and in the
running game. The old overlay's post read 20.9 ms on the same frames.

**While walking** ([perf-overlay.md, While walking](phase-1/perf-overlay.md#while-walking)):
- Step D shipped three draws a frame. The first 10-minute perf walk showed that three can
  sag while walking: every pass read 20 to 40% over the bench, post passes included.
- So the default is now six, and that walk was redone.
- `MODE=walk RUNS=3 node tools/perf-agree.mjs` walks 30 s, then stands, then benches the
  same pose. At six draws:
  - the whole frame reads 3.739 ms walking and 3.745 standing, against the bench's 3.743;
  - every post pass is within 0.006 ms, and the sky within 0.029;
  - the scene line is within 3%.
- The shadow casters read 0.27 ms less live than in the bench, because a depth-only pass
  overlaps the pass before it in a pipelined frame. The world reads 0.21 more. Both are in
  the same budget line.
- The bench's shadow step is now two steps, so the bench no longer counts the overlap of
  the casters and the mask pass twice: 0.61 → 0.55 ms. The capture stills re-rendered
  pixel-identical.

## What was built

The README has every decision with its reason: [Playing (Phase
1)](../../README.md#playing-phase-1), [Filling a kilometre of
meadow](../../README.md#filling-a-kilometre-of-meadow-phase-1), and the [Engine](../../README.md#engine)
module tables.

- **The character:** one figure in a white shirt, dark trousers and a straw hat, low-poly,
  faceless and made in code. Idle, walk, run, hop and sit, blended by weight.
- **Movement:** walk 1.4 m/s, run 4 m/s with Shift, a hop on Space, walkable up to 35° and a
  gentle slide beyond, on Rapier's kinematic capsule against the land, rocks, walls, props
  and the tree's wood. Grass and flowers never collide.
- **The camera:** third person with a soft lag, the figure at 1/10 of the frame's height
  (measured 0.099 to 0.101 as the median of every walking frame), orbit by left-drag or the
  right stick, zoom by wheel or pinch, the idle wide shot after 6 s, and no clipping.
- **Sitting:** E or X near a bench, a rock of sitting height, the foot of the tree or the
  boulder, or flat grass; the camera pulls back into a composed shot.
- **The recipe system:** every field PRD p.11 lists plus the shadow colour and grade, as
  data. Only Lone Tree Meadow is filled in; water, ambient life and sound are typed and
  carried, never faked.
- **The generator, in a Web Worker:** layered-noise terrain, a footpath spline, blue-noise
  flora at the PRD's scale culled on the GPU, 4 to 6 points of interest with the one warm
  accent beside one, and a view scorer that picks the arrival, the idle wide shot and the
  sit shot.
- **The world's edge:** a 1 km core, a painted horizon band beyond it, and an edge where
  the painting runs out to pencil, then bare canvas, and the ground curves you back, with
  no invisible wall.
- **First load:** bare primed canvas, and the painting fades in over it. No spinner.
- **The test hook:** `window.__ws.play`, documented in the README.

## The gate

### The pre-registration

[phase-1-preregistration.md](phase-1-preregistration.md), committed before any gate run.
In short:

- **Seeds:** three Lone Tree Meadow seeds from the drand quicknet beacon, at the first
  round at least 60 s after the pre-registration commit. Round 34561686 (16:33:42Z) gave
  **648952733, 3775892196 and 1890345785**. None was ever used in development, and none
  was re-rolled.
- **Walks:** at least 600 s per seed, on WebGPU at 1440×900, DPR 1, through the test hook.
  A fixed itinerary: idle 8 s at the arrival; orbit, tilt and zoom; a tour of every point
  of interest with a hop onto a rock, a sit, a 14 s idle for the wide shot and 70 m walked
  across open ground; the edge at a walk and then a run; then a seeded wander to 600 s.
  Each recorded to video (H.264, 30 fps, 4 Mb/s) and drawn on a top-down map.
- **Sampling:** one frame in every 10 s window, at a seeded random time in it.
- **The sweep:** a 5×5 grid at 200 m spacing over the core, 3 headings each, plus 8 points
  at edge distance 555 m with 2 headings each: 91 views per seed.
- **Planted frames, blind:** the camera 0.25 m off the boulder's surface; the painterly
  pipeline off; the ground stripped of flora; an 8 m hole in the terrain 8 m from the figure.
- **Judges:** five fresh subagents per seed, on Phase 0's five models, each seeing one
  seed's frames shuffled four to a 720×450 sheet under random IDs. Substitutes in a fixed
  order if an answer can't be scored.
- **Automated checks**, on every physics step, every drawn frame and every screencast frame:
  no NaN, no fall through the land, never past the edge band, never stuck 3 s with input
  held, the 35° rule four ways, no camera inside a collider, the canopy or the ground, the
  figure's share of the frame while walking inside **0.085 to 0.115**, no pure black, no
  sky-coloured hole in the ground, and no large flat region outside the sky and the canvas
  edge.
- **The pass rule:** valid (at least 3 of 4 plants per seed caught by a majority), no real
  frame flagged by a majority, and zero automated failures. At most three revisions.

### Round 1: FAIL

Gate build 891d0d5. Valid: all 12 planted frames caught. Three real frames flagged by a
majority, and one automated failure:

| Seed | ID | Frame | Flags | What it was | Fixed by |
| --- | --- | --- | --- | --- | --- |
| 3775892196 | 8f65f4 | walk t=76.0 s | 3 | The tree's shadow painted the foreground grass one flat dark tone (also the round's one `flat` failure, at 75.2 s) | Shaded blades keep their strokes and their light-to-dark ramp (c4b1019) |
| 1890345785 | 9d242d | walk t=137.8 s | 3 | The figure seemed to stand inside a wall's end; it was 1.4 m clear of a 0.84 m stump whose base showed lower on screen than the feet | Walls tumble at every end, colliders stepping down with them (b268e43) |
| 1890345785 | 899f00 | sweep view 18 | 4 | The camera had risen 41° over a low wall, with no horizon | Sightlines from the chin, and a 20° cap on a rise before the camera swings round (2e3f6ba) |

Two judges also caught the figure hanging above a bench (10cad3): the Space press that stood
it up also hopped it off the seat (fixed in c7b46dd). Every answer, the score table, the contact sheets, the
flagged frames and the path maps: [round-1/](phase-1/round-1/RESULT.md).

### Round 2: PASS

Gate build 00545eb (the game at 0bd5734; [build.json](phase-1/round-2/build.json)), on the
same seeds, with 15 fresh judges and new frame IDs. Valid, and no real frame flagged by a
majority:

| Seed | Planted frames caught | Real frames flagged by a majority | Real frames with one flag | J1 claude-opus-5.5 | J2 claude-sonnet-5.5 | J3 gpt-6.2-sol | J4 gemini-4-carbon | J5 grok-4.7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 648952733 | 4 of 4 | 0 of 151 | 19 | 0 | 0 | 0 | 0 | 19 |
| 1890345785 | 4 of 4 | 0 of 151 | 6 | 0 | 0 | 0 | 0 | 6 |
| 3775892196 | 4 of 4 | 0 of 151 | 4 | 3 | 0 | 0 | 0 | 1 |

The judge columns count real frames flagged. Each single flag, after viewing the frame at
full size:
- the deliberate edge: 19, all from grok on one seed;
- the cloud bases: 5;
- walls dark at a distance: 3;
- a rock's flat shaded face: 1;
- round 1's wall moment: 1. The whole figure now shows.

All five are described in [round-2/RESULT.md](phase-1/round-2/RESULT.md). That folder also
holds:
- every judge's answer and prompt;
- the contact sheets the pre-registration names: each seed's 155 frames in time order,
  nine to a sheet with each frame's ID and what it is (`<seed>/sheet-NN.jpg`). Each judge
  saw the same frames in its own random order, four to a sheet; those sheets are kept on
  this Mac (see [For Brandon](#for-brandon));
- the score table;
- every flagged frame and the planted frames at full size;
- each walk's path map (`<seed>/path-map.png`, with the sweep's grid);
- the check results.

### The planted-frame check

Four planted frames per seed, made by the same tools as the real ones, were shuffled in
blind under random IDs. The table gives flags out of five judges:

| Seed | Round | Camera in rock | Hole | Painterly off | Flora off |
| --- | --- | --- | --- | --- | --- |
| 648952733 | 1 | 5 | 4 | 5 | 3 |
| 648952733 | 2 | 5 | 4 | 5 | 5 |
| 3775892196 | 1 | 5 | 5 | 5 | 5 |
| 3775892196 | 2 | 5 | 5 | 5 | 4 |
| 1890345785 | 1 | 5 | 5 | 5 | 4 |
| 1890345785 | 2 | 5 | 5 | 5 | 4 |

A majority caught all 24. The weakest was round 1's flora-off frame on seed 648952733, at 3
of 5: two judges called the stripped ground fine.

The automated image checks catch some plants too, though the rule doesn't count them:
- the hole on every seed;
- flora off on every seed;
- the camera in the rock on two of three;
- painterly off never. Only the judges catch that one.

### Automated checks

Zero failures in both rounds except round 1's one `flat` frame. Round 2, every walk
about 601.5 s:

| Seed | Physics steps | Hook-checked frames | Image-checked frames | Sweep views | Failures |
| --- | --- | --- | --- | --- | --- |
| 648952733 | 36,093 | 36,092 | 36,076 | 91 | 0 |
| 3775892196 | 36,094 | 36,092 | 36,079 | 91 | 0 |
| 1890345785 | 36,093 | 36,088 | 36,082 | 91 | 0 |

And the extremes the checks saw, which show how much room each had:

| Seed | Steepest grounded ground | Largest flat region (blocks, fails at 120) | Figure share while walking, median (range) | Furthest from the centre | Frame time median (over 25 ms) | Simulation ms median / max |
| --- | --- | --- | --- | --- | --- | --- |
| 648952733 | 33.0° | 91 | 0.099 (0.097–0.103) | 558.4 m | 16.7 ms (1) | 0.2 / 11.4 |
| 3775892196 | 31.0° | 38 | 0.099 (0.097–0.102) | 558.2 m | 16.7 ms (2) | 0.2 / 6.1 |
| 1890345785 | 34.5° | 50 | 0.101 (0.097–0.103) | 558.2 m | 16.7 ms (3) | 0.2 / 2.4 |

The edge band starts curving the walker back at 530 m and the backstop clamp is at 580 m,
so 558 m running straight out is the curve doing its work. No page errors in any walk.

Every itinerary step happened on every seed: each point of interest reached with no
recoveries, the hop landed on top of a rock 0.33 to 0.48 m high and stayed there, the sit
took the bench, the idle wide shot came on, and the edge was met at a walk and at a run.

### Determinism

One seeded generator; everything that collides or decides where things are is computed on
the CPU in the worker. Each gate seed built in fresh browser tabs twice on WebGPU and twice
on WebGL2, and in Node (V8, twice) and JavaScriptCore, gives the same layout hash every
time ([determinism.json](phase-1/determinism.json),
[determinism-node-jsc.txt](phase-1/determinism-node-jsc.txt), `tools/determinism.mjs`):

| Seed | Layout hash | Builds that match |
| --- | --- | --- |
| 648952733 | e714116b | WebGPU ×2, WebGL2 ×2, V8 ×2, JavaScriptCore |
| 3775892196 | 9731d081 | WebGPU ×2, WebGL2 ×2, V8 ×2, JavaScriptCore |
| 1890345785 | ef3664f5 | WebGPU ×2, WebGL2 ×2, V8 ×2, JavaScriptCore |

Round 2's walks recorded the same three hashes.

## Performance while walking

**How it was measured.** `tools/speed-walks.mjs` walked each gate seed's 10-minute
itinerary (the gate's pilot and route) on four configs, WebGPU and WebGL2 each at DPR 1 and
DPR 2, at 1440×900. That made 12 frame walks, 6 WebGPU perf walks and 6 WebGL2 samplings,
run one at a time from 19:53Z to 23:05Z on 5 Dec. Headless Chrome ran on this Mac's GPU
(Apple M3 Pro; WebGL2 through ANGLE on Metal), and `vite preview` served one build
throughout, `main-DBiBfeSY.js`. [speed.md](phase-1/speed.md) names it, and checks that the
commits made during the run touched only tools and docs.
- **Frame time, dropped frames and the simulation** come from a walk with no `?perf=1`: one
  draw a frame, the way players get it. A dropped frame is one over 25 ms. The simulation
  is the main thread's input, player, physics, character and camera work per frame.
- **WebGPU's per-pass GPU time** comes from a second 10-minute walk on each seed with
  `?perf=1`. It times every pass of every frame from GPU timestamps, and draws each frame
  six times to hold the GPU's clock up ([the overlay fix](phase-1/perf-overlay.md#while-walking)).
- **WebGL2's per-pass time** is the bench's, at 24 poses spread through each walk, because
  WebGL2 has no GPU timestamps here. Each time is the largest of three overlapping stages:
  three.js issuing the draws on the main thread, Chrome's GPU process, and the GPU. So it
  bounds the GPU's time from above. The sky draws inside WebGL2's world pass, so there the
  scene line includes the sky.
- **"Median of 3"** is over the three seeds: each walk's median or p95 first, then the
  median of the three.
- **Scaling to an M1 Air:** GPU times × 2.7, the README's Geekbench Metal ratio. The
  simulation is CPU work, and the GPU's ratio doesn't carry over to it, so it scales × 1.30.
  That's Geekbench 7 single-core, this Mac's M3 Pro at 2804 against the M1 Air's 2165, from
  the Mac Benchmark Chart (browser.geekbench.com/mac-benchmarks), read on 5 Dec 2026.
- **Load:** for about the first two hours, Spotlight was indexing other projects on this Mac
  (`mds_stores` at about 240% CPU), alongside other workers' jobs. Across the walks the
  1-minute load average ran from 2.2 to 31.9, and none of that load was this game. Each
  walk's load is in speed.md. The load didn't move these numbers much: on WebGL2, seed
  648952733's scene line read 3.77 ms at DPR 1 under a load of 20 to 25, and 3.76 ms at
  DPR 2 under 3.5. The two DPRs paint almost the same pixels (see the last bullet below).

**Results** at 1440×900. Each cell is median / p95 in ms on this Mac → scaled to an M1 Air,
taking the median of the 3 seeds. Bold means over budget once scaled.

| Budget line | Budget (M1 Air) | WebGPU DPR 1 | WebGPU DPR 2 | WebGL2 DPR 1 | WebGL2 DPR 2 |
| --- | --- | --- | --- | --- | --- |
| Terrain, foliage and flowers (× 2.7) | 6 | 2.08 / 2.58 → 5.62 / **6.96** | 2.09 / 2.61 → 5.64 / **7.04** | 3.72 / 4.08 → **10.04** / **11.02** (with sky) | 3.69 / 4.07 → **9.95** / **10.98** (with sky) |
| Water and sky (× 2.7) | 2 | 0.42 / 0.49 → 1.13 / 1.33 | 0.41 / 0.49 → 1.12 / 1.32 | 0.01 / 0.08 → 0.01 / 0.22 | 0.00 / 0.07 → 0.01 / 0.20 |
| Post (× 2.7) | 3 | 0.76 / 0.85 → 2.05 / 2.30 | 0.75 / 0.84 → 2.02 / 2.26 | 1.01 / 1.47 → 2.73 / **3.97** | 1.00 / 1.70 → 2.69 / **4.60** |
| Simulation, physics and logic (× 1.30) | 1 | 0.50 / 0.80 → 0.65 / **1.04** | 0.50 / 0.80 → 0.65 / **1.04** | 0.30 / 0.70 → 0.39 / 0.91 | 0.30 / 0.70 → 0.39 / 0.91 |

| While walking | WebGPU DPR 1 | WebGPU DPR 2 | WebGL2 DPR 1 | WebGL2 DPR 2 |
| --- | --- | --- | --- | --- |
| Frame time, median / p95 | 16.7 / 16.7 | 16.7 / 16.7 | 16.7 / 16.7 | 16.7 / 16.7 |
| Longest frame | 16.8 | 16.8 | 33.4 | 33.3 |
| Dropped frames (over 25 ms) | 0 of 108,275 | 0 of 108,274 | 2 of 108,274 | 1 of 108,274 |
| GPU time per frame, median / p95: all passes (WebGPU), whole frame (WebGL2) | 3.29 / 3.78 | 3.30 / 3.78 | 5.05 / 5.52 | 4.99 / 5.48 |
| Load average (1-minute), frame walks | 8.7–27.6 | 5.3–29.7 | 2.2–31.9 | 2.6–4.8 |

The per-pass tables and each walk's own values are in [speed.md](phase-1/speed.md) and
[speed.json](phase-1/speed.json).

**What it says:**
- **Every walk held 60 fps.** On every config the frame time sat at 16.7 ms (vsync) at the
  median, the p95 and the p99, and the longest WebGPU frame was 16.8 ms.
  - WebGL2 dropped 3 frames in 216,548, each one missed vsync (33 ms).
  - Two of the three fell at the same moment on both DPRs, 17 s into seed 648952733's walk,
    during the orbit. That points to the walk, not the load: WebGL2 does something there for
    the first time ([Before Phase 2](#before-phase-2), item 7).
- **WebGPU fits every line at the median.** Scaled, the scene is 5.62 ms of 6, the sky 1.13
  of 2 and post 2.05 of 3. The whole frame's GPU time is 3.29 ms here, a fifth of the frame.
- **WebGPU's scene line is over at p95:** 2.58 ms here, 6.96 scaled (7.04 at DPR 2),
  against 6.
  - **Where:** the slowest 5% of frames gather near rocks and field walls. 36% of the
    boulder's frames are in the slowest 5%, against 2% of the lone tree's (speed.md has the
    table by itinerary step).
  - **What:** the bench, rerun at the seed 648952733 walk's slowest poses
    ([world-attrib-slow.json](phase-1/world-attrib-slow.json)), reads the scene at 2.58 ms
    against 1.78 at even times ([world-attrib.json](phase-1/world-attrib.json)). Of the
    0.80 ms difference, the walls and rocks account for 0.63 (0.83 ms with their shadow,
    against 0.20) and grass for 0.18.
  - **Why:** at a quarter of the pixels the walls and rocks cost no less
    ([world-attrib-slow-720.json](phase-1/world-attrib-slow-720.json)), so it's vertex and
    draw work, not fill. Every wall tile with a stone within 90 m of the camera draws
    80-face pebbles (240 vertices), and a tile holds up to 4,327 stones (a median of 1,446).
    It draws them a second time into the shadow map, where the casters aren't culled to the
    shadow's window.
- **WebGL2's scene line is over at the median:** 3.72 ms here, 10.04 scaled. It's an upper
  bound, so two diagnostics asked what bounds it
  ([world-attrib-webgl2.json](phase-1/world-attrib-webgl2.json), and the same at 720×450 in
  [world-attrib-webgl2-720.json](phase-1/world-attrib-webgl2-720.json)):
  - **Not the main thread:** it issues the whole frame in 0.6 ms, against 5.23 ms per frame
    amortized.
  - **Partly fill:** a quarter of the pixels takes the world pass from 3.27 to 2.15 ms, so
    about 1.5 ms scales with pixels and about 1.8 doesn't.
  - **The flowers:** 0.43 ms, and no less at a quarter of the pixels. WebGL2 has no compute
    pass, so every frame all 81,920 flower candidates run the full placement rule in the
    vertex shader, 6 vertices each. WebGPU culls them in a compute pass first, and
    there they cost 0.06 ms or less.
  - **The props' 67 or so draws:** 0.33 ms at both sizes.
  - **The range:** if everything that doesn't scale with pixels were CPU work in Chrome's
    GPU process (× 1.30) rather than the GPU's (× 2.7), the line would scale to about 6.9 ms
    instead of 10.0. It's over 6 either way.
  - **The frame still fits:** the whole WebGL2 frame, 5.05 ms here, scales to 13.6 ms,
    inside a 60 fps frame. What's over is the scene's share of it.
- **WebGL2's post is over at p95 only** (1.47 and 1.70 ms here, 3.97 and 4.60 scaled), and
  that p95 comes from the timing, not the frame.
  - At its highest poses the post line reads up to 2.95 ms, against a median of 1.0. Its
    small passes jump there: on one walk, passes that usually take 0.04 to 0.22 ms read 0.19
    to 0.47, each timed alone.
  - The whole frame, timed at the same poses, moves at most 0.64 ms from its walk's median.
    In five of six walks, post correlates with the whole frame at r = −0.06 to 0.18 (0.45 in
    the sixth), where the scene line does at 0.25 to 0.91 (speed.md).
  - The median, 2.73 scaled, fits, as it did in Phase 0.
- **The simulation fits at the median** (0.65 ms scaled on WebGPU, 0.39 on WebGL2).
  - At p95 it sits on its 1 ms line: 0.80 ms here, 1.04 scaled on WebGPU.
  - `performance.now()` steps in 0.1 ms here, so each of these figures is ± 0.1 ms.
  - Both backends run the same code. I haven't traced why WebGL2's walks read lower, so the
    WebGPU figure is the one held against the budget.
  - Its worst frame in 12 walks took 5.5 ms.
- **DPR 2 reads the same as DPR 1** because the canvas and the painterly passes are capped
  at 1.3 MP (`src/main.ts`). At DPR 2 the drawing buffer is 1442×901, almost the same
  pixels as DPR 1.

**Generation and the handover**, over the 12 frame walks' page loads:
- **Generation in the worker:** 743.8, 726.0 and 737.2 ms on the three seeds (the median of
  4 loads each, and 723 to 761 over all 12). × 1.30 that's about 0.96 s on an M1 Air, off
  the main thread. Phase 3 wants the next world ready in under 5 s.
- **The longest main-thread task** while the world is handed over is 121.5 ms (the median
  over 12 loads, 128 at most), so about 160 ms on an M1 Air.
- **The laps,** each the median over the loads:
  - the sky, post and play setup (111 ms) and props (107) are each one task;
  - then come the shadow bake (71), compile (57, including its waits for the shader
    compiler), the three warm frames (46) and the tree (40);
  - everything else is 10 ms or less.

  They sum to 460 ms, plus collider jobs of up to 31 ms (the median of each load's longest,
  42.5 at most). The world reaches play 582 ms after it arrives.
- **What Phase 3 needs:** some of this happens once per page (the post pipeline, the
  character, the overlay and the hook), and the rest happens per world. Phase 3 must slice
  the per-world part to about 2 ms a frame, or move it into the worker
  ([Before Phase 2](#before-phase-2), item 6).

## Captures

These were captured in headless Chrome on the real GPU (Apple M3 Pro, ANGLE on Metal), and
I opened and read every file. The game is the gate's round-2 game plus one change these
captures led to: tall frames turn a composed shot toward the figure (b9dae1b). That change
does nothing at 1440×900, so the gate's frames are unaffected. The build is
`main-CNe9Sf-T.js`.

`tools/p1-captures.mjs` drove each state through the test hook, the way a player gets
there, on seed 648952733 at DPR 1. It captured ten shots per backend and width:
- the arrival view;
- walking;
- a point of interest, the lone tree;
- the warm accent;
- the sit shot;
- the idle wide shot;
- the edge;
- and with reduced motion: the arrival, walking and the sit.

The contact sheets are committed, made by `tools/contact-sheets.mjs`:

| | 1440×900 | 768×1024 | 390×844 |
| --- | --- | --- | --- |
| WebGPU | [webgpu-1440](phase-1/captures/webgpu-1440.jpg) | [webgpu-768](phase-1/captures/webgpu-768.jpg) | [webgpu-390](phase-1/captures/webgpu-390.jpg) |
| WebGL2 | [webgl2-1440](phase-1/captures/webgl2-1440.jpg) | [webgl2-768](phase-1/captures/webgl2-768.jpg) | [webgl2-390](phase-1/captures/webgl2-390.jpg) |

[still-and-404](phase-1/captures/still-and-404.jpg) has the still that shows with WebGL off
and the 404 page, at all three widths.

The full-size files are on this Mac only, in
`/Users/brandon/Documents/Dev/wanderseam/local/p1/captures/`:
- 60 JPEGs;
- the still and the 404 as PNGs at each width;
- `captures.json`, with the hook's state at each shot (camera mode, feet, distance from the
  centre).

Reading the captures found two problems, both now fixed:
- At 390 wide, every composed shot put the figure at the frame's edge.
- The still and the og image still showed Phase 0's engine.

Both are in the README under "Found by rendering".

**Keys work as soon as the page has focus.** `tools/smoke-play.mjs` loads the game, holds W
without clicking first, and checks that the figure walks about 1.4 m/s. It runs as part of
`tools/smoke.sh`, on production below.

## Production check

Production runs round 2's game plus three later changes. None of them changes anything the
gate judged at 1440×900:
- **b9dae1b:** tall frames turn a composed shot toward the figure. The 390-wide captures
  found the problem, and the change does nothing at an aspect of 1.3 or wider.
- **6cf0934:** the still that shows with WebGL off, its tall version and the og image are
  re-rendered from the Phase 1 engine, with new alt text. Images only.
- **55ff93e:** `?perf=1` draws each frame six times instead of three, and the bench times
  the shadow's two passes as two steps. Both change only how passes are timed. The passes
  are the same, and the stills re-render pixel-identical.

Every commit after 55ff93e changes only tools, docs and the README, and none touches
`src`, `public`, `index.html`, the Vite config or the package files: 500ba76, 2852c6e,
6bcb90f, 1bb6e06, ba55c9f, de7e5d6, 34e7909, 0825598, 88637f0 and b622dc9. So production serves the
bundle the speed walks ran.

- **Live:** https://wanderseam.vercel.app. **Repo:** https://github.com/brandon-lai/wanderseam.
- **Shipped by `git push`:** `phase-1` merged into `main` as d4694d2 (`--no-ff`; its tree is
  the same as `phase-1`'s b622dc9, whose preview built green first). `vercel deploy` was
  never run.
- **SHA check for d4694d2,** at 23:23Z on 5 Dec:
  - GitHub's commit status says "Vercel: success" ("Deployment has completed").
  - The production deployment behind wanderseam.vercel.app is
    dpl_BobQoKUZyRXxTcyzrKA2bpg7yEQA (source git, target production, ref main). Vercel's API
    gives its commit as d4694d2, which equals HEAD.
  - The push that adds this section repeats the check, and the Phase 1 report records it.
- **The bundle:** production serves `main-DBiBfeSY.js` and `main-DI5w88gp.css`, the same
  content-hashed files the speed walks ran.
- **Smoke test:** `tools/smoke.sh` passed **49 of 49** on production (load average 4.0 to 4.8).
  - **Phase 0's 33 checks:** routes, the real 404, the ship surfaces, the head tags, asset
    caching, and that nothing outside the build output is served.
  - **Phase 1 added 16.** Three check that the main bundle references the generator worker
    and the physics chunks, and that both are served.
  - The other 13 are `tools/smoke-play.mjs`, run in Chrome on this Mac's GPU against
    production:

    | Check | Result |
    | --- | --- |
    | WebGPU runs | WebGPU |
    | The layout hash for `?seed=12345` equals this checkout's generator | c3f84640 = c3f84640 |
    | No text on screen while playing (no HUD) | none |
    | W walks at about 1.4 m/s, with keys working on focus and no click | 2.76 m in 2 s, grounded |
    | Shift runs at about 4 m/s | top speed 3.96 m/s |
    | Space hops and lands | left the ground, grounded after |
    | E sits | on grass |
    | Sitting pulls the camera back into the sit shot | sit shot |
    | E stands up again | stands |
    | The automated checks over the session | 0 failures in 612 steps and 612 frames |
    | `?gl=2` runs on WebGL2 | WebGL2 |
    | WebGL2 builds the same layout | c3f84640 = c3f84640 |
    | Each load without `?seed=` draws a fresh seed | 4196039829, then 166047476 |
- **The look test still repeats:** `?capture=1&view=0` to `3` on production, on WebGPU at
  1440×900, built Phase 0's fixed seed (20251204, layout hash ff83106d) and rendered all
  four composed views. I opened the four frames. They are on this Mac only, in
  `local/p1/prod-check/`.

## Decisions

Every Phase 1 decision about play, the camera, the meadow and the engine is in the README
with its reason. These are about the gate and the ship:

- **The gate's seeds come from a public beacon** (drand), so nobody, including the builder,
  could pick or foresee them, and anyone can check the draw from `seeds.json`.
- **Judges see one seed each, four frames to a sheet at 720×450.** A whole seed's 155
  frames at full size would be 155 image reads per judge; 2×2 sheets keep each frame big
  enough to judge (half of 1440×900) at 39 reads.
- **The sweep stands the walker at grid points rather than flying the camera**, so every
  view is one a player could stand in, with the follow camera at its defaults.
- **Round 2 reran everything**, all three walks, sweeps and plants, on the new build with new
  judges and new IDs, rather than rejudging only the failed frames.
- **Tall frames turn composed shots toward the figure** (b9dae1b, after the gate). Found by
  the 390 captures; it's a no-op at an aspect of 1.3 or wider, so the gate's 1440×900 frames
  are unchanged by it.
- **The stills were rendered again** (6cf0934). The still fallback and og image showed
  Phase 0's engine; the portrait still is now the walk up to the tree, because a portrait
  arrival view cuts the tree off.

## Before Phase 2

From the gate, the recheck and the captures, most visible first:

1. **The cloud bases.** Each cumulus is cut flat with a hard 1.5 px edge (`BASE_V` in
   `src/engine/sky.ts`); one judge read five of them as rectangular gaps in the sky. Soften
   the cut into a painted underside.
2. **gemini-4-carbon's cues from the recheck:** the boulder's planes read as polygon facets,
   the limbs as cylinders, the clouds' dark rims as outlines, the canvas grain as one
   screen-space layer, the flowers as stamped repeats, and the standing figure as a
   mannequin. Walking softens the last (the figure is never still for long), and none
   reached a majority in the gate, but they are what a sceptical eye sees first.
3. **Walls and rocks in shade.** At a distance, walls go dark as slabs: one judge flagged
   three frames on seed 3775892196. A rock's shaded side is one flat slate plane that can
   read as a hole (e0b791). Lift both shaded sides toward the recipe's shadow colour, and
   keep some stroke in them.
4. **Up close:** near flowers read small; the figure's shadow is blocky at the sun map's
   texel size; grass shows dark dashes where blades overlap in shade; bark loses its
   plates within a metre; the shirt goes cyan in deep shade.
5. **The edge's canvas** read as "untextured" to one judge. It's deliberate, but a little
   more weave and a few stray pencil marks would make that plainer.
6. **The handover's longest main-thread task** is about 120 ms: 121.5, the median over the
   12 speed-walk loads, and 128 at most.
   - Props (107 ms) and the sky, post and play setup (111) are each one task.
   - Then come the shadow bake (71), compile (57), the three warm frames (46), the tree
     (40), and collider jobs of up to about 31 ms.

   Phase 3's warm-up builds the next world while you walk, with GPU work sliced to about
   2 ms a frame, so these need slicing or moving into the worker before then. Generation
   itself already runs in the worker, at about 740 ms here.
7. **Speed** (from [Performance while walking](#performance-while-walking)):
   - **WebGPU's scene p95** (6.96 scaled, against 6) is mostly the field walls near the
     camera.
     - Draw their shadow from the 20-face pebble.
     - Cull the casters to the shadow's window.
     - Bring the 80-face pebble in from 90 m.
   - **WebGL2's scene line** (6.9 to 10 scaled, against 6): the largest part that doesn't
     scale with pixels is the flowers, which have no cull there.
     - An indexed quad (4 vertices instead of 6) would be pixel-identical, and would save
       about a third of their vertex work.
     - A cull that WebGL2 can run, per chunk on the CPU, would save most of it.
     - After that come the props' 67 or so draws.
   - **A WebGL2 hitch:** WebGL2 drops one frame 17 s into seed 648952733's walk, during the
     orbit, at both DPRs. Find what it does there for the first time.
   - **The simulation's p95** sits on its 1 ms line once scaled.

## For Brandon

- Walk a seed of your own on production: https://wanderseam.vercel.app (each load is a
  fresh seed; `?seed=N` picks one). Drag with the left button to look, the wheel zooms,
  Shift runs, Space hops, E sits.
- The walk videos are on this Mac only, because they're gitignored. Each is about 300 MB:
  - round 2, which passed:
    `/Users/brandon/Documents/Dev/wanderseam/local/p1/gate/r2/<seed>/walk/video.mp4`;
  - round 1: the same path under `r1/`.

  Each walk's folder also holds every sampled frame (`samples/`) and the per-frame records
  (`images.jsonl`, `trace.jsonl`). The sweep's views are in `…/<seed>/views/`. The exact
  2×2 sheets each judge was shown are in `…/gate/r1/judge-sheets/` and
  `…/gate/r2/judge-sheets/`, one folder per judge, named as in its prompt.
- The domain: links still use wanderseam.vercel.app. Buying a domain is your call.
