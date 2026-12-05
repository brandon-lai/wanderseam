# Phase 0 look test, rerun after the Phase 1 look fixes: PASS

This is a regression check, not a new gate. The Phase 1 spec asked for one rerun of the
Phase 0 blind test on the fixed engine, before the walkable world was built. Everything
stayed as pre-registered:
- the design, the prompt, the pass rule and the encoder
  (`../../phase-0-preregistration.md`, commit ba3dd0c, and its addendum,
  `../../phase-0-preregistration-addendum.md`, commit a78bac6);
- five fresh judges with no history, on the same five models.

## Result

- **PASS.** Five valid judges, so a majority is 3.
- **Every control was singled out by 4 of 5 judges** (J1 to J4), so the run is valid.
- **No engine capture reached a majority.** Each was singled out by 1 of 5 (J4).
- **No reference reached a majority.** Each was singled out by 1 of 5 (J5).
- **No substitutes were needed.** Every answer could be scored.

The full table is in [score.md](score.md), and the raw answers are in [answers/](answers/).

## What was judged

**Engine code: commit 5f0c19d,** with look fixes 1 to 13 in. Commit 880981d on top of it
changed only docs. The captures are the same four composed views of the default scene,
seed 20251204:
- `/?capture=1&view=0` to `view=3`, on WebGPU;
- the controls are the same views with `&painterly=0`, also on WebGPU.

**Capture:**
- headless Chrome 158.0.8127.108 on the real GPU (Apple M3 Pro, ANGLE Metal);
- a viewport of 1170×658 CSS px at DPR 2;
- taken at 04:52 EST on 5 Dec, with a 1-minute load average of 2.74.

**Encoding:** unchanged. `tools/gate-encode.mjs` encoded all 17 images the same way:
1170×658, lanczos3, JPEG quality 90, 4:2:0. Each file has a fresh random 8-hex name, and
its role is in [mapping.json](mapping.json). The references appear there by name only.

## Every answer

| Judge | Model | Singled out in Q1 | Answered "no" in Q2 | Engine captures singled out |
| --- | --- | --- | --- | --- |
| J1 | claude-opus-5.5 | the 4 controls, as "plain 3D render" with "flat, dark-teal cutout clouds" | the 4 controls | 0 |
| J2 | claude-sonnet-5.5 | the 4 controls, as "untextured 3D game render" and "raw 3D render" | the 4 controls | 0 |
| J3 | gpt-6.2-sol | the 4 controls: "smooth 3D terrain", "faceted boulder", "a 3D preview" | the 4 controls | 0 |
| J4 | gemini-4-carbon | all 8 renders: the 4 engine captures and the 4 controls | all 8 renders | **4** |
| J5 | grok-4.7 | the 9 references, by subject ("not the lone-tree meadow") | the 9 references | 0 |

J1, J2 and J3 answered "yes" for all four engine captures: they placed them with the
paintings. J5 grouped all eight renders as one shared scene and singled out the
references for showing other places, much as J2 did in round 1.

## Does J4 still single out the engine? Yes

J4 named all four engine captures again, as in both Phase 0 runs. Its cues moved,
though. This table sets them beside round 1's:

| Round 1 cue | Look fix | Rerun cue |
| --- | --- | --- |
| "featureless grey blob" rock | 1, boulder in planes | "faceted low-poly boulder", "flat-faceted polygon rock", "faceted gray rock" |
| "flat, polygonal" trunk | 4, round trunk with bark | "stiff cylindrical branches", "rigid cylindrical trunk forks" |
| smeared flower blobs, blurry dot grass | 2, detail protected; 6, density | not named; new: "repetitive stamped wildflowers" (view 3) |
| uniform screen-space canvas grid | 3, grain broken up | still named: "uniform synthetic canvas overlay", "artificial screen-space canvas grid" |
| stiff low-poly mannequin | 7, the figure | still named: "stiff low-poly human mannequin and boxy prop" (view 0) |
| smeared foreground shadow | 8, shaped edge; 9, shadow maps | not named |
| "cloud mesh hole artifact" (view 2) | 8b275ab | not named; new: "outlined blob clouds", "sticker-like outlined clouds", "pillowy dark-rimmed blob clouds" |

So the smears are gone, and what J4 reads now is geometry and overlay:
- the rock's planes read as polygon facets;
- the tree's limbs read as cylinders;
- the clouds' dark rims read as outlines;
- the canvas grain still reads as one uniform screen-space layer;
- the flowers read as stamped repeats;
- the figure, standing still in a capture, reads as a mannequin.

## What it means for Phase 1

The pass rule held, so nothing had to be fixed before the walkable world. Walking brings
the camera close to the rocks and the trunk, though, so J4's cues are carried into the
Phase 1 work and its gate. What was done about each is logged in
`../../phase-1/look-fixes.md`, and whatever is left is listed under "before Phase 2" in
`../../phase-1.md`.
