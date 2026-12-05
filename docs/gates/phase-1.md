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

TBD-SPEED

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

TBD-PROD-CHECK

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
6. **The handover's longest main-thread task** is TBD-HANDOVER ms. Phase 3's warm-up
   builds the next world while you walk, so the collider jobs and instance uploads
   need slicing to about 2 ms before then.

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
