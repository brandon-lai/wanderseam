# Phase 0 gate: addendum to the pre-registration

Written and committed on 5 December 2026, before round 1 and before any judge saw any
image. The pre-registration (`phase-0-preregistration.md`, commit ba3dd0c) is unchanged.
The prompt, pass rule, validity rule, models, image count and encoding all stand as
written.

This file records where the procedure has to be more specific than the pre-registration's
text, and the one place where a fact in that text no longer holds.

## 1. The drawing buffer is smaller than the pre-registration says

The pre-registration gives the capture as "Viewport 1170×658 CSS pixels at device pixel
ratio 2 (drawing buffer 2340×1316)". The engine has since capped its canvas at 1.3
megapixels, the same cap as its painterly passes (commit 74ee9d3), to fit the post budget.
At that viewport the canvas is therefore 1520×855. The browser scales the finished frame
up to the 2340×1316 viewport, the way it does for every visitor with a high-DPR screen.

The capture itself is unchanged:

- CDP `Page.captureScreenshot` of the 2340×1316 viewport, once `window.__ws.ready` is true;
- then sharp lanczos3 down to 1170×658.

The pre-registration asks for "default settings otherwise (… default resolution scale)",
and the cap is the default.

## 2. Headless Chrome, with the real GPU

Headless Chrome 158.0.8127.108 on this Mac provides WebGPU on the real GPU. Its flags are
`--headless=new --use-angle=metal --enable-gpu --ignore-gpu-blocklist
--enable-unsafe-webgpu --enable-webgpu-developer-features` (the last one makes GPU
timestamp queries unquantized, for the timings). So the captures are headless, as the pre-registration prefers,
and the capture tool refuses any page whose `window.__ws.backend` isn't the expected
backend.

Headless screenshots carry the engine's exact pixels.

- At DPR 1, a headless screenshot equals the engine's own render-target readback
  (`window.__ws.grab()`) byte for byte (`tools/grab-check.mjs`). That holds for painterly
  and control frames, on WebGPU and WebGL2: maximum difference 0 on all four.
- Headed Chrome's screenshots are colour-managed to the display profile (about a 5% shift
  in some channels), so no headed capture is used.

## 3. The control, in full

The control matches the pre-registration's description: "plain lit three.js: the same
geometry and base colours with standard PBR materials, a directional sun and a hemisphere
light, a plain gradient sky, flat cloud cards and no post-processing". For the record, its
details:

**Materials**
- Every surface uses `MeshStandardNodeMaterial` (roughness 0.9, metalness 0) with the
  surface's base colour.
- Foliage, grass and flower cards use three's hard alpha test (0.4), with no
  alpha-to-coverage.

**Lights**
- A `DirectionalLight` at intensity 3.2, along the painterly sun's direction.
- A `HemisphereLight` at intensity 1.1, from the recipe's sky colour to its deep-grass
  colour.

**Sky and clouds**
- The sky dome is a plain two-stop gradient, from the horizon colour to the zenith colour.
- The clouds are flat cards with the same silhouettes, on a standard material in the
  recipe's cloud colour, with the card's own camera-facing normal.
  - Until commit 96d66d8 they used the painterly path's sculpted normals, which the
    pre-registration's "flat cloud cards" excludes.
  - That was fixed before round 1.

**Renderer**
- Multisampling on, no tone mapping, sRGB output.
- No post-processing.

## 4. The judges' harness

- Each judge is a new subagent started through this CLI's task tool, as agent type
  `explore`, with its model set explicitly to the pre-registered model.
- `explore` agents have read-only file tools (view, grep, glob) and no shell. Each one
  receives the exact prompt with its own random order of paths, and nothing else.
- The harness tells every subagent its working directory, which is this repository. The
  prompt forbids opening anything but the listed images. Even so:
  - the filename-to-identity mapping is kept outside the repository, in the build
    session's private folder;
  - no round's records enter `docs/gates/` until every judge in that round has
    answered.
- Each judge's final answer is recorded verbatim, together with the model it ran on.

## 5. Mechanics

- `tools/gate-encode.mjs` builds a round:
  - the 17 JPEGs in a new `/tmp` folder that holds nothing else, each with a name of
    8 random hex characters from `crypto.randomBytes`;
  - the mapping and the per-judge prompts, saved in the session folder.
- `tools/gate-score.mjs` parses each answer in the pre-registered format, applies the
  pre-registered substitution, validity and pass rules, and writes the score table.
- An answer that can't be scored under the pre-registration's own test leads to the next
  substitute. That means a Q2 line is missing for some image, or the answer names a file
  that isn't in the set.
