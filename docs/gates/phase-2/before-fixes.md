# Phase 2 before-fixes (the Phase 1 "Before Phase 2" list)

Each fix is its own commit on `phase-2`. The evidence is before and after captures
from `tools/p2-looks.mjs`, kept in `local/p2/before/` and `local/p2/fixN/` (gitignored).
Where a number can say it, there is a measurement as well.

| # | Fix | Commit | Evidence |
| --- | --- | --- | --- |
| 1 | Cloud bases: the flat cut becomes a wandering underside (base ±0.016 of a cell, the ends lifted 0.075, an 11 px fade) | 09c5d60 | `clouds-sweep19`: the straight cut and the dark rim are gone. The base is wavy and the corners are rounded. |
| 2 | gemini-4-carbon's cues. Rock chamfers take their plane's mean value, with a stroke-broken terminator. The limbs' terminator follows the bark. Flower heads are rotated, mirrored and squashed. The grain follows paint thickness. The figure's cloth has creases, a brushed terminator and warm skin in shade. The cloud rim is handled by fix 1. | e38a4bc | `rock-close`: the planes read as strokes, not triangles. `figure-side`: skin in shade is warm tan (it was grey-green), and the shirt shows creases. Under the tree the flowers vary. Checked on WebGL2 as well. |
| 3 | Walls and rocks in shade. Shaded sides lift toward the recipe's shadow colour and the meadow's bounce, with more variation by plane and stroke. Wall bands lift with distance. | d1de00e | Wall band OKLCH L: 0.549 → 0.593 (`sweep18`), 0.549 → 0.589 (`sweep37`). Rock side: 0.441 → 0.495 (`sweep72`). |
| 4 | Up close. A cubic B-spline ground shadow mask. The near flower cap goes from 2% to 4%. Shaded grass roots and ground are lifted. Cloth shade is red-heavy. Near bark shows fissures and plates. | 5b2da42 | `figure-close`: the shadow edge is smooth, with no 6 cm steps. `tree-shade-90`: shade p25 61 → 72. In shade the shirt is lavender-grey, not cyan. `bark-close` shows plates. |
| 5 | The edge's canvas. A world-space weave at two pitches with slub patches, partly spared by the brush. Stray pencil construction lines (in about 1 of 5 seven-metre cells) and faint slanted hatch patches (about 1 in 12). | 4a0ef2a | `edge-outward`, `edge-along` and `edge-diag`: the weave recedes with the ground, with a few stray lines and hatches. |
| 6 | The handover is sliced. The cloud atlas is built before arrival, from the seed alone. Props are sliced at 12 ms. The handover steps and warm frames yield in between. Laps leave out time spent away. | 3cf6c83 | `tools/handover.mjs`, 5 fresh loads of the production build. Longest task on WebGPU: 124 ms → none over 50 ms. On WebGL2: 131 → 91 ms. World to play: about 500 → 390 ms. |
| 7 | Speed. Caster twins are culled against the sun's frustum. Wall tiles split into 32 m cells near the camera, with 80-face pebbles only within 30 m and shadows from the 20-face cells. WebGL2's flowers use an indexed quad and a CPU chunk cull. | 9a6ca20 | See below. |

## Item 7: speed

All numbers come from `tools/world-attrib.mjs` at the Phase 1 walks' slowest poses,
seed 648952733, DPR 2. Each is the mean of the even-numbered runs. Scaled figures use
the GPU ratio of 2.7.

| | Before | After |
| --- | --- | --- |
| WebGPU scene (world + shadow) | 2.511 ms (6.78 scaled) | 2.067 ms (**5.58** scaled) |
| WebGPU props, world pass | 0.31 ms | 0.18 ms |
| WebGPU props, shadow pass | 0.43 ms | 0.02 ms |
| WebGPU shadow pass | 0.67 ms | 0.25 ms |
| WebGPU draws | 98 | 65.5 |
| WebGL2 world | 2.909 ms | 2.538 ms |
| WebGL2 shadow | 0.470 ms | 0.305 ms |
| WebGL2 frame (fence-amortized) | 4.807 ms | 3.990 ms |
| WebGL2 flowers | 0.38 ms | about 0.02 ms |
| WebGL2 draws | 79.5 | 44 |

**What changed:**
- **Caster twins** are frustum-culled against the sun camera. The skinned figure is left
  out, since its bounds don't follow its bones.
- **Wall LOD.** Each 160 m tile keeps one 20-face mesh. Within 30 m of the camera, a tile
  splits into 32 m cells, and each cell shows its 80-face mesh only inside 30 m (it was
  90 m). Each cell casts from its 20-face mesh, which shares the cell's instance matrices.
  Forcing every wall to 20 faces gave a floor of 0.21 ms for props in the world pass; the
  cells reach 0.18 ms.
- **WebGL2 flowers.** WebGL2 draws an indexed 4-vertex quad. WebGPU keeps 6 vertices,
  because its indirect arguments are a vertex count. The CPU keeps 16×16-cell chunks
  (320 in all) by ring distance, by the largest flower's pixel reach and by the frustum,
  with heights bounded from the near grid. The kept chunks' bases go to the vertex
  stage in one uniform array.

**Looks:**
- p2-looks before and after differ only at the capture noise floor. That includes a new
  `walls-close` shot (seed 3775892196), whose 80-face cell boundary is about 30 m out.
- Frozen WebGL2 captures (`?capture=1&gl=2&view=0..3`) with the flower change alone are
  pixel-identical to the build before it (max diff 0).
- With the wall change as well, they differ only on view 0's walls: a mean of 0.06, the
  same to the eye.

**What's left:**
- WebGL2's scene line still scales to about 7.7 ms against 6. What remains is terrain
  and grass fill, which scale with pixels. Its whole frame scales to about 10.8 ms,
  inside 60 fps.
- The simulation's p95 is unchanged. The knife's fabric has its own 1 ms budget, which
  the Phase 2 gate measures.

**The WebGL2 hitch.**
- Phase 1 saw one 33 ms frame gap 17 s into seed 648952733's walk, during the orbit's
  vertical drag. It reproduces on the build before these fixes in about 1 run in 5, and
  only while the hook records and runs camera checks.
- A probe on three's node, pipeline and object caches found two first-sight builds in
  the orbit: the built feature at 11.8 s (about 3.5 ms) and the rucksack at 14.0 s (about
  9 ms). Both fit inside one frame. Nothing JavaScript-side runs at 17 s.
- A CDP trace of a run with the gap (34.2 ms, the only one of 1,142 frames over 25 ms)
  shows how little ran in it: 1.7 ms of work on the page's main thread, 2.2 ms on the GPU
  thread, no GC, and no task over 1.1 ms.
- That tick's begin-frame went to the browser's own compositor, which had just asked for
  frames (`NeedsBeginFrameChanged`), and not to the page. So it's headless Chrome's frame
  scheduling, not the game.
- The trace and notes are in `local/p2/speed/`.
