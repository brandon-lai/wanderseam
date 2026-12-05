# Phase 1 gate: pre-registration

Written and committed before any gate run, before the gate's seeds exist and before any
judge has seen a frame. Nothing in this file changes after results are seen. If the design
turns out to be invalid, a new pre-registration is written in a new file, and the report
says so.

## The gate

PRD roadmap, Phase 1: "Walkable world. Character, camera, recipe system, generator, world
edges." Gate: "10 minutes walking 3 seeds with no ugly or empty spot."

Read here as: on three Lone Tree Meadow seeds nobody tuned against, a player's walk of at
least ten minutes, plus a sweep of standing views over the whole core and edge band, shows
no frame that a majority of fresh judges call ugly or empty, and no automated check fails
on any physics step or frame.

## The build under test

- A commit on the `phase-1` branch at or after the one that adds this file: the **gate SHA**,
  recorded for each round.
- The production bundle: `npm run build`, served from `dist/` by
  `npx vite preview --port 5392 --strictPort`. The same files Vercel serves.
- Google Chrome on this Mac, headless with the real GPU, driven over CDP (`tools/cdp.mjs`,
  `gpu: true`). Viewport 1440×900 CSS pixels at device pixel ratio 1.
- WebGPU. `tools/walk.mjs` stops if `window.__ws.backend` is not `WebGPU`.
- One GPU job at a time on this Mac, with the load average recorded at the start, every
  30 s and the end of each walk, and at the start and end of each sweep.

## Seeds

- Recipe: Lone Tree Meadow (the only recipe in Phase 1).
- Three seeds, drawn by `node tools/gate1-seeds.mjs` after this file is committed:
  - the drand quicknet beacon (chain `52db9ba7…e971`), at the first round whose time is at
    least 60 s after the committer time of the commit that adds this file;
  - the tool checks that the beacon's randomness is SHA-256 of its signature;
  - seed *i* is the first four bytes of SHA-256(`<randomness hex>:<i>`) as an unsigned
    big-endian integer, for *i* = 1, 2, 3, …, skipping 0, every seed used in development
    (1 to 12 and 20251204) and repeats, until there are three.
- The draw is recorded in `docs/gates/phase-1/seeds.json` (round, randomness, signature,
  seeds) and committed before the first gate walk.
- The seeds are never re-rolled or replaced, and every round uses the same three.

## The walks

One walk per seed per round:

```sh
node tools/walk.mjs --seed=S --url=http://localhost:5392/ --out=local/p1/gate/rN/S/walk --video --images
```

- **Driven through the test hook** (`window.__ws.play`), through the same input path a
  player uses (keys, mouse, wheel and the pilot's held stick).
- **The itinerary** is fixed by the world (the code is in `tools/walk.mjs`):
  1. idle 8 s at the arrival;
  2. orbit a full turn (8 s), tilt down and back (3 s);
  3. scroll out to the wide view and back, then in to the close follow and back (about 9 s);
  4. **the tour**: every point of interest, in the order that makes the shortest route of
     straight legs from the arrival, plus how far the last one is inside edge distance
     500 m. Legs over 30 m run and walk the last 8 m; every other running leg hops every
     3 s. A point of interest is reached when the feet are within its radius plus 1.5 m,
     then the walker stands 2 s. Folded into the tour:
     - **a hop onto a rock**: of the free-standing rocks (not a cairn's or a wall's stones)
       whose top is 0.3 to 0.5 m above the ground, whose narrower half-width is at least
       0.5 m and that have nothing on top (a ray cast straight down at the centre meets the
       rock within 0.1 m of its top), the one that adds the least detour to a leg, taken
       before that leg. The walker goes to a point 2.6 m beyond the rock's wider half-width
       on the near side, walks straight at it, hops (A) when the feet are within the
       narrower half-width plus 0.5 m of its centre, stops once standing on top, and
       stands 1.5 s;
     - **a sit**: at the bench if the world has one, else a seat at the foot of the tree,
       else any seat at the foot of a point of interest, taken after reaching that point
       of interest; else, after the tour, the nearest rock seat. The walker walks to the
       free spot nearest a point 0.9 m in front of the seat (else behind it) until within
       0.4 m of it, steps towards the seat if still over 1.2 m from it, and presses E (if
       that doesn't sit within 1.2 s, the gamepad's X, then E again), sits 8 s, then
       stands up with a hop;
     - **an idle** of 14 s with all input released (the wide shot starts after about 6 s)
       at the first point of interest, or the second if the sit is at the first;
     - **a walk across open ground**: on the longest leg, if it is over 120 m, its first
       70 m walked, not run;
  5. **the edge**: from where the tour ended, along whichever axis (±x or ±z) points most
     directly outward, run to edge distance 500 m (walking the last 20 m), walk outward
     12 s, then run outward 20 s, so the curve back is met at a walk and at a run;
  6. **the wander**: legs to free spots 40 to 120 m away in random directions, inside edge
     distance 470 m, drawn from a PRNG seeded by the world seed; 45% run, 15% hop every
     3 s (the first leg runs and hops every 2.5 s); before a leg, 25% orbit (up to
     ±700 px across and ±60 px up and down) and 12% stand 4 s. The wander lasts until
     600 s after the walk's start.
- **Length**: the longer of 600 s and the itinerary's fixed part (steps 1 to 5), which
  always completes. A step that misses its aim (a hop that lands short, a sit that doesn't
  sit) is reported as it happened; it doesn't stop the walk.
- **Video**: Chrome's screencast, every composited frame (JPEG q85, 1440×900), encoded to
  H.264 at 4 Mb/s and 30 fps. Kept locally (gitignored), not committed.
- **Path map**: the feet every 0.5 s, drawn over the top-down map of the core
  (`tools/world-map.mjs`) with the points of interest, seats, rocks, walls, the arrival and
  the sweep's standing points.
- A walk that doesn't complete (a tool error, a browser crash) is rerun from the start on
  the same seed and build, before any judge sees that seed's frames, and the report says so.

## Sampling

- **One frame in every 10 s window** of the walk, counted from its start, to its end. In
  window *k* the sample is the first screencast frame at or after a time drawn uniformly
  inside the window from a PRNG seeded by the world seed, so the samples can't lock onto
  the itinerary's rhythm.
- Every sample goes to the judges. None is removed or replaced.

## The coverage sweep

One sweep per seed per round, after its walk:

```sh
node tools/views.mjs --seed=S --url=http://localhost:5392/ --out=local/p1/gate/rN/S/views
```

- **The core**: a 5×5 grid centred on the origin at 200 m spacing (x, z ∈ {−400, −200, 0,
  200, 400}). At each point the walker is placed at the nearest free spot within 12 m and
  faces three headings 120° apart, from an offset drawn from a PRNG seeded by the world
  seed: 75 views.
- **The edge band**: eight points at edge distance 555 m (the four sides and the four
  diagonals), each facing outward and along the edge: 16 views.
- Each view: the follow camera at its defaults, a 1 s settle, then the next screencast frame
  (JPEG q85, the same encoding as the walk's samples).
- 91 views per seed, all to the judges.

## Planted frames (the validity check)

Four per seed per round, made by the same `tools/views.mjs` run, in the same screencast
encoding, mixed in blind with the real frames:

1. **The camera inside a rock**: the eye posed 0.25 m off the boulder's collider surface
   (inside the near plane's 0.3 m), looking 50° off the face's inward normal, so the near
   plane cuts through the stone: the face fills part of the frame, flat and close, and the
   world shows through the cut over the rest. A ray back along the surface normal must meet
   the rock within 0.3 m, or the next side 45° round is tried.
2. **The painterly pipeline off** (`?painterly=0`): the same world as plain lit three.js.
3. **The ground stripped of flora** (`?flora=0`).
4. **A hole in the terrain** (`?hole=x,z,4`): 8 m across, centred 8 m from the figure on
   the line to the camera.

Each is taken at a spot drawn from a PRNG seeded by the world seed, inside edge distance
450 m, at least 60 m from every sweep point and 80 m from each other (the camera inside a
rock is at the boulder).

## Judges

- **Five judges per seed per round**, each a fresh subagent with no conversation history,
  started through this CLI's task tool as agent type `explore`, with its model set
  explicitly: claude-opus-5.5, claude-sonnet-5.5, gpt-6.2-sol, gemini-4-carbon, grok-4.7.
  These are Phase 0's five models.
- **Substitutes**, used in this order if a judge's answer can't be scored (see Scoring):
  gpt-6.1-sol, gemini-4-argon, claude-haiku-5.5, gpt-5.6-sol. Every substitution is
  reported.
- A judge sees **one seed's frames**: its walk samples, its 91 sweep views and its 4
  planted frames.
- **Encoding** (`tools/gate1-judge.mjs encode`):
  - each frame gets a random 6-hex ID, new every round;
  - for each judge the frames go in a fresh random order, four to a 2×2 contact sheet;
  - each frame is 720×450 (sharp lanczos3) with its ID in a strip beneath it;
  - each sheet is a JPEG at q90 with a random 8-hex name, in a new `/tmp` folder that holds
    only that judge's sheets.
- Each judge gets the prompt below and nothing else: no PRD, no code, no hint which frames
  are which.
- The ID-to-frame mapping and the prompts are kept outside the repository, in the build
  session's private folder, until every judge in the round has answered. No round's records
  enter `docs/gates/` before then.
- Every round uses new judges, never one that has seen an earlier round.

## The prompt (exact)

The only part that varies is the list of sheets.

```text
You are judging still frames from a quiet, painterly third-person walking game: a small figure in a straw hat crossing a wide meadow with one huge tree, where at the world's far edge the painting fades on purpose to pencil underdrawing and then to bare canvas.

Look at every contact sheet listed below, using your file-viewing tool on each one. Each sheet holds up to four frames, each with its six-character ID in the strip beneath it. Do not open, list or search any other file or folder, and do not run any commands.

Sheets (path, then the IDs on it):
<one line per sheet: its path, then its frame IDs>

For each frame, decide whether it is:
- ok: it could be a frame of a finished, good-looking game of this kind;
- ugly: something in it looks wrong or unpleasant, for example broken or missing graphics, the camera inside or clipping through something, harsh or glitchy rendering, or an awkward or unreadable view;
- empty: a large part of it shows nothing worth looking at, such as bare featureless ground or a blank area (the sky and the deliberate pencil-and-canvas edge don't count).

Reply in exactly this format and nothing else, one line per frame, every ID exactly once:
<ID>: ok
<ID>: ugly - <one line on why>
<ID>: empty - <one line on why>
```

## Automated checks

All must have **zero failures** on every physics step and every drawn frame of every walk
and every sweep (the hook's checks, `src/play/checks.ts`), and on every screencast frame of
every walk and every sweep view (the image checks, `tools/frame-checks.mjs`). The planted
frames are not checked against the pass rule; whether the image checks catch them is
reported.

On every physics step (60 Hz):

| Check | Fails when |
| --- | --- |
| `nan` | the feet aren't finite |
| `fallThrough` | the feet are more than 0.1 m under the ground (the bilinear height of the 1.25 m terrain grid) |
| `pastEdge` | the feet's edge distance passes 580.5 m (the clamp, 580 m, plus 0.5 m) |
| `stuck` | movement input is held (over 0.3 of full, not seated, not placed by the hook) for 3 s and the feet move less than 0.3 m across the ground; once per episode |
| `slopeStand` | grounded on a contact steeper than 35.5° |
| `slopeTerrain` | grounded on the land (within 0.05 m of it) where the land is steeper than 35.5° |
| `slopeClimb` | over any 1 s window, grounded at both ends with no hop, seat or teleport in it, the rise is more than tan 35° of the distance walked plus 0.15 m |
| `slopeSlide` | sliding off steep ground faster than 2.45 m/s downward |

On every drawn frame:

| Check | Fails when |
| --- | --- |
| `cameraInSolid` | a ball round the eye through the near plane's corners touches any collider (land, rocks, trunk, walls, props) |
| `cameraInCanopy` | the eye is inside a canopy clump's full radius |
| `cameraUnderGround` | any corner of the near plane is below the land |
| `figureShare` | while walking (grounded, over 0.5 m/s, not seated) on the follow camera at its defaults (not blending, nothing being cleared, zoom 1 ± 0.03, elevation default ± 0.5°), the figure's 1.74 m projects to less than **0.085** or more than **0.115** of the frame's height |

On every screencast frame, decoded at a quarter size (360×225, by the JPEG decoder's own
scaling) and cut into 8×8 blocks (32×32 screen pixels):

| Check | Fails when |
| --- | --- |
| `black` | more than 40 quarter-size pixels have every channel at 10 or below |
| `hole` | 6 or more connected ground blocks are sky-coloured (blue ≥ 200, blue − red ≥ 25, green > red). Ground blocks are those whose centre is at least 5° below the horizon, from the camera's pitch and field of view at that frame |
| `flat` | 120 or more connected ground blocks have a luma SD under 2 and aren't bare canvas (red ≥ 225, green ≥ 215, red − blue ≥ 12) |

The sky is never ground, and canvas is excluded from `flat`, so the deliberate edge passes.

## Scoring

- A frame is **flagged by a judge** when the judge's line for it says `ugly` or `empty`.
- An answer **can't be scored** if the judge's run fails or returns nothing, a line is
  missing for any frame on its sheets, it names an ID that isn't on its sheets, it gives
  one ID two different verdicts, or it says (outside its verdict lines) that it couldn't
  view the sheets. Each judge that can't be scored, substitutes included, is replaced by
  the next substitute, until five are valid or the substitutes run out.
- Answers are saved verbatim before scoring and never edited. The parser accepts the
  format's small variants (Markdown bold or code fences, a dash or colon after the ID).
- **Majority**: more than half of the valid judges for that seed (three of five). A seed
  needs at least three valid judges; with fewer once the substitutes run out, the round is
  invalid.
- **Valid**: for every seed, at least **3 of its 4 planted frames** are flagged by a
  majority. If any seed falls short, the round is **invalid**: neither a pass nor a fail.
  The design is then redesigned under a new pre-registration, and the report says so.

## The pass rule

A round **passes** when all of these hold:

1. it is valid;
2. **no real frame** (walk sample or sweep view) of any seed is flagged by a majority;
3. **every automated check has zero failures** across the three walks and three sweeps.

Otherwise it **fails**.

## Rounds

- Round 1 judges the first gate run. After a failed round, the game may be revised (its
  source and assets: engine, world, camera, character). The test does not change: not the
  itinerary, sampling, sweep, plants, encoding, prompt, thresholds, models or pass rule. A
  bug fix to a tool that doesn't change what it measures is allowed and reported.
- Each new round reruns all three seeds' walks, sweeps and plants on the new gate SHA, with
  fresh judges and new IDs.
- At most three revisions, so at most four rounds. If round 4 fails, Phase 1 ships as it
  is, the report says so honestly, and the build stops at Phase 1.
- Every round is reported, pass or fail. A failed gate is never called passed.

## Records

- **Committed** to `docs/gates/phase-1/round-N/`:
  - every judge's raw answer, with its model;
  - the score table, and the ID-to-frame mapping (after every judge has answered);
  - the contact sheets: each seed's frames in time order, 3×3 at 480×300 with ID and what
    each frame is (the judges saw the same frames in their own random orders, 2×2);
  - every real frame flagged by any judge, and the four planted frames, at full size;
  - the path maps;
  - the check results: each walk's `summary.json`, `checks.json`, `images.json` and
    `actions.json`, each sweep's `sweep-checks.json` and `views-summary.json`.
- **Local and gitignored** (`local/p1/gate/`), with their paths in the report: the videos,
  every screencast frame's check values (`images.jsonl`), the frame traces and the full
  frame sets.
