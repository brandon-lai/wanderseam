# Phase 0 gate, round 1: PASS

The gate is "Screenshot sits beside the references without standing out". This round ran
under the pre-registration (`../../phase-0-preregistration.md`, commit ba3dd0c) and its
addendum (`../../phase-0-preregistration-addendum.md`, commit a78bac6). Both were
committed before any judge saw an image.

## Result

- **PASS.** Five valid judges, so a majority is 3.
- **Every control was singled out by 4 of 5 judges** (J1, J3, J4 and J5), so the round
  is valid.
- **No engine capture reached a majority.** Each was singled out by 1 of 5 (J4).
- **No reference was singled out by a majority.** Each was singled out by 1 of 5 (J2).
- **No substitutes were needed.** No answer was unscorable.

The full table is in [score.md](score.md), and the raw answers are in [answers/](answers/).

## What was judged

**Engine code: commit a78bac6.** The captures are the four composed views of the
default scene, seed 20251204:
- `/?capture=1&view=0` to `view=3`, on WebGPU;
- the controls are the same views with `&painterly=0`, also on WebGPU.

**Capture:**
- headless Chrome 158 on the real GPU (Apple M3 Pro, ANGLE Metal);
- a viewport of 1170×658 CSS px at DPR 2, so a canvas of 1520×855 under the engine's
  1.3 MP cap;
- the 1-minute load average when capturing was 3.18.

**Encoding:** all 17 images were encoded the same way: 1170×658, lanczos3, JPEG quality
90, 4:2:0.

**Files:** each has a random 8-hex name, and its role is in [mapping.json](mapping.json).
The references appear there by name only; their images are kept out of this repository.

## Judges

Each judge was a new `explore` subagent with no history, given only its prompt in
[prompts/](prompts/).

| Judge | Model |
| --- | --- |
| J1 | claude-opus-5.5 |
| J2 | claude-sonnet-5.5 |
| J3 | gpt-6.2-sol |
| J4 | gemini-4-carbon |
| J5 | grok-4.7 |

## Read honestly

The rule passed, but two judges saw the engine captures as renders.

**J4 (gemini-4-carbon)** singled out all four engine captures as "Shader-filtered 3D
render". The cues it named:
- a featureless grey blob of a rock;
- a flat, polygonal tree trunk;
- smeared flower blobs and blurry dot grass;
- a uniform screen-space canvas grid;
- a stiff low-poly mannequin for the figure;
- a smeared foreground shadow;
- a "cloud mesh hole artifact" in engine view 2 (`7a959fb5`).

**J2 (claude-sonnet-5.5)** grouped all eight renders, engine and control together, as
"the tree-meadow render series (3D render or its filtered version)". It singled out the
nine references instead. So it scores no engine capture, but it did not mistake the
engine for a painting.

So three of the five judges placed the engine captures with the paintings, and two
recognised them as renders.

## After the round

**The cloud hole was real.** A few pixels of sky showed through the small right-hand
cumulus in view 2, where two puffs of the baked sprite overlapped without covering the
gap between them.
- It was fixed after the gate was decided, in commit 8b275ab.
- The fix uses no random numbers, so recaptured views changed only inside cloud
  sprites.
- The pre-registration allows look revisions only after a failed round, so this round
  stands as the gate result, and no further round was run.

The remaining cues are listed under "Before Phase 1" in `../../phase-0.md`.
