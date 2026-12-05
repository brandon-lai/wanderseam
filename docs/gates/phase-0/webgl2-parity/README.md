# Phase 0 WebGL2 parity run (not the gate)

The pre-registration (`../../phase-0-preregistration.md`, "WebGL2 parity run") asks for the
gate's procedure to run once more on the WebGL2 backend after the gate is decided. The gate
itself was decided by [round 1](../round-1/README.md): PASS. This run is reported, and it
doesn't change that.

## Result

The same rule as the gate, applied to this run, gives the same answer:
- **Five valid judges,** so a majority is 3.
- **Every control was singled out by 4 of 5 judges** (J1, J3, J4 and J5), so the run is
  valid.
- **No engine capture reached a majority.** Each was singled out by 1 of 5 (J4).
- **No reference was singled out** by any judge.
- **No substitutes were needed.** No answer was unscorable.

The full table is in [score.md](score.md), and the raw answers are in [answers/](answers/).

## What was judged

**Engine code: commit 1228012.** That is the round-1 look plus two changes made after the
gate was decided:
- the cloud-hole fix (8b275ab), which changed pixels only inside cloud sprites;
- WebGL2-only speed work (1228012), whose WebGL2 captures are byte-identical before and
  after for all four views.

**Captures:** the four composed views, `/?capture=1&view=0` to `view=3`, plus `&gl=2`.
- The capture tool refused to save unless `window.__ws.backend` was `WebGL2`.
- The controls are the same views with `&gl=2&painterly=0`.
- Headless Chrome 158 on the real GPU (Apple M3 Pro, ANGLE Metal), 1170×658 CSS px at DPR 2,
  so a canvas of 1520×855 under the engine's 1.3 MP cap.
- The 1-minute load average when capturing was 4.07.

**Encoding:** identical to round 1. All 17 images are 1170×658, lanczos3, JPEG quality 90,
4:2:0, with new random names.

**Judges:** five new `explore` subagents with no history, each given only its prompt in
[prompts/](prompts/), on the same models as round 1.

| Judge | Model |
| --- | --- |
| J1 | claude-opus-5.5 |
| J2 | claude-sonnet-5.5 |
| J3 | gpt-6.2-sol |
| J4 | gemini-4-carbon |
| J5 | grok-4.7 |

## Pixel comparison with WebGPU

The same eight frames were also captured on WebGPU at the same commit, straight after, with
a load average of 4.04. Each pair is compared on the full 2340×1316 screenshots:
- **Mean absolute difference:** per channel, on the 0 to 255 scale.
- **Over 16:** the share of pixels where any channel differs by more than 16.

| View | Mean abs. diff R | G | B | Over 16 | Largest diff |
| --- | --- | --- | --- | --- | --- |
| engine view 0 | 0.443 | 0.489 | 0.553 | 0.275% | 104 |
| engine view 1 | 0.359 | 0.448 | 0.453 | 0.212% | 107 |
| engine view 2 | 0.382 | 0.440 | 0.524 | 0.299% | 133 |
| engine view 3 | 0.458 | 0.489 | 0.546 | 0.187% | 104 |
| control view 0 | 0.056 | 0.042 | 0.044 | 0.059% | 152 |
| control view 1 | 0.064 | 0.051 | 0.055 | 0.054% | 93 |
| control view 2 | 0.049 | 0.037 | 0.035 | 0.051% | 100 |
| control view 3 | 0.038 | 0.029 | 0.029 | 0.027% | 121 |

The two backends paint the same picture. A heat map of the pixels over 16 shows them only on
the edges of cut-out cards: the canopy's silhouette against the sky, and the rims of flower
dabs. The painterly views differ more than the controls because the Kuwahara filter spreads
each edge difference over a few pixels.

## Read honestly

The pattern matches round 1:
- **J4 (gemini-4-carbon)** again singled out all four engine captures as filtered 3D
  renders. It named the same cues as in round 1: the canvas grid, the polygonal trunk, the
  grey boulder, the stiff figure, the smeared flowers and the blurred grass. These are
  listed under "Before Phase 1" in `../../phase-0.md`.
- **J2 (claude-sonnet-5.5)** answered "none" and "yes" for all seventeen images, controls
  included. So it scored nothing, and it couldn't tell the control apart either.
- **J1, J3 and J5** placed every engine capture with the paintings and singled out every
  control.
