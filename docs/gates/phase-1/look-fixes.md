# Phase 1 look fixes (the Phase 0 "Before Phase 1" list)

Each fix is its own commit on `phase-1`. Evidence is the before and after
captures at 1440×900 on WebGPU (`local/p1/before/` and `local/p1/fixN/`,
gitignored) and, where a number can say it, a measurement.

| # | Fix | Commit | Evidence |
| --- | --- | --- | --- |
| 1 | Boulder painted in planes (icosphere cut by 20 planes, a value per plane) | d9f743b | Before: a smooth grey dome. After: flat faces, the sides sit down into the shadow. |
| 2 | Flowers and grass tips kept out of the Kuwahara smear (MRT detail mask, radius shrinks up to 55%, sharp blend-back) | 3354d19 | Near flowers read as five-petal dabs, not blobs. Brush pass 0.57 → 0.38 ms after the grain moved to a noise texture; post 0.77 ms on WebGPU. |
| 3 | Canvas grain broken up (warped threads, two weaves trading places, tooth in patches, filled by thick paint) | 6800a15 | Sky crops show a weave that varies by region, not a printed grid. |
| 4 | Round trunk with bark (20 sides, bent and lobed, fissures between plates sized to survive the brush) | d9f743b | The trunk reads round in shade; buried branches keep chroma 0.058. |
| 5 | Stronger accent (rucksack upright in full sun) | d9f743b | `pixel-stats`: warm peak chroma 0.219 (was 0.112), 0.117 above every other warm pixel. Re-checked after fixes 6 and 8: 0.218 vs 0.099. |
| 6 | Detail density (grass clump tones and dry clumps, flower colour drifts and value jitter, per-clump crown greens, thinned outer cards) | e9ce2a6 | Views 0–2 re-rendered; flower shares unchanged (thresholds at the drift noise's 55% and 75% quantiles). |
| 7 | The figure, now the Phase 1 walker (`src/engine/character.ts`): one skinned low-poly mesh, 18 bones, in code. Loose white shirt with rolled sleeves and an open collar, dark trousers, shoes, a faceless tan head with dark hair, and a straw hat with a drooping brim and a dark band, tipped back. Procedural idle (contrapposto, breathing, looking around), walk to run, hop, and sitting on grass or on a seat, blended by weight; the lower foot is planted by moving the hips. It casts into the sun shadow map through a skinned depth twin, and takes the tree's baked dapple by projecting each point along the sun to the ground. | 5f0c19d | Captures in `local/p1/fix7/`: from behind it reads as hat, dark hair, light shirt, dark legs at 70 px tall in view 0. Side views of walk and run at four gait phases, the hop, and both sits show no skinning tears at knees, elbows or hem. A loosened hem stops the trouser tops showing through (they did, in a zigzag, in the first capture). Painterly off, the seated shirt spans 0 to 0.67 m above the ground (skinned positions read back on the CPU). The accent is unchanged (0.217 against 0.099), and the WebGPU bench is flat (total 2.775 ms against 2.768 ms). |
| 8 | Shaped cast-shadow edge (narrow, noise-wandering threshold on ground receivers; narrower cloud edge; cool tips in shade) | 60748bc | View 1's tree shadow ends in one broken edge instead of a smeared band. |
| 9 | Real shadow maps (a 2048² sun depth map over ±34 m that follows the subject, snapped to its texel so edges don't crawl; a 5-tap compare on solids; the ground reads a pre-filtered 1024² mask so grass and flowers can sample it in the vertex stage; the still tree keeps its baked dapple) | see git log | The figure now casts its real silhouette (legs, hat brim, the rucksack) instead of two capsules; no acne on the figure or the boulder; identical on WebGPU and WebGL2. The shadow step costs 0.27 ms on WebGPU (serial timestamps) and 0.24 ms on WebGL2 (fence-amortized). View 0 is within 0.011 of fix 13's capture (mean abs), and the accent still leads: 0.217 vs 0.099. |
| 10 | Cloud-shadow phasing follows the camera the player opens on (a uniform offset, composed for the actual pose at the real aspect, or the requested capture view; the walkable world passes its arrival pose) | 8bb691b | View 0 at 1440×900 is pixel-identical (it was already the phased view); views 1–3 and the 390×844 portrait now each open with their own foreground in cloud shade and the tree and figure in sun. |
| 11 | WebGL2's bimodal Kuwahara | this file | See below: not reproduced; GRID stays 3. |
| 12 | Brush 0 at DPR 1 (radius floor 1.6 filter texels, softening from the relief's own taps) | cc6a95f | 3× crops: the two-pixel stairs on leaf edges are gone. |
| 13 | Render on demand when frozen (a frame only when the camera, size, brush or a bench/grab changes something; `?perf=1` keeps drawing) | 1554d88 | Frames drawn in 2 s idle: capture 0, reduced motion 0, live 120. One frame after `setBrush`; a reduced-motion orbit drag draws through its damping, then stops. View 0 capture is pixel-identical to fix 12's. |
| 14 | The triplanar ground seen up close | checked in step E, no change needed | Checked on the generated terrain with the walking camera (`local/p1/fix14/`, seed 2): 3–5 m behind the figure at 1.4–1.8 m height on the path, in flowers, in rocks and on the boulder's grazed apron, plus the steepest spot inside the core looking uphill from 3 m and the apron looked down on from 2.6 m. Between the tufts the ground is a painted tone with the canvas weave and no stretching, seams or tiling. The generated core never gets steep enough for the side projections to show: the steepest ground on seeds 1, 2 and 3 is 13.7°, 14.5° and 16.4° (a 5 m grid over the core), so the top projection carries almost all the weight. Steeper ground arrives with other recipes in Phase 4; recheck there. |

## Item 11: the bimodal Kuwahara on WebGL2

Phase 0 measured WebGL2's Kuwahara pass at DPR 2 in two clusters, 0.26–0.27 ms
in some runs and 0.41–0.55 ms in others (median 0.457 ms), with other workers
rendering on this Mac at the time. I reran it before touching the shader.

`tools/bench.mjs`, WebGL2, 1440×900 (the 1.3 MP pixel cap makes DPR 2 a
1442×901 drawing buffer, so DPR 1 and DPR 2 do the same work), fence-amortized:

| Build | DPR | Runs | Load (1 min) | Kuwahara ms | Post ms |
| --- | --- | --- | --- | --- | --- |
| Phase 0 (5860b34), rerun today | 2 | 5 | 3.61–4.39 | 0.25, 0.257, 0.26, 0.287, 0.38 | 0.90–1.01 |
| Phase 1 after fixes 1–12 (cc6a95f) | 2 | 3 | 2.72–2.90 | 0.20, 0.207, 0.213 | 0.94–1.02 |
| Phase 1 after fixes 1–12 (cc6a95f) | 1 | 5 | 3.47–3.63 | 0.21, 0.21, 0.21, 0.21, 0.217 | 0.93–1.08 |

- The second cluster did not come back on either build. The Phase 0 build's one
  slow run (0.38 ms) came with the load rising to 3.72, which points at GPU
  contention from the other workers rather than at the shader.
- The fixed build is faster and steady: eight runs within 0.017 ms. Fix 2 shrinks
  the radius where the detail mask is set, so those pixels read a tighter
  footprint and the texture cache holds it.
- Post on WebGL2 is about 0.97 ms, which is 2.62 ms on an M1 Air at the GPU ratio
  of 2.7 (Phase 0: 1.10 ms, 2.97 ms scaled), inside the 3 ms budget.
- **Decision:** keep GRID = 3. Dropping to 2 would coarsen every sector for
  headroom the pass no longer needs. The walking measurements in step I time
  this pass again through every 10-minute walk, so a return of the slow cluster
  would show there.
