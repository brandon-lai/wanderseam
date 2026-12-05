# Phase 0 gate: the look test

**PRD roadmap, Phase 0:** "One static Lone Tree Meadow scene with an orbit camera."
**Gate:** "Screenshot sits beside the references without standing out."
**Live:** https://wanderseam.vercel.app ([production check](#production-check)) ·
**Repo:** https://github.com/brandon-lai/wanderseam

## Verdict: PASS, at round 1

- **Round 1 passed under the pre-registration as written.** Five judges on five models,
  so a majority is 3.
  - Every control was singled out by 4 of 5 judges, so the test could tell the control
    apart and the round is valid.
  - No engine capture reached a majority: each was singled out by 1 of 5.
  - Records: [round-1/](phase-0/round-1/README.md), with the score table, every judge's
    verbatim answer, the prompts, and the judged engine and control JPEGs. The references
    appear there by name only.
- **No look revision was needed,** so rounds 2 to 4 never ran.
- **The WebGL2 parity run gave the same result** (it is reported, and it is not the gate):
  controls 4 of 5 each, engine captures 1 of 5 each. Records:
  [webgl2-parity/](phase-0/webgl2-parity/README.md).
- **The design was fixed before any judge saw an image:**
  - [the pre-registration](phase-0-preregistration.md), commit ba3dd0c, written before
    the engine existed;
  - [the addendum](phase-0-preregistration-addendum.md), commit a78bac6, committed before
    round 1. It changes no rule; it records the 1.3 MP canvas cap, the headless WebGPU
    capture and the control's details.
  - Neither file has changed since.

### Read honestly

The rule passed, but not every judge mistook the engine for a painting.

- **Three judges** (J1 claude-opus-5.5, J3 gpt-6.2-sol, J5 grok-4.7) placed all four
  engine captures with the references and singled out all four controls, in both runs.
- **J4 (gemini-4-carbon)** singled out all four engine captures in both runs: as
  "Shader-filtered 3D render" in round 1, and as "Filter-stylized 3D render", "Post-processed
  3D scene" and "Stylized 3D game render with a blurry paint filter" in the parity run. It
  named its cues:
  - a grey blob of a boulder;
  - a polygonal trunk;
  - smeared flowers and blurred grass;
  - a uniform screen-space canvas grid;
  - a stiff mannequin figure;
  - a smeared foreground shadow;
  - in round 1, a hole in one cloud. That hole was real, and it is fixed (8b275ab).
- **J2 (claude-sonnet-5.5)** grouped all eight renders apart from the references in round
  1, so it singled out the references instead. In the parity run it answered "none" and
  "yes" for all seventeen images, controls included.

**The side-by-side sheet** is `local/gate/side-by-side.jpg` in the working copy (2380×1202).
It holds the nine references, the four judged engine frames and the four controls. It
contains the references, so it is gitignored and never deployed. On that sheet:
- the engine frames sit in the family: a painted sky, sculpted cumulus, meadow light,
  coloured shade;
- they are sparser than the references in foliage and grass detail;
- the boulder reads grey.

### What shipped against what was judged

Round 1 judged engine commit a78bac6. Engine changes since then:

| Commit | Change | Effect on the four gate views |
| --- | --- | --- |
| 8b275ab | Cloud sprites fill sky gaps enclosed by the cloud (the hole J4 found) | Pixels change only inside cloud sprites |
| fe3aa8c | WebGL2 timing method (bench code only) | None |
| 1228012 | WebGL2 speed: chunked flower prefixes, the sky inside the world pass | WebGL2 frames byte-identical |
| 6669d87 | Portrait framing keeps the tree in frame | None at aspect ≥ 1 |
| 0eda23c | Triplanar ground strokes | At most 1/255 |

**Measured judged frames against the final engine's frames,** at the same capture
settings:
- mean absolute difference 0.005 to 0.018 per channel on the 0 to 255 scale;
- 0.006% to 0.021% of pixels differ by more than 16, all inside cloud sprites.

## The painterly pipeline as built (PRD p.13)

| Step | Where | What it does |
| --- | --- | --- |
| 1. Lighting | `src/engine/paint.ts` | Soft diffuse in three stepped bands with smoothed edges. The recipe's shadow colour (`#69a6bb`, OKLCH 0.691 0.070 221.9) is multiplied into albedo in shade, never grey. Analytic cast shadows, drifting cloud shadows, back-light through thin foliage, aerial haze. |
| 2. Ground | `src/engine/terrain.ts` | Triplanar brush-stroke textures, two scales per projection. Each projection lays its strokes along the fall line as seen in its plane; on flats they run across the view. |
| 3. Tree, grass, flowers | `tree.ts`, `grass.ts`, `flowers.ts` | All instanced cards with procedural brush-dab textures. Canopy card normals are bent outward from each clump. 320,000 flowers are culled on the GPU each frame (a compute pass and an indirect draw on WebGPU). |
| 4. Sky | `src/engine/sky.ts` | Painted gradient dome with horizontal sweeps and a sun glow. 17 cumulus cards carry sculpted normals baked from about 100 spheres each, lit by the sun in two soft steps. |
| 5. Post | `src/engine/post.ts` | At half the scene resolution: a structure tensor from Sobel derivatives, then an anisotropic Kuwahara filter with polynomial sector weights, its radius scaled by brush strength. Each brush cell takes one stroke direction from the edges. Then, at scene resolution: strokes stamped along those directions, paint relief, the recipe's grade, a vignette tinted toward the shadow colour, a lifted floor, and canvas weave (paper grain toward gouache). |
| 6. Water | none | Not in this recipe. |

**Brush strength** runs from 0 (gouache) to 1 (impasto). Lone Tree Meadow uses 1:
- the Kuwahara radius is 2.5 to 7 px at a 900 px frame height;
- the sharpness q runs from 8 to 10;
- stroke texture and relief scale with it;
- the weave crossfades to paper grain toward 0.

Both ends are in the captures below and look right: brush 0 gives flat clean shapes,
crisp flowers and smooth clouds.

**Life:** grass sways and clouds drift. Under reduced motion both freeze (see "Checks").

## Captures

### How the engine is captured

- **Headless Chrome 158.0.8127.108 gives WebGPU on the real GPU** here (Apple M3 Pro,
  14-core GPU, ANGLE on Metal). So no headed Chrome was needed. The flags are
  `--headless=new --use-angle=metal --enable-gpu --ignore-gpu-blocklist
  --enable-unsafe-webgpu --enable-webgpu-developer-features` (`tools/cdp.mjs`).
- **The capture tool checks the backend.** `tools/shoot.mjs` refuses to save unless
  `window.__ws.backend` equals `EXPECT` (WebGPU, WebGL2 or still).
- **Headless screenshots are the engine's exact pixels.** At DPR 1 a headless screenshot
  equals the engine's own render-target readback (`__ws.grab()`) byte for byte. That holds
  for painterly and control frames on both backends (`tools/grab-check.mjs`: maximum
  difference 0 in all four cases).
- **Headed Chrome is never used.** Its screenshots are colour-managed to the display, about
  a 5% shift in some channels.
- **The 1.3 MP canvas cap** (`SCENE_PIXEL_CAP` in `src/main.ts`):
  - It exists for the post budget: the painterly passes run at no more than 1.3 MP, and the
    browser scales the finished frame up on high-DPR screens.
  - Before it existed, `Page.captureScreenshot` and `toDataURL` at DPR 2 hung on both
    backends, headed or headless. Its root cause is unknown.
  - With the cap, 1170×658 at DPR 2 captures reliably: a 2340×1316 screenshot of a
    1520×855 canvas.
- **Very large screenshots still stall CDP.** 1440×900 at DPR 2 is one, so 1440-wide
  captures are taken at DPR 1.
  - The alternative is `GRAB=1`, which reads back the render target.
  - The readback crosses CDP in 1 MB chunks, because one 6.3 MB reply stalls the session.
- **`GL=1` (SwiftShader) is never used** for anything here; all timings use the real GPU.

### Record captures

All are in [phase-0/captures/](phase-0/captures/), as JPEG (mozjpeg, quality 82, 4:4:4),
headless on the real GPU. They were captured with the engine at e559006. The only later
engine change, 0eda23c, moves the gate views by at most 1/255.

| File | What | URL and viewport | Backend |
| --- | --- | --- | --- |
| `arrival-1440.jpg` | The default arrival view | `/?capture=1`, 1440×900, DPR 1, buffer 1440×900 | WebGPU |
| `arrival-768.jpg` | Tablet portrait | `/?capture=1`, 768×1024, DPR 2, buffer 987×1316 | WebGPU |
| `arrival-390.jpg` | Phone portrait, 390 wide | `/?capture=1`, 390×844, DPR 3, buffer 775×1677 | WebGPU |
| `brush-1-view0.jpg`, `brush-1-view2.jpg` | Brush strength 1, impasto (the recipe's) | `/?capture=1&view=0` and `view=2`, 1170×658, DPR 2 | WebGPU |
| `brush-0-view0.jpg`, `brush-0-view2.jpg` | Brush strength 0, gouache | the same with `&brush=0` | WebGPU |
| `brush-detail-1-vs-0.jpg` | A full-resolution crop of view 0, brush 1 on the left and 0 on the right | crop at (560, 380), 960×640 each | WebGPU |
| `reduced-motion-1440.jpg` | `prefers-reduced-motion: reduce`, frozen | `/` live (no capture switch), 1440×900, DPR 1 | WebGPU |
| `still-fallback-1440.jpg`, `still-fallback-390.jpg` | With neither WebGPU nor WebGL2 | `/`, Chrome with GPU, WebGL and WebGPU off | still |
| `404-1440.jpg`, `404-390.jpg` | The real not-found page | `/404.html` | page |

The four judged engine frames and the four controls are in
[phase-0/round-1/](phase-0/round-1/), exactly as judged.

## No pure black, and coloured shadows: pixel statistics

Measured with `tools/pixel-stats.mjs` on lossless PNG captures. It exits 1 when any file
breaks the floor.

- **Floor:** DESIGN.md rule 1 says no pixel's channel sum falls under 24 of 765.
- **Darkest 0.1%:** the mean colour of the darkest 0.1% of pixels, in OKLCH. Grey would
  have chroma near 0.

| Frame (engine 0eda23c unless noted) | Size | Darkest channel sum | Pixels under 24 | Pure black | Darkest 0.1%, OKLCH L / C / h |
| --- | --- | --- | --- | --- | --- |
| View 0, WebGPU | 2340×1316 | 105 | 0 | 0 | 0.328 / 0.059 / 172.5 |
| View 1, WebGPU | 2340×1316 | 105 | 0 | 0 | 0.329 / 0.062 / 166.1 |
| View 2, WebGPU | 2340×1316 | 107 | 0 | 0 | 0.323 / 0.057 / 169.4 |
| View 3, WebGPU | 2340×1316 | 130 | 0 | 0 | 0.358 / 0.062 / 178.4 |
| View 0, WebGL2 | 2340×1316 | 109 | 0 | 0 | 0.328 / 0.059 / 172.6 |
| View 3, WebGL2 | 2340×1316 | 129 | 0 | 0 | 0.358 / 0.062 / 178.4 |
| Arrival 1440, DPR 1 (e559006) | 1440×900 | 106 | 0 | 0 | 0.326 / 0.058 / 172.0 |
| Arrival 768 portrait (e559006) | 1536×2048 | 106 | 0 | 0 | 0.324 / 0.057 / 172.8 |
| Arrival 390 portrait (e559006) | 1170×2532 | 111 | 0 | 0 | 0.328 / 0.058 / 172.5 |
| Brush 0, view 0 (e559006) | 2340×1316 | 91 | 0 | 0 | 0.326 / 0.058 / 173.0 |
| Brush 0, view 2 (e559006) | 2340×1316 | 113 | 0 | 0 | 0.327 / 0.059 / 170.7 |
| Reduced motion, 1440 (e559006) | 1440×900 | 106 | 0 | 0 | 0.326 / 0.058 / 172.0 |
| Control view 0 (a78bac6) | 2340×1316 | 11 | 88 | 0 | 0.193 / 0.055 / 148.3 |
| Control view 1 (a78bac6) | 2340×1316 | 18 | 2 | 0 | 0.193 / 0.054 / 149.8 |
| Control view 2 (a78bac6) | 2340×1316 | 31 | 0 | 0 | 0.196 / 0.056 / 148.5 |
| Control view 3 (a78bac6) | 2340×1316 | 13 | 3 | 0 | 0.201 / 0.058 / 148.3 |

- **Every painterly frame holds the floor.** Its darkest pixel has a channel sum of 91 or
  more, against a floor of 24, and none is pure black.
- **The painterly shadows are a deep blue-green,** hue 166 to 178 at chroma about 0.06,
  never grey.
- **The plain three.js control breaks the floor** in three of four views. So the floor is
  the painterly pipeline's doing, not the scene's.

**The one warm accent (art rule 3)** is measured as the highest OKLCH chroma among pixels
with hue 20 to 70:
- In the arrival view it is the vermilion rucksack at the trunk's foot, at C 0.116 and hue
  40. Every warm pixel at C 0.10 or more lies in one 21×61 px box around it.
- The sunlit trunk peaks at C 0.098, so the accent leads, but narrowly.
- In view 1 the rucksack is hidden (warm peak 0.074). In views 2 and 3 it doesn't stand
  out (0.098 and 0.088).
- This is listed under "Before Phase 1".

## Performance

The PRD's budgets are for an M1 MacBook Air at 60 fps:
- terrain, foliage and flowers: 6 ms;
- water and sky: 2 ms;
- post: 3 ms.

**Assumed ratio: 2.7.** This M3 Pro (14-core GPU) is taken as 2.7 times an M1 Air.
- Source: the Geekbench Metal GPU chart (browser.geekbench.com/metal-benchmarks, fetched
  4 Dec 2026): Apple M3 Pro 72,461 and Apple M1 27,067, a ratio of 2.68.
- The chart averages GPU variants, and the two averages pull opposite ways:
  - its M3 Pro mixes the 14-core and 18-core parts, which overstates this Mac;
  - its M1 mixes the 7-core and 8-core parts, which overstates the base Air.
  - Scaling by core count, this Mac against a 7-core Air comes to about 2.5. So 2.7 is
    slightly pessimistic about the M1 times below.
- The ratio doesn't capture the Air's lack of a fan. It throttles under sustained load,
  which only a real Air can measure.
- **Targets on this Mac:** scene 6 / 2.7 = 2.22 ms; sky 2 / 2.7 = 0.74 ms;
  post 3 / 2.7 = 1.11 ms.

**Method** (`tools/bench.mjs`, `src/engine/perf.ts`):
- Viewport 1440×900 at DPR 1 and DPR 2. At DPR 2 the 1.3 MP cap makes the drawing buffer
  1442×901, so both DPRs paint almost the same number of pixels.
- `?capture=1&perf=1`: frozen frame, view 0, the full scene.
- 3 runs, each a fresh page; each run's median over 30 frames; the table gives the median
  of the 3 runs. The 1-minute load average is read before each run, because five other
  builds share this Mac.
- **WebGPU** uses per-pass GPU timestamp queries, with the GPU drained between passes. A
  throughput cross-check (each pass run 30 times between two GPU waits) is in the JSON,
  and agrees within about 0.05 ms per pass.
- **WebGL2** uses that throughput method only (fe3aa8c). On ANGLE-Metal in Chrome:
  - the timer queries' results are cumulative from the start of the command buffer, so
    every pass read 2.6 to 3.3 ms, rising through the frame;
  - `gl.finish()` returns without waiting for the GPU;
  - without a flush after each repeat, ANGLE merges the repeats of a full-screen pass, and
    only the last one gets shaded.
- **On WebGL2 the sky draws inside the world pass** (1228012), so "sky" is the difference
  the sky makes to that pass.
- **Each WebGL2 pass timed alone** also pays its own store and flush, so its per-pass times
  add up to more than its whole frame.

**Final measurements, engine 0eda23c,** taken on 5 Dec 2026 at about 02:44 EST, one bench
at a time. Raw JSON is in the working copy's `local/perf/final/`.

| Pass (ms) | WebGPU DPR 1 | WebGPU DPR 2 | WebGL2 DPR 1 | WebGL2 DPR 2 |
| --- | --- | --- | --- | --- |
| Drawing buffer | 1440×900 | 1442×901 | 1440×900 | 1442×901 |
| Load average (1 min), per run | 3.29 / 3.29 / 3.29 | 3.27 / 3.27 / 3.49 | 3.49 / 3.77 / 3.77 | 3.63 / 3.63 / 3.82 |
| World (terrain, grass, flowers, tree, woods, props) | 1.186 | 1.191 | 1.703 (sky included) | 1.707 (sky included) |
| Flower cull (compute) | 0.126 | 0.125 | none (vertex stage) | none (vertex stage) |
| **Scene = world + cull** | **1.312** | **1.318** | **1.703** | **1.707** |
| **Sky** | **0.328** | **0.334** | **0.037** | **0.037** |
| Post: prep | 0.073 | 0.073 | 0.130 | 0.140 |
| Post: tensor | 0.028 | 0.028 | 0.060 | 0.057 |
| Post: blur H + V | 0.058 | 0.059 | 0.124 | 0.124 |
| Post: Kuwahara | 0.198 | 0.200 | 0.270 | 0.457 |
| Post: cells | 0.018 | 0.021 | 0.057 | 0.057 |
| Post: brush (strokes, relief, grade, vignette, grain) | 0.285 | 0.263 | 0.293 | 0.273 |
| **Post** | **0.670** | **0.653** | **0.937** | **1.100** |
| Sum of the lines above (scene + sky + post; on WebGL2 scene + post) | 2.310 | 2.305 | 2.640 | 2.807 |
| Whole frame, 30 back to back between two GPU waits, per frame | 1.973 | 1.983 | 2.430 | 2.433 |
| One frame alone, wall time (CPU encode, submit, wait for the GPU) | 2.70 | 2.65 | 4.30 | 4.15 |

**Scaled to an M1 Air (× 2.7) against the budget:**

| Budget line | Budget | WebGPU DPR 1 | WebGPU DPR 2 | WebGL2 DPR 1 | WebGL2 DPR 2 |
| --- | --- | --- | --- | --- | --- |
| Terrain, foliage and flowers | 6 ms | 3.54 | 3.56 | 4.60 (with sky) | 4.61 (with sky) |
| Water and sky | 2 ms | 0.89 | 0.90 | 0.10 | 0.10 |
| Post | 3 ms | 1.81 | 1.76 | 2.53 | **2.97** |
| Whole frame, back to back | 16.7 ms at 60 fps | 5.3 | 5.4 | 6.6 | 6.6 |

**All lines fit on both backends.**
- WebGPU has room everywhere.
- WebGL2's post is the tight one. Its Kuwahara pass is bimodal from run to run: 0.26 to
  0.27 ms in some runs, and 0.41 to 0.55 ms in others. The DPR 2 median landed on the
  high side, at 2.97 of 3 ms scaled.
- The same pass on WebGPU is a steady 0.20 ms.
- The 320,000 flowers cost 0.126 ms to cull on WebGPU, inside the scene line. On WebGL2
  their keep rule runs in the vertex stage over chunked prefixes, inside the world pass.

**Earlier measurements,** kept for honesty (raw JSON in the working copy's `local/perf/`):
- At 1228012, before the triplanar ground, WebGPU read world 1.147 / 1.152 ms (DPR 1 /
  DPR 2) at a load of 2.6 to 2.7.
  - The final 1.186 / 1.191 includes the triplanar ground: four more texture reads per
    ground pixel.
- An interleaved WebGL2 set at 1228012 (three runs per DPR, loads 4.1 to 4.6) read world
  1.63 / 1.64 and post 1.03 / 1.05.
- Before that, one WebGL2 DPR 2 set read world 2.65 ms (whole frame 3.80) at a load of 2.9
  to 3.0. The DPR 1 set taken just before it read world 1.65. The interleaved reruns and
  this final set both put DPR 2 at about 1.64 to 1.71.
  - I treat that set as an outlier, most likely GPU contention from another process; the
    CPU load average can't show that.
  - It is superseded, not hidden.

## Checks (build skill §5, the parts that apply to Phase 0)

| Check | Result |
| --- | --- |
| Widths 1440, 768 and 390 | All three keep the tree as the midground subject, the figure, the rucksack, the far hills and a foreground of grass and flowers. The boulder drops out of the two portrait frames. Portrait aspects widen the vertical field of view and swing the arrival pose (6669d87), because a straight crop lost the tree at 390. See `arrival-*.jpg`. |
| Still with WebGL off | With GPU, WebGL and WebGPU disabled, the page shows the engine-rendered still and one line of copy on its caption sheet (`still-fallback-*.jpg`). Portrait screens get a tall still, `still-tall.jpg`, so the tree isn't cropped away. |
| Reduced motion, frozen | `REDUCED=1`: 0 changed pixels across about 90 frames, on both backends. `reduced-motion-1440.jpg` is a clean frame. |
| Motion when allowed | 49% of pixels change in 1.5 s (90 to 91 frames) on both backends: grass sways and clouds drift. |
| Pauses when hidden | 0 frames in 1 s while the tab is hidden, then 60 per second after, on both backends. |
| Pauses off-screen | 0 frames in 1 s while the canvas is off-screen (IntersectionObserver), then 60 to 61 per second after, on both backends. |
| Contrast on text | `contrast.mjs` on `/?still=1` and `/404.html` at 1440 and 390: **0 failing pairs**. The lowest measured pair is 5.85:1: the 404's "Back to the meadow" link, `#111f66` on `#fd7d5b`. |
| Contrast, unmeasured surfaces | Computed by hand with culori. The still caption on its 92% sheet is at worst 9.16:1, even over pure white. On the 404, the underdrawing passes under text only on landscape phones (844×390 and 667×375, of 14 sizes checked), and only its faint strokes at 30% alpha; the muted text over them is 4.65:1. |
| The 404 page | A real 404 at any missing path: bare canvas weave with a pencil-blue underdrawing of hills (the world's edge), a title, one line, and one link home (`404-*.jpg`). |
| Brush strength 0 and 1 | Both look right; see `brush-*.jpg`. |
| Ship surfaces | `og.jpg` (1200×630) composed from an engine capture of view 0; `favicon.svg`, `favicon-32.png` and `apple-touch-icon.png` are drawn in code from the palette. No reference image enters any of them. |

The rest of §5 waits for Phase 4, when there is UI: sloplint, the motion scan, the keyboard
pass and the fresh-eyes UI review.

How the pause checks work (`tools/life-check.mjs`):
- **Hidden tab:** headless keeps tabs visible, so the check overrides
  `document.visibilityState` and fires `visibilitychange`.
- **Off-screen:** this one is real. The canvas is moved out of view with a transform, and
  the IntersectionObserver fires.

## Production check

- **Live:** https://wanderseam.vercel.app, the default alias. It was still free when I checked
  again at 02:58 EST on 5 Dec (404 DEPLOYMENT_NOT_FOUND), so no other alias was needed.
- **Repo:** https://github.com/brandon-lai/wanderseam, public.
- **Hosting:** the Vercel project `wanderseam` in team brandon-lais-projects, git-connected to
  `main`. Every deploy comes from `git push`; `vercel deploy` was never run.
- **The build,** from Vercel's log for 8b16a62:
  - `.vercelignore` removed 71 files before the build, including `/docs` and `/tools`;
  - `npm ci`, which found 0 vulnerabilities;
  - `tsc --noEmit && vite build`, on Node 22.x.
  - The first deploy, f0b8049, built on the project's default Node, 26.x. 8b16a62 pins
    `engines` to `22.x`, the major everything was verified on.
- **SHA check for 8b16a62:**
  - GitHub's commit status says "Vercel: success" ("Deployment has completed").
  - The production deployment behind wanderseam.vercel.app is
    dpl_7B6FHESQESzCgWv2MAvXf218Y91D (source git, target production). Vercel's API gives its
    commit as 8b16a62, which equals HEAD.
  - Every later push repeats this check. The check for the commit that adds this section is
    in the Phase 0 report.
- **Smoke test:** `tools/smoke.sh` checks everything in the table below, 33 expectations,
  and exits 1 on any failure. On 8b16a62 it passed 33 of 33.

| Request | Result |
| --- | --- |
| `/` | 200, text/html |
| `/no-such-page`, `/deep/missing/path.html` | 404, with the painted not-found page. Its stylesheet and font load at nested paths too (rendered at 390 wide). |
| `/og.jpg` | 200, image/jpeg, 1200×630, composed from an engine capture. It and the icons are byte-identical to `public/`. |
| `/favicon.svg`, `/favicon-32.png` (32×32), `/apple-touch-icon.png` (180×180) | 200, each with the right content type |
| `/still.jpg`, `/still-tall.jpg` | 200, image/jpeg |
| `/local/`, `/local/prd/elsewhere-prd.pdf`, `/docs/gates/phase-0.md`, `/src/main.ts`, `/tools/bench.mjs`, `/README.md`, `/package.json`, `/vercel.json`, `/.vercelignore` | 404: only the build output is served |
| Head tags | title, description, `og:title`, `og:description`, `og:url`, `og:image` (1200×630) with `og:image:alt`, `twitter:card` (`summary_large_image`) with `twitter:image:alt`, and `theme-color` |
| Caching | `/assets/*`, whose names carry a content hash: `public, max-age=31536000, immutable`. HTML: `max-age=0, must-revalidate`. |

**The live render,** taken on f0b8049's deploy in headless Chrome 158, on this Mac's GPU at
1440×900 and DPR 1. 8b16a62 serves the same content-hashed files (`main-Gm_XasVm.js`,
`main-BVtaGeLn.css`), so it holds for both.
- `/?capture=1&view=0` ran on WebGPU: 320,000 flowers, 98,304 grass tufts, 3,306 leaf cards
  and 17 clouds, with no console warnings.
- `&gl=2` ran on WebGL2. Against the WebGPU frame, the mean absolute difference was 0.23 of
  255; 0.04% of pixels were off by more than 16, and the largest difference was 39.
- `/` with no switches ran live on WebGPU, not frozen.
- With the GPU, WebGL and WebGPU all off, `/` at 390×844 showed the still and its one line
  of copy.
- These frames are local only, in `local/prod/`.

## Before Phase 1

What I'd change in the engine before the walkable world, most important first:

1. **The boulder reads as a grey blob.** Both J4 runs named it, and so does the sheet. Give
   it painted planes: faceted light and shade, warmer lit faces, cooler shade, and moss
   that follows the facets.
2. **Flowers smear and grass blurs** under the impasto Kuwahara (radius 7 px). Protect
   small bright dabs from the filter, for example with a detail mask that shrinks the
   kernel, or by compositing flower dabs after it. Also sharpen the grass tips.
3. **The canvas grain is a uniform screen-space grid.** Let thick paint fill the weave
   (fade it where relief is high), vary its amplitude, and break its regularity.
4. **The trunk is polygonal.** Add radial segments, round the silhouette, and lay bark
   strokes along the limbs.
5. **The accent is weak.** The rucksack sits in shade at C 0.116, against the trunk's
   0.098. It is hidden in view 1 and doesn't stand out in view 2. Phase 1's recipe system
   should place the accent in light, near the point of interest, at least 0.04 chroma
   above any other warm pixel, and verify that with `pixel-stats.mjs`.
6. **Detail density is below the references.** Vary grass clumps and flower colours
   within the palette, and add more painted breakup in the canopy.
7. **The figure is a stiff mannequin.** Phase 1 builds the character anyway. Give it a
   painted silhouette and a relaxed pose.
8. **The foreground shadow smears.** Shape the cast shadow's edge before the filter.
9. **Real shadow maps are needed.** The analytic occluders only work because everything
   here stands still, and the Phase 1 character moves.
10. **Cloud-shadow phasing** still uses the landscape view pose (`src/main.ts`, near the
    cloud-shadow setup). It must follow the free camera.
11. **WebGL2 post is at the budget line** at DPR 2 (2.97 of 3 ms scaled), and its Kuwahara
    pass is bimodal. Find the cause, and consider fewer sectors or samples on WebGL2.
12. **Brush 0 aliases** by about 1 px at DPR 1. Add slight softening at low brush.
13. **Under reduced motion, frames keep rendering** identical pixels. Render on demand
    when frozen, to save power.
14. **The triplanar side projections are untested up close.** Steep ground near the camera
    first appears in Phase 1. Check it there.
15. **Portrait and mobile orbit framing** is only first-pass: the tree and the figure stay
    in frame, but the boulder drops out. It belongs to Phase 5.
