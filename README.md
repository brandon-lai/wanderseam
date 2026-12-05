# Wanderseam

**A quiet 3D browser game: you walk a small figure through hand-painted landscapes, and a
magic knife lets you slice reality open and step into a different world with no loading
screen.** (From the PRD's summary, which settles arguments.)

Live: https://wanderseam.vercel.app · Design: [DESIGN.md](DESIGN.md) · Gates: [docs/gates](docs/gates)

## Status

The PRD is built one phase at a time, and each phase must pass its gate before the next one
starts.

| Phase | What | Gate | State |
| --- | --- | --- | --- |
| 0 · Look test | One static Lone Tree Meadow scene with an orbit camera | Screenshot sits beside the references without standing out | **passed** at round 1, 5 Dec 2026; live |
| 1 · Walkable world | Character, camera, recipe system, generator, world edges | 10 minutes walking 3 seeds with no ugly or empty spot | not started |
| 2 · The knife | Thread fabric, cut, tear and heal; the rift shows a flat colour | Cutting still feels good after 20 cuts in a row | not started |
| 3 · Portals | Next-world warm-up, portal render, crossing and world swap | 50 crossings with no visible hitch or clipping | not started |
| 4 · Content | Nine recipes, audio, postcards, world codes and links | A play test with five friends who get no instructions | not started |
| 5 · Mobile and polish | Touch controls, phone performance, final tuning passes | 30 fps on recent phones with a rift open | not started |

Phase 0 is what is live: a single painted meadow you can orbit with the mouse or a finger.
There is nothing to play yet.

**The Phase 0 gate passed at round 1.** Five fresh judges, each on a different model, saw
seventeen shuffled images under random names: the nine references, four engine captures,
and four controls (the same views in plain lit three.js). Every control was singled out by 4
of 5 judges, and no engine capture by more than 1, against a pre-registered majority of 3. A
rerun on the WebGL2 backend gave the same result. One judge singled out every engine capture
in both runs and named its cues: a grey boulder, smeared flowers, a uniform canvas grid.
Those head the list of engine changes before Phase 1. The full report, with every answer:
[docs/gates/phase-0.md](docs/gates/phase-0.md).

## Pillars

From the PRD, word for word. Every tradeoff goes back to them.

- "Every frame looks like a painting. If a feature hurts the look, it waits."
- "The cut is the one verb that matters. It should feel physical, satisfying and a little
  magical every single time."
- "No seams. No loading screens, fades to black or menus between worlds. Travel is
  continuous."

Out of scope for the whole build (building any of these is a bug): combat, quests,
inventory, dialogue, multiplayer, accounts and payments; a HUD while you play; loading
screens, spinners or fades to black between worlds.

## Run it

```sh
npm ci
npm run dev        # Vite dev server
npm run build      # typecheck + production build into dist/
npm run palette    # regenerate src/palette.gen.ts and src/tokens.gen.css from tools/palette.mjs
tools/smoke.sh     # smoke-test production after a deploy (B=<url> for another deployment)
```

Node 22 (22.12 or newer, which Vite 8 needs). Every dependency is pinned to an exact version,
and `engines` pins the Node major to `22.x`: the project's default on Vercel was 26.x, and the
build should run on the major it was verified on.

### URL switches

All are harmless in production.

| Switch | Effect |
| --- | --- |
| `?capture=1` | Fixed seed, frozen frame (no wind, no cloud drift), camera pose from `&view=N` (0 to 3). Screenshots repeat exactly. |
| `&view=N` | Camera pose: 0 arrival, 1 from the shade side against the light, 2 low among the flowers, 3 wide from up the slope. Also works without `capture`. |
| `?gl=2` | Forces the WebGL2 backend. |
| `?perf=1` | Overlay with frame time, per-pass GPU timings (timestamp queries where available), backend name and resolution scale. Also on `window.__ws.perf`. On WebGPU each frame is drawn three times, which holds the GPU at its full clock, and the timings are per draw, so they agree with `tools/bench.mjs` ([evidence](docs/gates/phase-1/perf-overlay.md)). |
| `&sustain=N` | With `?perf=1` on WebGPU: draws per frame, 1 to 8 (default 3). `sustain=1` draws once and shows wall time at the live clock, about twice the bench on this Mac. |
| `&brush=B` | Brush strength from 0 (gouache) to 1 (impasto). Lone Tree Meadow is 1. |
| `&painterly=0` | The gate's control: plain lit three.js, no painterly pipeline. |
| `&seed=N` | Seed for the one random generator. |
| `&scale=S` | Overrides the internal resolution scale (0.25 to 1). |
| `&still=1` | Shows the still fallback as if no GPU backend were available. |
| `&flowers=N` | Flower count, for budget tests: 0 to 2,000,000 (default 320,000). |

## Decisions

Each decision, with its reason. Phase 0 decisions about the engine are listed under
[Engine](#engine).

### Name: Wanderseam

This answers the PRD's open question "Name: Elsewhere, Seam, Rift, or something else?".

- "Wander" is the loop's main state: Arrive, Wander, Cut a doorway, Step through.
  "Seam" is the cut through the world's thread fabric.
- Rejected:
  - **Elsewhere.** The PRD's working name. Brandon already has a product by that name (a map
    soundscape app), and ELSEWHERE is also a Steam game by Monostar.
  - **Seam.** seam.vercel.app is taken, and Seam Walker, a Steam game by Eternal Mana, has
    you cut through rock and step into other dimensions "with no loading screen", which is
    the same mechanic.
  - **Rift.** Oculus Rift, and the MMO Rift.
  - **Other Side.** Yuga Labs' Otherside.
- Availability at 19:40 EST on 4 Dec 2026: the GitHub name was free,
  wanderseam.vercel.app returned 404 DEPLOYMENT_NOT_FOUND, and a web search found no game,
  app or studio called Wanderseam.
- Links use the vercel.app address. The PRD's example link uses its own domain, but buying
  a domain is Brandon's call.

### Stack

- **three.js 0.187 WebGPURenderer with TSL nodes**, and its WebGL2 fallback, as the PRD
  specifies. TSL compiles the same node graphs to WGSL and GLSL, so both backends share one
  material system.
- **TypeScript and Vite**, plain DOM and CSS. It isn't React: the page is a canvas, and UI
  arrives in Phase 4 as native `<dialog>` and popover, keeping the token discipline in plain
  CSS.
- **One seeded random generator** (`src/rng.ts`, sfc32 seeded through splitmix32) feeds all
  generation from the start, so a world code will reproduce a world in Phase 4.
- **Static site on Vercel**, deployed only by `git push`. No database, accounts or server,
  and no secrets. `vercel.json` pins the install (`npm ci`, so the lockfile is exact) and the
  build (`npm run build`, which typechecks first), and caches the hashed assets for a year.
  `.vercelignore` uses anchored patterns and keeps `/local` (the PRD and references) out of
  any upload.
- Rapier, the worker-thread generator and audio arrive in their phases.

### Palette and look

Decided in [DESIGN.md](DESIGN.md): seven OKLCH ramps built from the PRD's colour words
(ultramarine, cobalt, sap, emerald, cream, ochre, and vermilion for the one accent), a
shadow colour for each of the nine recipes, and brush rules from gouache (0) to impasto (1).
No colour was sampled from the reference images, and nothing was traced from them.

### The PRD's open questions

| Question | Answer | Why |
| --- | --- | --- |
| Fabric look: the tearable cloth demo's thread mesh, or a woven canvas or linen texture? | The thread mesh, as the PRD assumes: cream threads by day, pale gold at night, with a faint woven-canvas texture only inside each thread. | The thread mesh tears physically, which serves the cut pillar; a flat linen texture can't fray. The canvas weave is already the world's surface grain, so the fabric would vanish into it. Built in Phase 2. |
| Destination: always random, or a way to return? | Random by the PRD's contrast rule. Returning is through world codes and the journal (Phase 4): open a visited world from the journal or type its code. | Cutting while holding a postcard adds a second verb to the one verb that matters. World codes already make every world reachable again, with no new mechanic. |
| World size: bounded 1 km worlds, or endless streaming terrain? | Bounded 1 km worlds, as the PRD assumes. The edge is shown as bare canvas and underdrawing (the 404 page uses the same idea). | A bounded world fits the 5 s generation budget and the 6 ms terrain budget, and gives every world a composed shape. Streaming terrain would fight the "next world is always warm" rule. |
| Purpose: pure wandering, or a light collection goal? | Pure wandering. The journal is a passive record of where you've been, with no counts or completion. | A collection goal turns wandering into a checklist and pulls toward a HUD, which is out of scope. |
| Character: one fixed figure, or small customization? | One fixed figure: white shirt, dark trousers, straw hat. | The figure is a recurring motif sized at 1/10 of the frame; customization adds a menu and dilutes the motif. It can come later without changing anything else. |
| Name | Wanderseam | See [Name](#name-wanderseam). |

### Filling a kilometre of meadow (Phase 1)

The spec warned that "a 1 km meadow with one huge tree is where 'empty' will bite", and it
did. Everything added stays inside the recipe's words (rolling grassy hills, tall grass,
scattered wildflowers, one huge tree, a boulder): no forests, no new kinds of landmark.

`tools/view-coverage.mjs` measures it. It stands the follow camera on a 65 m grid over the
core (852 spots a seed, 4 headings each) and calls a view empty when nothing salient is big
enough to read: the tree, a point of interest, a rock cluster, a wall or the path. The first
generated worlds were 38.0% empty; the shipped generator is 15.2% over five seeds. The rest
is textured open meadow, which is what the recipe describes.

| Added | Numbers | Why |
| --- | --- | --- |
| Relief | Rolling swells (15 m over 320 m), undulation (3.2 m over 75 m), a tilt of 18 m across the core: 29–32 m of relief, nothing steeper than 16.4° | Rises and hollows give every view a near slope, a far skyline and somewhere higher to walk to. |
| Points of interest | 4 to 6: the tree on the most prominent central spot, the boulder 18–70 m from it, then 2–4 from a bench (at the longest view), a cairn (on a rise), a gate (on level ground) and outcrops, at least 90–150 m apart | The PRD asks for 3 to 6; the floor is 4 so every quarter of a kilometre has somewhere to walk to. |
| A footpath | A spline through the points of interest; each end runs out toward the edge, turns along it and curves back in, fading as it goes | A line across the whole core that reads from far away, and the PRD's "the path gently curves you back". |
| Old field walls | 14 to 18, 160–380 m long, tumbled, with a gap about every 25 m; two thirds follow the contours and a third run downhill; out to e 505, clipped at 524 | Long lines break the grass into fields you can read from anywhere. Walls took the empty share from 38.0% to 23.9%. |
| Rock clusters | 30 to 40, at least 70 m apart, each on the most prominent of 4 spots: a 1.2–1.75 m stone with 2–6 smaller ones | Something at human scale in the middle distance to walk to or sit on. Taken from 23.9% to 18.5%. |
| The boulder | An erratic about 3 m tall (radius 2.8–3.4 m), painted in planes | The recipe's second landmark has to read over tall grass from across the meadow. |
| A grazed apron | Grass cropped short within 3 m of stones and walls | Stones stand clear of the grass instead of drowning in it. |
| Flower drifts and a sweep | 2–4 placed drifts around every point of interest, a verge along the path, and a 260 m swing between flower-rich and plainer stretches | Framing near the subjects, and a walk that changes as it goes instead of repeating one patch. |
| A lushness floor | Lushness 0.5–1.0, never lower | Rendered empty spots showed bald "golf-green" patches where it fell to 0.15. |
| The recipe's cloud cover | Lone Tree Meadow's `sky.cover` is 0.22 and the cloud-shadow field is shifted so exactly that share of the ground is in shade; the shade's depth is 0.6 | The engine had ignored the field: a fixed threshold put 15–47% of the ground in shade depending on the seed, and large flat dark areas read as empty. |
| Curvature tone and un-paint | Hollows hold their green and crests dry out pale (the ground's tone follows its curvature over 20 m); past the core the painting runs out to canvas only as the camera comes within about 80 m of the core's edge | Shape reads across open grass, and the canvas edge is a place you reach, not a white ring you always see. |

Tried and rejected: steeper swells (24 m) made coverage worse (18.0%) and looked no better;
longer walls alone left it at 15.2%. The outer ring was the last empty place: walls and
clusters stopped short of it, so they now reach the edge band.

## Engine

Phase 0 draws one static scene, but each part is built the way later phases need it: one
material system for both backends, everything generated from the seed, and per-pass GPU
timing from the first frame. The pipeline step by step is in the
[gate report](docs/gates/phase-0.md#the-painterly-pipeline-as-built-prd-p13), and the brush
rules are in [DESIGN.md](DESIGN.md).

| Module | What it does |
| --- | --- |
| `src/rng.ts` | The one seeded generator: sfc32, seeded through splitmix32. Named forks (`rng.fork("flowers")`) derive from the seed and the name, so adding a feature never reshuffles another. |
| `src/noise.ts` | Seeded gradient noise and fractal sums on the CPU, for heights and scatter. |
| `src/engine/recipe.ts` | Lone Tree Meadow as data. Every colour is a palette step from DESIGN.md. Phase 1's recipe system generalises it. |
| `src/engine/layout.ts` | The world's shape for a seed: terrain height, and where the tree, boulder, rucksack and figure stand. |
| `src/engine/paint.ts` | The shared painterly lighting, in TSL: three soft diffuse bands, the recipe's shadow colour multiplied into albedo, cast and cloud shadows, back-light through foliage, aerial haze. |
| `src/engine/terrain.ts` | A polar ground grid out to 5 km, with triplanar brush strokes laid along the fall line. |
| `src/engine/grass.ts` | Tall grass as camera-centred rings of painted tuft cards that keep their size on screen. |
| `src/engine/flowers.ts` | 320,000 wildflower dabs in drifts, culled on the GPU every frame. |
| `src/engine/tree.ts` | The huge tree: trunk, limbs, and about 25 clumps of leaf-dab cards with their normals bent outward. |
| `src/engine/woods.ts` | Distant copses and hedgerows, each a painted card lit as a soft sphere. |
| `src/engine/props.ts` | The boulder, the figure and the vermilion rucksack, modelled in code. |
| `src/engine/sky.ts` | The painted dome, and 17 cumulus cards with normals baked from about 100 spheres each. |
| `src/engine/shadow.ts` | Sun shadows from analytic occluders, with a one-time GPU bake for the ground. |
| `src/engine/textures.ts` | Every brush stroke, dab, weave and paper grain, drawn procedurally with canvas 2D. |
| `src/engine/post.ts` | The post chain: structure tensor, anisotropic Kuwahara, stroke directions per brush cell, strokes, relief, grade, vignette, grain. |
| `src/engine/perf.ts` | Per-pass GPU timing for `?perf=1` and the bench. |
| `src/views.ts`, `src/switches.ts`, `src/main.ts` | The composed camera poses, the URL switches, and the renderer, loop and fallbacks. |

### Engine decisions

- **WebGPU first, WebGL2 from the same node graphs.** `WebGPURenderer` uses WebGPU where it
  exists and falls back to WebGL2; `?gl=2` forces the fallback. Every shader is TSL, so both
  backends draw the same scene, and the parity run showed they look the same. With neither
  backend, the page shows a still rendered by the engine, with one line of copy.
- **The canvas and every painterly pass stop at 1.3 megapixels** (`SCENE_PIXEL_CAP` in
  `src/main.ts`), and on a DPR 2 screen the browser scales the finished painting up. A pass
  at full device resolution cost 0.34 ms and added only finer grain, since a brush stroke is
  softer than a device pixel anyway. The cap also ended a hang in headless Chrome's
  screenshots at DPR 2.
- **The Kuwahara filter runs at half the scene resolution on 29 taps.** The first render
  measured post at 9.3 ms on this Mac, more than eight times its scaled budget of 1.11 ms.
  Half resolution (a quarter of the pixels), one variance per sector and stroke directions
  read once per brush cell brought it to 1.16 ms. Then 29 taps replaced 49: the filter fell
  from 0.60 to 0.20 ms, which looks like a register cliff, and crops at the gate's size are
  the same by eye.
- **Shadows are analytic, not shadow maps.** Everything that casts a shadow here stands
  still, so canopy clumps, wood, the boulder and the figure are soft spheres and capsules,
  and the ground is baked once. Phase 1's moving character will need real shadow maps.
- **Flowers are culled by a compute pass and drawn with one indirect draw on WebGPU.**
  WebGL2 has neither, so there the same keep rule runs in the vertex stage. The flowers are
  split into 10×10 chunks, each sorted by rank, and each frame draws only the prefix of each
  visible chunk that could pass the rule, instead of all 320,000.
- **On WebGL2 the sky draws inside the world pass.** Every render into the multisampled
  scene target ends in a resolve, so a separate sky pass made ANGLE store, resolve and
  reload the whole target: about 0.8 ms of the sky's 1.2 ms.
- **The canvas is opaque, and the scene is multisampled in its own target.** The painterly
  frame renders into a 4× multisampled target, so the canvas itself needs no antialiasing.
  Only the control, which draws straight to the canvas as stock three.js, asks for it. An
  opaque canvas keeps the page from showing through alpha-to-coverage edges.
- **The ground is triplanar, though this meadow barely shows it.** Measured, it changes the
  gate views by at most 1/255: the meadow is gentle and tall grass hides the near ground. It
  is there for Phase 1, when the camera walks close to steep ground.
- **Portrait screens widen the view instead of cropping it.** The field of view keeps at
  least 28 degrees across (up to 60 degrees tall), and the arrival pose turns about 3.5
  degrees toward the tree, so a phone held upright still shows the tree and the figure.
  The still fallback has a tall version below a 4:5 aspect for the same reason.
- **Rendering stops when the tab is hidden or the canvas is off-screen**
  (`visibilitychange` and an IntersectionObserver).
- **`?capture=1` always uses seed 20251204,** so every capture and gate image repeats
  exactly.
- **The og image is the arrival view,** rendered by the engine, never a reference.
- **WebGL2 passes are timed by fence-amortizing, not timer queries.** On ANGLE-Metal in
  Chrome the timer queries read cumulative times, so each pass is repeated between two GPU
  waits instead. The gate report has the details.

### Found by rendering

Each of these was found by looking at a frame or measuring one, not by the type checker:

- The orbit controls' limits silently clamped every composed pose, so early captures all
  came from a raised camera. The limits were widened, and the page now warns if a pose moves.
- The wood tubes were wound inward, so the camera saw the far inside wall: the trunk looked
  notched.
- The control's clouds rendered black (the sky's scene had no lights for plain materials),
  and the boulder read as a flat teal blob in shade.
- A frame readback disagreed with the screen until the control resolved its edges before
  the colour conversion and the canvas went opaque; a 6 MB readback stalled the browser
  connection until it moved in slices.
- View 3 had no foreground, and the arrival view's bottom strip was bare grass.
- A judge found a hole in one cloud. It was real: a sky gap enclosed by the cloud. Fixed in
  8b275ab, after the gate.
- The first WebGL2 timings were nonsense: `gl.finish()` doesn't wait for the GPU there,
  timer queries read cumulative times, and unflushed repeats of a pass merge into one. Timed
  properly, WebGL2 was over two budget lines, which the flower chunks and the in-pass sky
  fixed (1228012).
- At 390 by 844 the arrival view lost the tree off the left edge, which led to the portrait
  framing above.
- The 404's dashed underdrawing tree crossed the end of its paragraph, and an invalid clip
  path in the first favicon clipped the canopy's light away.
- Pixel statistics found the warm accent weak: the rucksack's peak chroma (0.116) only just
  leads the sunlit trunk's (0.098). It is on the list before Phase 1.

## Performance budget

The PRD's budgets are for an M1 MacBook Air at 60 fps: terrain, foliage and flowers 6 ms;
water and sky 2 ms; post 3 ms. Development runs on an M3 Pro.

**Per-pass GPU time is read with the GPU's clock held up.**
- At 60 fps this scene keeps the M3 Pro's GPU about a third busy, so it clocks down, and
  every pass takes about twice as long as at full clock.
- The ×2.7 ratio below compares the two GPUs at full clock, and an M1 Air would raise its
  clock when the work needed it.
- So both the bench and the live `?perf=1` overlay time passes at full clock: the bench by
  keeping the GPU saturated, and the overlay by drawing each frame three times. They agree
  within 0.1 ms ([evidence](docs/gates/phase-1/perf-overlay.md)).
- Frame time and dropped frames are measured at one draw a frame, the way players get them.

- **Assumed speed ratio: 2.7×** (M3 Pro over M1). Source: the Geekbench Metal GPU chart at
  browser.geekbench.com/metal-benchmarks, fetched 4 Dec 2026: Apple M3 Pro 72,461 and Apple
  M1 27,067, a ratio of 2.68.
  - The chart averages GPU variants. Its M3 Pro mixes the 14-core and 18-core parts, which
    overstates this 14-core Mac, and its M1 mixes the 7-core and 8-core parts, which
    overstates the base Air. Scaled by core count, this Mac against a 7-core Air comes to
    about 2.5, so 2.7 is slightly pessimistic about M1 times.
  - It doesn't capture the Air's lack of a fan: it throttles under sustained load, which
    only a real Air can measure.
- **Targets on this Mac:** scene 6 / 2.7 = 2.22 ms, sky 2 / 2.7 = 0.74 ms, post
  3 / 2.7 = 1.11 ms, measured per pass at the real drawing-buffer size.

**Phase 0 results** at 1440×900, median of 3 runs (engine 0eda23c; method, per-pass detail
and load averages in the [gate report](docs/gates/phase-0.md#performance)), in ms on this
Mac and scaled × 2.7 to an M1 Air:

| Budget line | Budget (M1 Air) | WebGPU DPR 1 | WebGPU DPR 2 | WebGL2 DPR 1 | WebGL2 DPR 2 |
| --- | --- | --- | --- | --- | --- |
| Terrain, foliage and flowers | 6 | 1.31 → 3.54 | 1.32 → 3.56 | 1.70 → 4.60 (with sky) | 1.71 → 4.61 (with sky) |
| Water and sky | 2 | 0.33 → 0.89 | 0.33 → 0.90 | 0.04 → 0.10 | 0.04 → 0.10 |
| Post | 3 | 0.67 → 1.81 | 0.65 → 1.76 | 0.94 → 2.53 | 1.10 → 2.97 |

Every line fits on both backends. WebGL2's post at DPR 2 is the tight one, because its
Kuwahara pass is bimodal from run to run. Finding out why is on the list before Phase 1.

## Licences and names

- [CREDITS.md](CREDITS.md) lists every outside source, method and paper.
- [REAL_NAMES.md](REAL_NAMES.md) lists every real person, place, brand or work named in the
  code, copy or docs, for review.
- The PRD and the reference images are not in this repository and are never deployed.
