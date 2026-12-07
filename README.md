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
| 1 · Walkable world | Character, camera, recipe system, generator, world edges | 10 minutes walking 3 seeds with no ugly or empty spot | **passed** at round 2, 5 Dec 2026; live |
| 2 · The knife | Thread fabric, cut, tear and heal; the rift shows a flat colour (the threads hidden since round 5, a change from PRD p.13) | Cutting still feels good after 20 cuts in a row | **passed** at round 4, 6 Dec 2026, and with the threads hidden at round 5 ([report](docs/gates/phase-2.md)); live |
| 3 · Portals | Next-world warm-up, portal render, crossing and world swap | 50 crossings with no visible hitch or clipping | not started |
| 4 · Content | Nine recipes, audio, postcards, world codes and links | A play test with five friends who get no instructions | not started |
| 5 · Mobile and polish | Touch controls, phone performance, final tuning passes | 30 fps on recent phones with a rift open | not started |

Phase 1 is what is live: each load paints a fresh Lone Tree Meadow, a kilometre across, and
you walk it.
- **Keys:** WASD or the arrows walk, Shift runs, Space hops, and E sits.
- **Mouse:** a left-drag looks round, and the wheel zooms.
- **Gamepad:** it works too.
- **Not yet:** portals, sound, the other eight worlds and touch controls each
  come in a later phase.

Phase 2 adds the knife:
- **Draw it:** hold the right mouse button or F (the left trigger on a pad). A soft dab of
  light stands on an upright plane about 2.5 m ahead, a little to the right of the figure:
  where the cut will land.
- **Cut:** with it drawn, drag across the screen with the left button and let go. Space
  cuts a doorway straight ahead; on a pad, flick the right stick.
- **On a trackpad:** hold F and drag with one finger (a click-drag), or hold Ctrl and
  click-drag: that one press draws the knife and cuts.
- **What it becomes:** at least 1.8 m and within 35° of vertical, a doorway from the ground
  up; shorter or more slanted, a window; under 0.5 m, only a flare of the dab. The world
  tears open along the stroke, its torn edges curling back with a pale lip. The rift shows a flat
  ultramarine for now (Phase 3 puts the next world there).
- **Healing:** one rift at a time, so a new cut quickly seals the last. An open rift heals
  by itself after 20 s, or once you're 25 m away.

**The Phase 1 gate passed at round 2.** Three seeds were drawn from a public randomness
beacon after the test was pre-registered. A pilot drove the player's own controls on each
for ten minutes:
- to every point of interest;
- across open ground;
- running and hopping;
- sitting once;
- idling into the wide shot;
- out to the edge.

A grid of 91 standing views per seed covered the spots the walks missed.
- **Judges:** five fresh judges per seed, on Phase 0's five models.
- **Round 1 failed.** A majority flagged three real frames, and one automated check failed.
  Each traced to a cause in the game, and the game was fixed. The test never changed.
- **Round 2 passed.** The judges caught all 12 planted bad frames. No real frame drew more
  than one flag. The automated checks (falls, clipping, slopes, the edge, the figure's size
  and empty regions) had zero failures over 108,280 physics steps.

The full report, with every answer: [docs/gates/phase-1.md](docs/gates/phase-1.md).

**Speed while walking:** every 10-minute walk held 60 fps on both backends. WebGPU fits
every budget at the median. Two lines are over once scaled to an M1 Air: WebGPU's scene p95,
and WebGL2's scene line. Both have a measured cause and a fix listed for before Phase 2
([Performance budget](#performance-budget)).

**Before Phase 2:** all seven fixes from the Phase 1 report are in, one commit each:
[docs/gates/phase-2/before-fixes.md](docs/gates/phase-2/before-fixes.md). WebGPU's scene
p95 is now inside its budget once scaled (5.58 against 6). WebGL2's scene line is closer
but still over (about 7.7).

**The Phase 0 gate passed at round 1.** Five fresh judges, each on a different model, saw
seventeen shuffled images under random names: the nine references, four engine captures,
and four controls (the same views in plain lit three.js). Every control was singled out by 4
of 5 judges, and no engine capture by more than 1, against a pre-registered majority of 3. A
rerun on the WebGL2 backend gave the same result. One judge singled out every engine capture
in both runs and named its cues: a grey boulder, smeared flowers, a uniform canvas grid.
Those cues headed Phase 1's look fixes. A rerun on the fixed engine passed again. That judge
still singles out the engine, now for geometry (faceted rock, cylindrical limbs) rather than
smears. The full report, with every answer: [docs/gates/phase-0.md](docs/gates/phase-0.md).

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
| `?capture=1` | The look test: a fixed seed (20251204 unless `&seed=` is given), a frozen frame (no wind, no cloud drift), no walker and no camera input, and the composed pose from `&view=N`. Screenshots repeat exactly, so later phases can rerun the test. |
| `&view=N` | With `capture`: composed view 0 to 3 from the generator (`captureViews` in `src/world/generate.ts`): 0 the arrival, 1 a quarter turn or more round the tree from it, 2 low among the flowers, 3 wide from farther out. |
| `?gl=2` | Forces the WebGL2 backend. |
| `?perf=1` | Overlay with frame time, per-pass GPU timings (timestamp queries where available), backend name and resolution scale. Also on `window.__ws.perf`. On WebGPU each frame is drawn six times, which holds the GPU at its full clock, and the timings are per draw, so they agree with `tools/bench.mjs`, standing or walking ([evidence](docs/gates/phase-1/perf-overlay.md)). The frame rate under `?perf=1` is not the player's: frame time comes from walks without it. |
| `&sustain=N` | With `?perf=1` on WebGPU: draws per frame, 1 to 8 (default 6). Three held the clock standing still but sagged while walking, so the default is six. `sustain=1` draws once and shows wall time at the live clock, about twice the bench on this Mac. |
| `&brush=B` | Brush strength from 0 (gouache) to 1 (impasto). Lone Tree Meadow is 1. |
| `&painterly=0` | The gate's control: plain lit three.js, no painterly pipeline. |
| `&seed=N` | The world's seed. Without it, each load draws a fresh random seed. |
| `&scale=S` | Overrides the internal resolution scale (0.25 to 1). |
| `&still=1` | Shows the still fallback as if no GPU backend were available. |
| `&flowers=0` | No flowers, for budget tests. |
| `&flora=0` | A planted frame for the Phase 1 gate's judges: no grass and no flowers. |
| `&hole=x,z,r` | A planted frame: the land, grass and flowers aren't drawn within `r` metres (100 at most) of `x, z`, so the sky shows through. Nothing collides differently. |
| `&knife=P` | A planted cut for the Phase 2 gate's judges: `none` draws nothing (no slash, no tear, no opening), `shards` jitters the opening's outline up to 0.8 m every frame, `box` fills the whole 4 m patch with the opening, `edge` lays a pale square over the 4 m patch round the opening (a hard-edged patch), `residue` leaves each healed rift's lip and every slash on screen, never fading. What the knife does is unchanged. Rounds 1 to 4 also had `slab` (the threads nine times wider and opaque), retired with the threads. |
| `&next=a,b,…` | The seeds the rifts lead to, in order. Without it, or past the list, each next world is a random seed never visited this session. |
| `&cross=P` | A planted fault for the Phase 3 gate (its checks, measures and judges must catch it): `early` or `late` swaps the figure's world a frame before or after it crosses the rift's plane; `thread` draws a line beside the arrival; `clip` steers the doorway shot's eye 5 cm inside the opening's side, so it passes beside the hole; `freeze` holds the main thread 100 ms at the figure's swap; `high` or `sunk` draws the figure 15 cm above or below its feet for 1 s after the swap, then snaps it back; `turn` shows the far world turned 15° about the exit's upright; `mirror` shows it mirrored; `half` makes the next world ready with every other mesh held back until it's crossed into; `free` lets the world behind go as the camera crosses, while its rift still shows; `blank` draws one flat-colour frame at the swap; `slice` moves the figure's clip plane 10 cm off the rift's. Crossing is otherwise unchanged. |

### The test hook: `window.__ws.play`

`window.__ws` reports the boot stage (`stage` reaches `"play"` when the walker takes over), the
backend, the seed, the layout hash and the generation time. `window.__ws.play` plays the game
through the player's own input path and reads back what happened. The Phase 1 gate's walks,
sweep and planted frames are driven through it (`tools/walk.mjs`), and so are the Phase 2
gate's 20-cut sessions (`tools/cuts.mjs`, judged through `tools/gate2-judge.mjs` and checked by
`tools/gate2-auto.mjs`). Two tools use real input instead (Chrome DevTools Protocol key and
mouse events, the path a keyboard, mouse and trackpad take) and read the hook only for where
things are: `tools/seats.mjs` walks at every seat with W from three sides and presses E, and
`tools/knife-input.mjs` makes 20 cuts in a row with the mouse, a trackpad's F-and-drag, a
Ctrl-press, and a pad read through `navigator.getGamepads`. It's
present in production and harmless there: it can only do what a player's keys, mouse and pad can, plus stand the
walker somewhere and hold the camera at a pose, and both show on screen.

| Call | What it does |
| --- | --- |
| `key(code, down)`, `tap(code, ms?)` | A `KeyboardEvent` on the window, by `code` (`"KeyW"`, `"ShiftLeft"`, `"Space"`, `"KeyE"`), exactly as a keyboard sends it. |
| `drag(dx, dy, ms?)` | A left-button mouse drag on the canvas, `dx`, `dy` CSS pixels spread over `ms` (orbit and tilt). |
| `wheel(dy)` | Wheel events on the canvas, in notches of at most 100 px. Positive zooms out. |
| `pad(state \| null)` | Holds a whole standard-mapping pad state (`{ axes, buttons }`) on the virtual pad, which the game's own pad poller reads like a real one. `null` hands it back to the pilot. |
| `hop()`, `sit()` | One press of A or X on the virtual pad. |
| `walkTo(x, z, { run?, walkLast?, within?, timeoutMs?, hopEvery? })` | The pilot. It asks the world worker for a route round rocks, walls, wood and steep ground (`src/world/route.ts`), then steers the virtual pad's left stick along it, clicking the stick to run on long legs and walking the last 20 m. With no headway for 2 s it hops, then sidesteps, then replans, in turn. Resolves `{ ok, reason, ms, feet, left, route, recoveries, hops }`. |
| `steer(dirX, dirZ, seconds, run?)` | Holds the stick toward a world direction (into the edge, say). Resolves the furthest edge distance reached. |
| `stop()`, `release()` | Stop the pilot; `release` also lets go of every key and the manual pad. |
| `state()` | Stage, seed, hash, feet, grounded, steep, speed, vertical speed, edge distance and steering, the ground's slope, sitting (and `seat`: the seat's index in `seats()`, −1 on the grass, null standing), idle time, keys held, and the camera (eye, pitch, heading, fov, mode, yaw, elevation, zoom, distance, whether it's cleared an obstruction or is blending). |
| `pois()`, `seats()`, `accent()`, `arrival()`, `world()`, `rocks()` | The world's points of interest, seats (each with its `reach`, and a rock's working `sides`), the warm accent, the arrival pose, seed, hash, recipe, hour and generation time, and every rock (kind, centre, radius, top, and `rise`, its top above the ground under its centre). |
| `free(x, z, reach?)`, `route(fromX, fromZ, toX, toZ)`, `edge(x, z)` | The route planner's nearest free spot, a route, and the edge distance at a point (the core ends at 520 m, the canvas band runs 575 to 650 m). |
| `raycast([x, y, z], [dx, dy, dz], reach?)` | The first solid along a ray (land, rock, wall, bench, wood): `{ at, distance }`, or `null`. The planted camera-in-rock frame uses it to find a rock's surface. |
| `record.start()`, `record.drain()`, `record.stop()` | One row per drawn frame (`record.columns` names them): time, frame ms, main-thread simulation ms, physics steps, camera pitch and fov, the figure's share of the frame height, eye, feet, speed, camera mode, seated, the knife's ms (inside the simulation ms), the knife's marks drawn (stroke segments and lip vertices), and the hit-stop. `stop()` returns the frame stats: frame time median, p95, p99 and max, dropped frames (over 25 ms), and simulation ms. |
| `record` with Phase 3 | Each row also has `record.columns`' Phase 3 columns: the camera's world seed, the figure's side (0 here, 1 through), the figure, camera and back-swap counts, the figure's position in the camera's world (x, y, z) and facing, vertical speed, grounded, the drawn figure's height offset from its feet, the doorway shot's weight, the portal drawn (0/1) and its ms, the figure's signed distance to the open rift's plane, the figure's clip offset, and draw calls. |
| `frames.start()`, `frames.snap(tag)`, `frames.take()`, `frames.flush(ms?)`, `frames.stop()` | Frame captures, for the Phase 3 gate: every drawn frame copied on the GPU as drawn (360×225) and differenced with the one before in a worker (`src/play/capture-worker.ts`), off the page's main thread: `[epoch ms, mean, p99, share over 32 levels, hidden]`, 0–255 per pixel's largest channel change. Strip frames (720×450 JPEG) at the figure's and the camera's swaps, 18 frames after the camera's, and the next frame after `snap(tag)`. `take()` hands over what's read back (with what's pending and dropped); `flush()` waits for the rest. |
| `checks.start(band?)`, `checks.report()`, `checks.stop()` | The gate's automated checks on every physics step and drawn frame (`src/play/checks.ts`): no NaN, no fall through the land, never past the edge band, never stuck for 3 s with input held, the 35° rule four ways, no camera inside a collider, the canopy or the ground, and the figure's share of the frame while walking on the follow camera (not on the doorway shot), inside `band` (`[min, max]` of the frame height, `[0.085, 0.115]` by default). With Phase 3's (`src/play/riftchecks.ts`), on every drawn frame: at most 3 worlds alive; the figure (at its chest) and the eye pass a rift's plane near its opening only inside the outline, never through a window, each pass into a doorway with its world swap and the camera's only after the figure's (and no swap without a pass); no corner of the camera's near plane passes the plane through the torn lip; no NaN in the portal's map or the virtual camera; the open outline a closed loop (finite, edges under 1 m, no self-crossing, some area); the virtual camera's near plane on the exit plane whenever it draws; and no line or points object drawn, the knife's marks under 2048. The report gives counts, the first 20 failures with where they happened, the first 5 of each check (`firstEach`), and the extremes. Their time isn't counted in the simulation ms. |
| `knife.draw(frames?)`, `knife.sheathe()` | Holds the right button down on the canvas (and waits `frames` frames), or lets it go. |
| `knife.cut([u, v], [u, v], { bend?, ms?, keep? })` | A cut as the mouse makes it: the knife drawn, then a left-button drag (a chorded `pointermove`, as a real second button arrives) along a curve on the knife's plane, from `u` metres right of its centre and `v` above the ground to the other point, bowed `bend` metres to the chord's left, over `ms` (350), and released. The knife stays drawn with `keep`. Resolves `{ landed, releasedAt, ...state }`. |
| `knife.doorway()` | F held and Space tapped: a doorway straight ahead. |
| `knife.heal()`, `knife.state()`, `knife.toScreen(u, v)` | Heals the open rift now; the knife's state (drawn, refused, the plane's reach, the cut count, the last cut's kind, length and angle, the open and healing rifts with their age, width, and the fabric's threads cut and snapped, the marks drawn, the knife's ms, the hit-stop); a plane point in NDC. |
| `knife.listen()`, `knife.events()` | Starts logging the knife's events (`draw`, `slash`, `snap`, `stitch`, each with its world position, a strength from 0 to 1 and the page's time, and a slash's kind); `events()` hands over those since the last call. |
| `place(x, z, facingDeg)` | Stands the walker at the nearest free spot within 12 m, facing that way, with the follow camera snapped behind it at its defaults (the sweep). |
| `pose({ eye, target, fov? } \| null)` | Holds the camera at a pose after the rig each frame (a planted frame); `null` lets go. |

Every call works in whichever world the camera is in: after a crossing, `place`, `walkTo`,
`seats`, `raycast`, `knife.*`, `record` and `checks` are about the new world. Phase 3 adds
reads and two setters on `window.__ws`:

| Read or set | What it gives |
| --- | --- |
| `portal.next` | The next world once warm: seed, hash, ready time, worker and main-thread milliseconds, longest slice, physics build. |
| `portal.events` | `warm` (seed), `ready` (seed, the camera's world, ready time, ms since the camera arrived), `cross` (`who: "figure"`: from, to, back, the feet and facing in the new world, and the rift there: id, the opening's centre `at` and the way out of it `out`; `who: "camera"`: from, to, the eye, ms after the figure), `peek` (seed, the far world, the opening's middle, rift id), `free` (seed). Each has the page's epoch time `t`. |
| `portal.state()` | What shows through now, or null: rift, far seed, the map `M` (column-major) and its turn, the oblique near plane, the pass's CPU ms and resolution, whether it's showing, and the mask (the opening's kind, outline point count, bounds on its plane and the plane's frame). |
| `portal.tint([r, g, b])`, `portal.chain([seeds])` | The test tint on the far world's painting; the seeds the next worlds are (a next world already warm that no rift shows yet is let go and the chain's first warmed instead). |
| `crossing()` | Which side the figure is on (the camera's world is `seed`), the doorway shot's weight and phase, the swap counts, the last swap, when the figure and the camera last crossed (`at`, epoch ms), and the open rift with the figure's and the eye's signed distance to its plane (front positive) and whether each is in front of the opening. |
| `portal.compare()` | The frame on screen against the far world drawn natively at full resolution from the same virtual camera, inside the portal mask (eroded): the colour difference; and the mask against the opening's outline projected on screen (IoU). |
| `worlds()`, `memory()` | Each world alive: seed, role (current, next, figure, linked), ready time, and its bytes (geometry, its own maps). The page's JS heap, the renderer's counts, the geometries and meshes of the worlds alive, the renderer's render objects, and any whose object isn't in a live world's scene (`orphans`). |
| `riftDebug()` | The open rift: id, kind, open and healing, its frame, outline, the doorway's collider posts, the ground across it, and the figure's feet in the rift's coordinates. |

`tools/crossings.mjs` drives the Phase 3 gate: a session of 50 rifts cut and walked through in
a row by real input (mouse, trackpad or pad), each into a new world, with eight seconds of
ordinary walking first as the session's own baseline. Per crossing it measures frame times
and long tasks around the swaps, the swap frames' image change against their neighbours',
the figure's pose and vertical speed through the swaps, the drawn height offset, the checks,
`portal.compare()`, the warm-up (ready time, longest slice), the rift behind (open at least
4 s, then stitched, and its world let go), and wear (heap, renderer counts and memory from the
first crossing to the last), and takes a strip of seven frames. Its bounds are in the file's
`BOUNDS`; `--plant=P` runs a planted fault, which must fail.

## Decisions

Each decision, with its reason. Phase 0 decisions about the engine are listed under
[Engine](#engine).

### Name: Wanderseam

This answers the PRD's open question "Name: Elsewhere, Seam, Rift, or something else?".

- "Wander" is the loop's main state: Arrive, Wander, Cut a doorway, Step through.
  "Seam" is the cut through the world's fabric.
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
- **One seeded random generator** (`src/world/rng.ts`, sfc32 seeded through splitmix32)
  feeds all generation from the start, so a world code will reproduce a world in Phase 4.
- **Static site on Vercel**, deployed only by `git push`. No database, accounts or server,
  and no secrets. `vercel.json` pins the install (`npm ci`, so the lockfile is exact) and the
  build (`npm run build`, which typechecks first), and caches the hashed assets for a year.
  `.vercelignore` uses anchored patterns and keeps `/local` (the PRD and references) out of
  any upload.
- **Rapier** (`@dimforge/rapier3d-compat`, WASM) for the walker, from Phase 1, as the PRD
  specifies. The generator runs in a Web Worker. Audio arrives in Phase 4.

### Palette and look

Decided in [DESIGN.md](DESIGN.md): seven OKLCH ramps built from the PRD's colour words
(ultramarine, cobalt, sap, emerald, cream, ochre, and vermilion for the one accent), a
shadow colour for each of the nine recipes, and brush rules from gouache (0) to impasto (1).
No colour was sampled from the reference images, and nothing was traced from them.

### The PRD's open questions

| Question | Answer | Why |
| --- | --- | --- |
| Fabric look: the tearable cloth demo's thread mesh, or a woven canvas or linen texture? | Neither is shown. The thread mesh still runs, unseen, and shapes the tear; what you see is the painted world itself tearing, with a pale torn lip. | Phase 2 first built the PRD's thread mesh (cream threads, a lattice blooming round the cut, loose ends, a re-knit) and passed its gate with it. Brandon then hid the threads; see the first knife decision below. |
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
| Old field walls | 14 to 18, 160–380 m long, tumbled, with a gap about every 25 m; two thirds follow the contours and a third run downhill; out to e 505, clipped at 524. Every end steps down over 3 m to a heap at 0.15 of the wall's height | Long lines break the grass into fields you can read from anywhere. Walls took the empty share from 38.0% to 23.9%. The tumbled ends came from the gate: a walker rounding a wall end passed a hip-high stump, which judges read as the figure standing in the wall. |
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

### Playing (Phase 1)

| Decision | Why |
| --- | --- |
| **Mouse look is a left-button drag, with no pointer lock.** The wheel or a trackpad pinch zooms. The right button draws the knife (Phase 2). | Phase 2 draws the knife by holding the right button and cuts by dragging the left while it's drawn, so the left drag can't be taken for good and the right button must stay free. Pointer lock would hide the cursor that aims the cut, and Chrome shows a banner when it starts. |
| **Keys:** WASD or the arrows move relative to the camera, Shift runs while held, Space hops, and E sits and stands. `,` and `.` turn the camera, and `-` and `=` zoom it. | The camera keys are for anyone without a mouse. A key tapped and released between two frames still counts once, because a quick W tap while sitting was being missed. Keys listen on the window, so they work as soon as the page has focus. |
| **A hop press waits for the next physics step.** Space or A is kept until a fixed step takes it; sitting clears it. | A gate calibration walk pressed hop at the foot of a 0.4 m rock and nothing happened. Physics runs at a fixed 60 Hz, so about one frame in twenty runs no step, and a press read on such a frame was dropped. |
| **Gamepad,** standard mapping only: the left stick moves, the right stick looks, clicking the left stick runs until the stick returns to rest, A hops, X sits, and the d-pad zooms. | From the PRD's controls table. Pads without the standard mapping are ignored, because their axes come in no fixed order, and a trigger resting at −1 read as a stick would spin the camera. |
| **Rapier runs one kinematic capsule** (0.25 m radius, 1.7 m tall) at a fixed 60 Hz. The land near the walker is one heightfield, each rock a convex hull, walls, benches and posts are boxes, and the tree's wood is capsules. Grass and flowers never collide. | The PRD names Rapier. Every collider comes from the worker's deterministic world data, so a seed collides the same way on every device. The leaf clumps go in a group only the camera sees, so you walk under the canopy. |
| **Autostep is off: the hop does steps and rocks.** Grounded means touching ground of 35° or less. Steeper ground lets the fall speed build into a gentle slide, and a hop only leaves from walkable ground. | Autostep climbed rock shoulders too steep to stand on and then slid off, so the walker bobbed at 11% of rock feet. Rapier also calls a capsule on a 44–70° face grounded, which let hops chain up a boulder. Hops now land on 95–100% of rocks up to 0.45 m tall. |
| **A walker at rest sleeps** until it's asked to move. | Rapier resolved gravity's push into a 2° slope as a creep of about 0.1 mm/s. That woke the frame loop about once a second, so a still scene never stopped drawing. |
| **The edge curves you back, and is never a wall.** From 530 m out (measured as a rounded square, (x⁴ + z⁴)^¼, from the centre) the heading turns back toward the core, harder the further out you go. A clamp at 580 m is only a backstop, and the steering never reaches it. | The PRD's "the path gently curves you back". Removing the outward part of the heading held a walker against the edge, which is an invisible wall by another name. |
| **Rapier loads after the first paint.** The download starts while the world builds, and the colliders are built as small jobs, yielding to the browser between them. If physics fails, the arrival view stays on screen. | The painting arrives first and the walker takes over from it. The longest job is about 31 ms (the median over the 12 speed-walk loads; 42.5 at most). A failure leaves a painting to look at, not a broken page. |
| **The camera:** behind and above with a soft lag (0.16 s across, 0.28 s up). At the default zoom the figure is 1/10 of the frame's height (the gate measured a median of 0.099 to 0.101 over every walking frame, never outside 0.097 to 0.103). Zoom runs from 0.42× to 2.6× that distance and stays where you leave it. A tilt holds while you stand; once you walk, 2 s after you last moved the camera, its height eases back to the default (a 1.6 s ease). | The PRD's size and lag. The share is set by distance and field of view together, so it holds on any screen shape. The calibration walk on a development seed showed why the height returns: one tilt up during a wander left the camera looking down on grass, the horizon at the frame's top edge, for the last 80 s of the walk. Zoom is a choice of how much world to see and stays; height is mostly an accident of orbiting. |
| **The camera never clips.** A 0.42 m ball round the eye is kept clear of everything. When the view to the figure is blocked, the camera first climbs over the obstruction (up to 20°, plus a 4° margin) or ducks under the canopy. If that doesn't clear it, it swings round the side, 12° to 80°, trying the last side first. Only then does it climb further, up to 62°, and only when nothing clears does it close in. The view counts as clear when the figure's chin (1.57 m above its feet) can see the eye, so a wall that hides only the legs leaves the camera where it is. | Closing in first put the camera 0.67 m behind a figure with its back to the trunk, and the shirt filled the frame. Swinging keeps 23 m and the 1/10 share. Look input cancels a swing and holds off new ones for 1.5 s, so the player always wins. The gate's first round found the camera looking 41° down on a figure standing 1.4 m in front of a 1.2 m wall: its sightlines started at the figure's middle, so the wall's top edge sent it up until the horizon left the frame. From the chin and with the cap, the same spot gives a 19° view with the horizon in it. |
| **A press that stands you up only stands you up.** Space, E or a step ends a sit; the Space press that did it doesn't also hop. | The gate's first round caught the figure rising half a metre off a bench as it stood: the hop press stood it up and then launched a hop from the seat, so it hung above the bench. |
| **Composed shots come from the view scorer in the worker:** the arrival, the idle wide shot and the sit shot. After 6 s standing idle, the camera drifts for 7 s into a wide shot of the nearest point of interest. Any input brings it back. | The PRD's rule 6 and the idle drift. The arrival holds until the first input, so the opening is a composed painting, not a camera chasing a figure. The figure faces the tree in it. |
| **A tall frame turns a composed shot toward the figure.** Below an aspect of 1.3 (a phone or tablet held upright), the arrival, the wide shot and the sit shot turn about their eye until the figure stands as far across the frame as it stood across the 16:9 frame the scorer composed. It's fully on at 1.0. Landscape windows keep each shot exactly as composed. | At 390 by 844 the composed shots put the figure at 0.95 of the width on arrival, 0.86 in the wide shot and 0.13 seated, because a tall frame keeps a shot's height and loses most of its width. The figure is what you look for, so a landmark crops before it does. The eye, the horizon and the pitch stay where the scorer put them. |
| **Sitting (E, or X on a pad)** takes the nearest seat in reach (1.8 m for a bench or a foot seat; for a rock, 1.2 m past its widest point and at least 1.8 m): a bench, a rock of sitting height, the foot of the tree or the boulder (back to it), or else flat grass under 10°. The camera pulls back over 2.5 s. | The sit shot prefers three-quarter angles from behind, 30–60° off the sitter's back, because straight behind hides the bent legs. It drops any eye that can't see the head and both sides of the body: on seed 1 the first tree-foot shot looked at the sitter through the trunk. |
| **A rock is listed as a seat only once the world worker has sat on it.** It tries the sit's own steps (hips at the rim, feet 0.25 to 0.8 m below, a spot to stand back up) from 16 sides against the shapes the colliders are built from (the rock's cut sphere, walls, the bench, the gate, the pack, the tree's wood and the land), with 3 cm to spare, and keeps the sides that work. A sit tries your own side first, then the working sides nearest it. | Boss pressed E at every seat on two seeds in production and 8 of 144 rocks in reach sat him on the grass or did nothing: the generator listed every rock of sitting height, but the sit needs a drop for the feet and room to stand, which a rock against a wall, on a bank or in a cluster may not have. Rocks were matched within 1.8 m of their centre, so a wide one couldn't be reached from its far side; Boss's replay of the fix stood where the route planner puts you beside a rock, 1.3 to 1.9 m from its centre, a few centimetres past a reach of 0.9 m beyond its widest point, so the reach is 1.2 m beyond it. `tools/seats.mjs` now walks at every seat from three sides on five seeds and presses E; the checks take 8 to 23 ms of the world's generation. |
| **Reduced motion keeps walking unchanged.** The world holds still: no wind, no cloud drift, and no camera lag. The arrival, the idle wide shot and the sit shot are cuts, where the painting dips to bare canvas over 180 ms and back over 220 ms instead of moving. Swings snap, and the camera's height stays where you put it. The figure's own idle motion holds 1.5 s after it stops, and then frames are drawn only when something changes. | Camera moves you don't make are what reduced motion asks to remove. Walking, the walk cycle and looking around are your own input, so they stay. Nothing is killed globally: the page's own fades stay as opacity. |
| **The canvas's accessible name describes the world that was built:** its light, its landmarks, where the rucksack rests, and the controls. It's never shown. | Phase 0's label described one fixed scene ("a red rucksack against its trunk"). Now the rucksack's colour and the landmark it rests against come from the seed, and a screen reader also needs to know how to walk. Play still shows no text. |
| **First load shows bare primed canvas.** The page background is the recipe's primed canvas with its weave, and when the first frame is ready the painting fades in over it in 1400 ms (400 ms under reduced motion). There is no spinner and no progress bar. | The PRD forbids spinners and loading screens. A painting arriving on its canvas is the world's own metaphor, and the same canvas is what the world's edge fades to. Ready to play takes 1.3–1.7 s on this Mac. |
| **The test hook drives the game through its own input,** never by moving the walker: keys and the mouse as DOM events on the same listeners, and a stick through a virtual pad the game's pad poller reads like a real one. Only the sweep's `place()` and the planted frames' `pose()` move things directly. | The spec asks for a hook that "drives the same input path a player uses". A stick, unlike keys, steers in any direction, so the pilot can follow a route smoothly; clicking it runs, as on a real pad. |
| **Routes for the hook are planned in the world worker** on a 1 m grid of everything the walker can't pass (rock footprints, walls, benches, the trunk, ground over 30°, the edge band), each grown by 0.45 m, with A* and string pulling. | The game itself never routes: you walk where you like. The hook needs routes so its walks visit every point of interest without pushing into rocks, and a route that fails is a finding, not a pilot error. Building the grid takes 70 ms in the worker, so the main thread never waits on it. |
| **The handover from painting to play is sliced.** Field walls are instances of one pebble per tile, with 80-face pebbles only in 32 m cells within 30 m and a 20-face pebble beyond, and the heavy steps yield in between. | Measuring found one 1397 ms main-thread task: every wall stone (41,304 on seed 1) was a cloned mesh. The longest task is now about 120 ms (121.5, the median over the 12 speed-walk loads). |

### The knife (Phase 2)

| Decision | Why |
| --- | --- |
| **The rift shows ultramarine 900 (#192b81), flat and unlit.** It is the page's own theme colour, drawn opaque into the world's depth, and the brush leaves it alone. | The PRD's Phase 2 asks for "a flat colour" until portals arrive. A deep blue reads as an opening in daylight greens and creams without looking like a hole in the land (black) or a UI panel (white), and it's already the palette's darkest accent. |
| **The cut's threads are hidden** (a change from PRD p.13, which shows the tear as a lattice of threads). Brandon, after playing it on 6 Dec 2026: "really cool, but im not sure i want to show the cut threads"; asked to choose, he answered "Hide them now". Nothing in the knife is drawn as a thread: the aim, the stroke, the tear, a too-short cut and the heal each keep their job in the painted world's own look. | His call. The fabric still runs underneath, because it is what makes the opening sag, curl and zip shut like cloth. Later phases of the PRD that lean on visible threads (the pale gold threads at night among them) aren't redesigned here. |
| **The fabric is a 24 × 24 grid over the PRD's 4 m patch (17 cm apart), simulated as Verlet points with distance constraints on the main thread.** Threads along the cut break; the two sides are pushed apart into a lens, curl and sag (windows), the threads near the cut fray and snap, and it heals as a zip from both ends. None of it is drawn. | The PRD's tearable cloth, kept for how it moves. One fabric step is about 0.05 ms warm; the knife's whole frame (fabric, stroke, lip and hole) has a median of 0.1 ms. |
| **The aim is a soft dab of light** about 2 by 2.4 m on the plane, brightest in its middle and broken by a few slow dabs, at 30% at most. It writes nothing to the detail mask, so the brush paints it like the rest of the world. | It shows where the cut will land, as the PRD's shimmering grid did, without a grid. |
| **The stroke is a brushstroke of light**, cream, about 3.4 px wide, tapering over its first and last 0.25 m, drawn every frame from the pointer's own points so it has no lag. | The trail the PRD asks for. A line of even width read as a UI wire; the taper reads as a brush. |
| **The tear is the painted world tearing:** the opening's rim is a ragged ribbon of pale, unlit paint (cream shading to a warm grey on its inner side), 9 cm at most and varying 0.55 to 1.45 times that along its length, that grows as each part of the cut opens and follows the fabric as it sags and curls. It's drawn over the hole, partly spared by the brush (it writes the detail mask at a third). | It keeps what the threads did, a tear that follows the blade and curls open in 0.8 s, as a torn canvas edge. An even rim read as a sticker's outline; the ragged one reads as torn. |
| **The heal is a zip of that lip:** the fabric re-knits from both ends to the middle over 1.5 s, and the hole and lip close with it, gone 0.1 s after the last stitch. Nothing is left behind. | The PRD's heal, without the re-knitted threads. |
| **The landing:** a 60 ms hit-stop freezes the world (figure, camera and fabric), with the slash held as a bright line; then the line fades over 0.25 s as the tear opens, the arm follows through, and the camera kicks 3 cm away from the cut and settles in 0.15 s. Under reduced motion there's no kick and no sway. | The PRD's hit-stop. The first build drew nothing during the hit-stop, because the stroke cleared as the fabric began, so the impact frame was the one frame with no cut on screen. |
| **Cutting again seals the open rift first, fast.** After the hit-stop a new cut snaps the open rift shut all along its length at once, in 0.15 s with an ease-out (90% of the hole is gone 0.07 s in and 99% at 0.13 s), where a rift left alone zips shut from both ends in 1.5 s. Its lip narrows with it and is gone 0.1 s after. While healing, every point is pulled to its place at least 3.5 Hz (9 Hz when sealed), and the hole's edge closes exactly onto the cut. | The PRD's "cutting again seals the open rift first". In round 1 the sealed rift healed at the normal pace, so it was on screen beside or over the new one for two seconds, and the hole's edge, collapsing through points on soft 1.3 Hz springs, left blue specks behind the zip. In round 3 a 0.35 s zip still left a doorway's middle (its widest part) open for about a quarter of a second, so a short window cut inside it couldn't be seen, and its lattice lingered for a second: the one cut a majority flagged ([round 3](docs/gates/phase-2/round-3/RESULT.md)). The gate's session tool checks about 1 s after release that the last rift has sealed: it's healing, or gone and replaced by the new one. |
| **The stroke and the slash are drawn 0.35 m toward the camera** along its rays, so they stay where they were drawn on screen. | An open rift's rim curls up to 16 cm toward the player and the hole writes depth; drawn 2 cm off the plane, a slash over an open rift disappeared into it (round 1). |
| **After a cut the aim steps aside:** it's hidden for 1.4 s and comes back over 0.6 s, at 55% while a rift is open. | In round 1 the aim's grid lay over the new lattice, so judges saw a "double-stacked" grid. The dab keeps the same timing. |
| **The knife emits `draw`, `slash`, `snap` and `stitch` events** with a world position and a strength, for Phase 4's sounds: drawing the knife, a cut landing (its strength by length, and its kind), a thread fraying loose during the tear, and the zip re-knitting. | Phase 2's spec asks for them. Rounds 1 to 4 shipped without them; they were added with the no-thread look. Nothing listens yet, and nothing is allocated for them until something does. |
| **No sound yet.** | Brandon's call for Phase 2: the PRD's tearing sound waits for Phase 4's audio, so the knife can't lean on it to feel good. |
| **The plane stands upright in front of the figure** at 2.5 m, or nearer (down to 1 m) when rays at 0.5, 1.2 and 1.9 m meet something closer. Closer than 1 m the knife flickers and refuses. A ray hit on ground under 40° doesn't count. | The PRD's edge cases. On seed 11 a gate session found that facing an ordinary hill the knee-height ray met the slope 0.8 m ahead, so the knife refused on walkable ground. |
| **The plane's centre sits 1.2 m to the figure's right, over its shoulder,** and the aim, the quick cut's doorway and the plane's coordinates all centre there. Rays from the feet go straight ahead and toward that centre, and the nearer hit sets the distance. | The follow camera is far back and only a little above the figure, so straight ahead the figure stands in front of the plane's middle and covers it from the ground to about 1.2–1.5 m up, 0.3 m either side. In round 2 of the gate the one cut a majority flagged was a short window opened behind the figure's head, half hidden, which read as "a blue scrap on the figure" ([round 2](docs/gates/phase-2/round-2/RESULT.md)). |
| **A doorway's foot is pinned to the ground under it,** 0.45 m below the surface so the grass hides the bottom edge, and its top lands between 2.3 and 3.1 m. A window is fitted inside 3 m and lifted clear of the ground, and opens at least 0.44 m wide (0.35 m per metre of cut, up to 1.2 m). | The PRD: "Full height, base pinned to the ground at your feet. Walk through it." A cut drawn short of the ground still makes a doorway you could walk through. The least width is from round 2, where a 0.93 m cut opened only 0.32 m, less than the figure's hat. |
| **While the knife is drawn the figure stands, faces where the camera looks, and walks but doesn't run.** Holding it is a pose (arm up, a cobalt leaf of a blade in the right hand). | The cut is made on a plane ahead of the figure, so the figure should face it. A run would carry the plane away faster than a stroke can be aimed at it. |
| **On a trackpad, the knife is a held key and a one-finger drag:** hold F and click-drag to cut. A press made with Ctrl held (macOS's right click) is the knife and the cut in one: drag while it's down. The mouse's own scheme is unchanged, and a click-drag without F or Ctrl still looks round. A cut released with both buttons at once still lands. | The PRD's target, an M1 MacBook Air, has a trackpad that can't hold the right button while dragging with the left. F was already the knife's key, so it needs no settings change, and the hint already names it. A two-finger press held and moved was the other choice, but macOS sends a two-finger click as a right click whose drag is easy to lose, and it would make a right-button drag cut on a mouse too. A Ctrl-click lets go of both buttons in one event, so the knife was put away in the same frame the cut was let go and the stroke was dropped; the knife now stays drawn for the frame a stroke ends in. `tools/knife-input.mjs` makes 20 cuts each way through real input and checks that a plain drag still turns the camera before and after. |
| **One hint, once:** 1.8 s into play, "Hold right-click (or F) to draw the knife" (the pad's wording if one is connected), then "Drag to cut, or press Space for a doorway", gone after the first cut and never shown again (local storage). | The PRD has no HUD. With nothing on screen, nobody finds a verb on the right mouse button. |
| **The knife's every-frame work allocates almost nothing.** The scratch points, the update ranges, the lip's outline and the frame it returns are reused, and a plane is copied only when a stroke or a rift keeps it. The loops that run for every point (a rift's lip, the fabric's targets) work their projection and easing out inline (round 3's build did the same for the aim's grid and every thread). The wall rays are cast again only once the figure has moved or turned. A landing still allocates its fabric. | In round 3 of the gate one knife frame cost 5.1 ms (the limit is 3.0), in an idle stretch whose frames cost 0.1 ms; the whole simulation stalled for 9.5 ms in that frame. Over the sessions until then such stalls hit the knife and the rest of the simulation at about the same rate for the time each takes, and the knife was 43% of it. Allocation is where a garbage collection lands. A function call that isn't inlined boxes each number it passes, so with the knife drawn it allocated about 1.4 MB a second for the aim alone (Chrome's sampling heap profiler). After the changes the knife and fabric allocate about a tenth as much with the knife drawn and a sixth while cutting, not counting the new fabric a landing makes. A collection may not be the whole story: in six later sessions logged with Chrome's GC trace, no collection during play paused for more than 1.5 ms inside a frame's work (the longer ones, 3 to 4.3 ms, ran as tasks of their own), and none of those sessions had a frame stall of 3 ms or more outside the knife. The knife now takes 0.09 ms a frame on average, 36% of the simulation's time. |
| **The knife's hot loops are warmed in idle time** after play starts, in 1 to 4 ms slices: six fabrics, windows and doorways, torn off screen and sealed or healed, with the knife drawing each one's lip and an aim at every step. Nothing it draws is shown. | Cold, the first two cuts' landing frames cost the knife 2.6 to 2.7 ms against 0.9 after. Once the aim's and a rift's loops were worked inline (above), the first frames with the knife drawn cost 3.8 to 4.8 ms in one tuning session, until the engine had compiled them. Each new fabric is a new set of closures, and the engine's trace shows it throwing compiled code away when it meets one ("wrong call target"); a landing frame cost 3.6 ms with two fabrics warmed. With six, nine tuning sessions (58,021 frames, WebGPU, WebGL2 and reduced motion) had no knife frame over 1.8 ms, where most earlier sessions had one of 2.0 to 2.6 ms. Warming at load took 120 ms in one task. |
| **Under reduced motion, frames keep coming while the knife is drawn**, though nothing in the aim moves. | Reduced motion draws a frame only when something changes, and a quick cut lands on a key press. Landing on the first frame after the page sat idle cost the knife up to 4.3 ms (on seed 11; round 1's code did the same), against 0.5 to 1.3 ms on a running page, since the processor had wound down. |

## Engine

Each part is built the way later phases need it: one material system for both backends,
every world generated from its seed in a worker, and per-pass GPU timing from the first
frame. The painterly pipeline step by step is in the
[Phase 0 gate report](docs/gates/phase-0.md#the-painterly-pipeline-as-built-prd-p13), and the
brush rules are in [DESIGN.md](DESIGN.md).

**The world** (`src/world/`, run in a Web Worker and, for the tools, in Node):

| Module | What it does |
| --- | --- |
| `recipe.ts` | A recipe is data: every field PRD p.11 lists, plus the shadow colour and grade. Only Lone Tree Meadow is filled in; fields Phase 1 can't draw (water, ambient life, sound) are typed and carried, never faked. |
| `generate.ts` | The one seeded generator: terrain, the footpath, flora maps, points of interest, rocks, walls, seats, the accent, the tree, distant woods, the arrival, and the layout hash. |
| `terrain.ts`, `noise.ts`, `edge.ts` | Heights from layered noise steered by the recipe's terrain type; the world's rounded-square outline and the edge band. |
| `scorer.ts` | The view scorer, which picks the arrival, the idle wide shot, the sit shot and the look test's views. |
| `rng.ts`, `dmath.ts`, `bits.ts` | sfc32 seeded through splitmix32, with named forks; maths from + − × ÷ and `sqrt` only, so every browser builds the same bytes; FNV-1a and half floats. |
| `worker.ts`, `client.ts`, `grid.ts`, `types.ts` | The worker, the main thread's promise API over it, the bilinear samplers, and the world's data types. |

**The painting** (`src/engine/`) and **the player** (`src/play/`):

| Module | What it does |
| --- | --- |
| `engine/paint.ts` | The shared painterly lighting, in TSL: three soft diffuse bands, the recipe's shadow colour multiplied into albedo, cast and cloud shadows, back-light through foliage, aerial haze. |
| `engine/terrain.ts` | The ground: a camera-centred geometry clipmap over the generated grids out to about 10 km, with triplanar brush strokes, the path, and the edge's pencil and bare canvas. |
| `engine/grass.ts`, `engine/flowers.ts` | Tall grass and wildflowers as camera-centred rings over the generator's flora map, thinned by a blue-noise threshold. Flowers are culled on the GPU each frame. |
| `engine/tree.ts`, `engine/woods.ts` | The huge tree (smooth limb chains, leaf-dab clumps) and the distant woods of the horizon band. |
| `engine/props.ts`, `engine/character.ts` | Rocks painted in planes, walls, the gate, the bench and the accent; the walker, one skinned low-poly figure animated in code. |
| `engine/sky.ts` | The painted dome and cumulus cards with normals baked from about 100 spheres each. |
| `engine/sunshadow.ts`, `engine/shadow.ts` | Real sun shadow maps for everything near the player that moves or stands; the tree's analytic shadow. |
| `engine/textures.ts` | Every brush stroke, dab, weave and paper grain, drawn procedurally with canvas 2D. |
| `engine/post.ts` | The post chain: structure tensor, anisotropic Kuwahara, stroke directions per brush cell, strokes, relief, grade, vignette, grain. |
| `engine/perf.ts` | Per-pass GPU timing for `?perf=1` and the bench. |
| `play/input.ts`, `play/player.ts` | Keyboard, mouse and gamepad into one intent a frame; the player's fixed steps, sitting and the idle wide shot. |
| `play/walker.ts`, `play/physics.ts` | Movement on Rapier: speeds, the hop, slopes, slides and the edge's curve back. |
| `play/rig.ts` | The third-person camera and its composed shots. |
| `switches.ts`, `main.ts` | The URL switches, and the renderer, loop, handover and fallbacks. |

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
- **The tree's shadow is analytic; everything else casts through a shadow map.** The tree
  stands still and its canopy is a density, not a surface, so its clumps and wood stay soft
  spheres and capsules, with the ground under it baked once. The walker, rocks, walls and
  props cast through a real sun shadow map that follows the camera (`sunshadow.ts`), with a
  painted edge before the brush.
- **Flowers are culled by a compute pass and drawn with one indirect draw on WebGPU.**
  The meadow holds millions, so each frame considers only 81,920 candidates in
  camera-centred rings whose cells double in size outward, each a pure function of its
  world cell, so nothing swims. WebGL2 has no compute, so there the same keep rule runs in
  the vertex stage and culled flowers collapse before rasterisation.
- **Grass and flowers are thinned by blue noise.** Each sits at a random point in its own
  cell, and a cell keeps it when a 64×64 void-and-cluster threshold (Ulichney 1993, built
  in 16 ms at startup) falls under the flora map's density. White noise there clumped the
  survivors and left bald gaps wherever the meadow thinned; blue noise spreads them the
  way a painter would, at the same counts. The worker's density maps decide how much; the
  blue noise only decides which cell, so the layout hash doesn't see it.
- **On WebGL2 the sky draws inside the world pass.** Every render into the multisampled
  scene target ends in a resolve, so a separate sky pass made ANGLE store, resolve and
  reload the whole target: about 0.8 ms of the sky's 1.2 ms.
- **The canvas is opaque, and the scene is multisampled in its own target.** The painterly
  frame renders into a 4× multisampled target, so the canvas itself needs no antialiasing.
  Only the control, which draws straight to the canvas as stock three.js, asks for it. An
  opaque canvas keeps the page from showing through alpha-to-coverage edges.
- **The ground is triplanar, though this meadow barely shows it.** Measured, it changes the
  Phase 0 views by at most 1/255. Seen up close from the walking camera in Phase 1 it shows
  no stretching, seams or tiling, because the steepest generated ground is 13.7–16.4° on
  seeds 1 to 3 and the top projection carries almost all the weight. Steeper recipes arrive
  in Phase 4; recheck there.
- **Portrait screens widen the view instead of cropping it.** The field of view keeps at
  least 28 degrees across (up to 60 degrees tall), so a phone held upright still shows the
  figure and what it walks toward. The still fallback has a tall version below a 4:5 aspect
  for the same reason.
- **Rendering stops when the tab is hidden or the canvas is off-screen**
  (`visibilitychange` and an IntersectionObserver).
- **`?capture=1` uses seed 20251204 unless `&seed=` is given,** so every capture and gate
  image repeats exactly.
- **The og image is the arrival view,** rendered by the engine, never a reference.
- **WebGL2 passes are timed by fence-amortizing, not timer queries.** On ANGLE-Metal in
  Chrome the timer queries read cumulative times, so each pass is repeated between two GPU
  waits instead. The gate report has the details.

### Found by rendering

Each of these was found by looking at a frame or measuring one, not by the type checker:

Phase 1:

- The generated meadow was 38.0% empty views by `tools/view-coverage.mjs`, and rendered
  empty spots showed bald "golf-green" patches; [Filling a kilometre of
  meadow](#filling-a-kilometre-of-meadow-phase-1) has what changed (15.2%).
- The engine ignored the recipe's cloud cover, so 15–47% of the ground was in cloud shade
  depending on the seed, and large flat dark areas read as empty.
- One 1397 ms main-thread task at the handover: every wall stone was a cloned mesh. Now
  instances, and the longest task is about 120 ms.
- Standing with its back to the trunk, the follow camera closed in to 0.67 m and the shirt
  filled the frame. It now swings round the trunk and keeps 23 m.
- The first tree-foot sit shot looked at the sitter through the trunk.
- Under reduced motion frames never stopped: Rapier's slope creep woke the loop about once a
  second. The walker now sleeps at rest.
- The reduced-motion sit shot showed a hard seam a third of the way up the trunk, where its
  two segments met. Each limb chain is now one smooth tube.
- A quick W tap while sitting was missed: keydown and keyup both landed between two frames.
- The gate's first round ([round-1/RESULT.md](docs/gates/phase-1/round-1/RESULT.md)) failed on
  three frames that a majority of judges flagged, and each traced to a cause in the game:
  - The camera looked 41° down on a figure in front of a low wall (899f00): its sightlines
    started at the figure's middle. They now start at its chin, and a rise is capped at 20°
    before the camera swings round.
  - The figure seemed to stand inside a wall's end (9d242d). It was 1.4 m clear of it, but the
    wall ran downhill toward the camera and ended at the figure's side as a 0.84 m stump, so its
    base showed lower on screen than the feet. Walls now tumble at every end, stepping down over
    their last two points to a low heap; their colliders step down with the stones.
  - Shaded grass went to one flat dark tone, and a tree's shadow across the foreground read as
    a black band (8f65f4, and the round's one automated failure, a flat region). Shaded blades
    now keep their strokes and their light-to-dark ramp.
  - Two judges saw the figure hang above a bench (10cad3): the Space press that stood it up
    also hopped it off the seat.
- Phase 1's 390 captures put the figure at the edge of every composed shot (0.95 across on
  arrival, 0.13 seated), which led to tall frames turning the shot toward the figure.
- The still fallback and the og image still showed Phase 0's engine (the smooth boulder,
  the old figure) after the look fixes. `tools/stills.mjs` renders them again. A portrait
  frame of the arrival view cut the tree off at its edge, so the tall still is the walk up
  to the tree instead, and the alt texts no longer describe a rucksack and a boulder that
  aren't in the frame.

Phase 0:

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
  led the sunlit trunk's (0.098). Phase 1's look fix 5 stood it upright in full sun: 0.219
  against 0.099 ([look-fixes.md](docs/gates/phase-1/look-fixes.md)).

## Performance budget

The PRD's budgets are for an M1 MacBook Air at 60 fps: terrain, foliage and flowers 6 ms;
water and sky 2 ms; post 3 ms; simulation, physics and logic 1 ms. Development runs on an
M3 Pro.

**Per-pass GPU time is read with the GPU's clock held up.**
- At 60 fps this scene keeps the M3 Pro's GPU about a third busy, so it clocks down, and
  every pass takes about twice as long as at full clock.
- The ×2.7 ratio below compares the two GPUs at full clock, and an M1 Air would raise its
  clock when the work needed it.
- So both the bench and the live `?perf=1` overlay time passes at full clock: the bench by
  keeping the GPU saturated, and the overlay by drawing each frame six times. Three draws
  held the clock standing still, but sagged while walking. At six they agree within 0.1 ms
  standing, and while walking within 0.004 ms on the whole frame and 3% on the scene line
  ([evidence](docs/gates/phase-1/perf-overlay.md#while-walking)).
- Decision: **six draws a frame under `?perf=1`.** The walks are this phase's speed
  evidence, and a readout that sags with the clock would charge the scene for the
  governor's choice.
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

Every line fits on both backends. WebGL2's post at DPR 2 was the tight one, because its
Kuwahara pass measured bimodal from run to run. Phase 1 reran it before changing anything:
the slow cluster didn't come back on either build, and the one slow Phase 0 run came with
the load rising, so GRID stays 3 ([look-fixes.md, item 11](docs/gates/phase-1/look-fixes.md#item-11-the-bimodal-kuwahara-on-webgl2)).

**Phase 1 results, while walking:** each gate seed's 10-minute walk at 1440×900. Each cell
is median / p95 over the walk, taking the median of the 3 seeds, in ms on this Mac →
scaled to an M1 Air.
- GPU lines scale × 2.7.
- The simulation is CPU work and scales × 1.30: Geekbench 7 single-core, the M3 Pro at 2804
  against the M1 Air's 2165 (browser.geekbench.com/mac-benchmarks, read 5 Dec 2026).
- Bold means over budget once scaled.
- The method, the per-pass tables and the diagnostics are in the
  [gate report](docs/gates/phase-1.md#performance-while-walking).

| Budget line | Budget (M1 Air) | WebGPU DPR 1 | WebGPU DPR 2 | WebGL2 DPR 1 | WebGL2 DPR 2 |
| --- | --- | --- | --- | --- | --- |
| Terrain, foliage and flowers | 6 | 2.08 / 2.58 → 5.62 / **6.96** | 2.09 / 2.61 → 5.64 / **7.04** | 3.72 / 4.08 → **10.04** / **11.02** (with sky) | 3.69 / 4.07 → **9.95** / **10.98** (with sky) |
| Water and sky | 2 | 0.42 / 0.49 → 1.13 / 1.33 | 0.41 / 0.49 → 1.12 / 1.32 | 0.01 / 0.08 → 0.01 / 0.22 | 0.00 / 0.07 → 0.01 / 0.20 |
| Post | 3 | 0.76 / 0.85 → 2.05 / 2.30 | 0.75 / 0.84 → 2.02 / 2.26 | 1.01 / 1.47 → 2.73 / **3.97** | 1.00 / 1.70 → 2.69 / **4.60** |
| Simulation, physics and logic | 1 | 0.50 / 0.80 → 0.65 / **1.04** | 0.50 / 0.80 → 0.65 / **1.04** | 0.30 / 0.70 → 0.39 / 0.91 | 0.30 / 0.70 → 0.39 / 0.91 |

**What the walks found:**
- **Frames:** every walk held 16.7 ms frames. WebGL2 dropped 3 frames in 216,548, each one
  missed vsync; WebGPU dropped none.
- **WebGPU's scene p95** is mostly the field walls near the camera. Within 90 m they draw
  80-face pebbles, and draw them again, unculled, into the shadow map.
- **WebGL2's scene line** is over at the median. Its flowers have no cull there, and it
  scales to between 6.9 and 10 ms depending on how much of it is CPU work in Chrome's GPU
  process. Its whole frame still scales to 13.6 ms, inside 60 fps.
- **WebGL2's post p95** comes from timing each pass alone; the whole frame doesn't follow it.
- **The simulation's p95** sits on its 1 ms line, within the timer's 0.1 ms step.
- **Generation** takes about 740 ms in the worker, so about 0.96 s on an M1 Air, against
  Phase 3's 5 s.

Each finding has a fix listed for before Phase 2
([items 6 and 7](docs/gates/phase-1.md#before-phase-2)).

**Since the fixes (before Phase 2, item 7)**, measured at the walks' slowest poses with
`tools/world-attrib.mjs`:
- **Field walls** draw 80-face pebbles only in 32 m cells within 30 m of the camera, and
  20-face pebbles beyond. Their shadow comes from the 20-face cells, culled against the
  sun. WebGPU's scene goes from 2.51 to 2.07 ms there, or 6.78 → 5.58 scaled, now inside 6.
  The walls' shadow cost falls from 0.43 to 0.02 ms.
- **WebGL2's flowers** are culled on the CPU in 16×16-cell chunks and drawn as indexed
  quads: 0.38 → 0.02 ms. Its frame goes from 4.81 to 3.99 ms (80 → 44 draws). Its scene
  line still scales to about 7.7 ms; what is left is the terrain and grass fill.
- **The dropped WebGL2 frame** during the orbit is headless Chrome's own scheduling: a CDP
  trace shows the page idle (1.7 ms of work in the 34 ms gap, no GC) while the browser's
  compositor took the begin-frame.

**Phase 2's walks** (the round 5 gate build, bundle `main-t-nRBkVk.js`, served by
`vite preview`; 6 Dec 2026, 16:30 to 17:31 EST). Phase 1's three seeds, 10 minutes each at
DPR 1 (`tools/walk.mjs`), on WebGPU and then WebGL2. The Mac was on a 20 W adapter, the
battery read 22% to 25% and charging, the 1-minute load was 2.8 to 5.8, and no stray
Chrome was running. The knife is put away on these walks, but its idle update still runs
each frame.

| Line | WebGPU | WebGL2 | Phase 1 (WebGPU, WebGL2) |
| --- | --- | --- | --- |
| Simulation, physics and logic: median / p95 | 0.5 / 0.7 → 0.65 / 0.91 | 0.4 / 0.7 → 0.52 / 0.91 | 0.65 / **1.04**, 0.39 / 0.91 |
| Frames: median / max, dropped | 16.7 / 16.8, 0 in 108,275 | 16.7 / 50, 2 in 108,272 | 0 dropped; 3 in 216,548 |

- **The simulation's p95 is now under its 1 ms line on both backends, with about 9% to
  spare.** It falls on the timer's 0.1 ms step: 5 to 9% of frames take 0.7 ms or more,
  so the true p95 is a little under 0.7.
- **On WebGPU the median is unchanged and the p95 is down from 0.8.** The fixes were:
  - a pad is polled only once one has been seen;
  - the camera rig's sweep start is cached per update;
  - poses with zero weight are skipped.
- **The p95 is set by the 2 to 5% of frames that run two physics steps,** along with
  walking itself. Moving frames with one step have a median of 0.5 and a p95 of 0.6;
  frames with two steps reach 0.8.
- **It isn't yet "well under" the line, and that is the known risk Phase 3 starts on.**
  The pre-registered budget was the simulation, the fabric included, inside 1 ms once
  scaled. 0.91 meets it, with about 9% headroom. The knife's own cost comes on top while
  cutting: 0.2 ms at p99 in the gate's sessions. Phase 3 will start by making room in the
  simulation before the portals add to it.
- **WebGL2 dropped two frames,** one of 33 ms and one of 50 ms, on two of its three walks,
  as Phase 1's walks did.

## Licences and names

- [CREDITS.md](CREDITS.md) lists every outside source, method and paper.
- [REAL_NAMES.md](REAL_NAMES.md) lists every real person, place, brand or work named in the
  code, copy or docs, for review.
- The PRD and the reference images are not in this repository and are never deployed.
