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
| 0 · Look test | One static Lone Tree Meadow scene with an orbit camera | Screenshot sits beside the references without standing out | **this build** |
| 1 · Walkable world | Character, camera, recipe system, generator, world edges | 10 minutes walking 3 seeds with no ugly or empty spot | not started |
| 2 · The knife | Thread fabric, cut, tear and heal; the rift shows a flat colour | Cutting still feels good after 20 cuts in a row | not started |
| 3 · Portals | Next-world warm-up, portal render, crossing and world swap | 50 crossings with no visible hitch or clipping | not started |
| 4 · Content | Nine recipes, audio, postcards, world codes and links | A play test with five friends who get no instructions | not started |
| 5 · Mobile and polish | Touch controls, phone performance, final tuning passes | 30 fps on recent phones with a rift open | not started |

Phase 0 is what is live: a single painted meadow you can orbit with the mouse or a finger.
There is nothing to play yet.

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
```

Node 22.12 or newer. Every dependency is pinned to an exact version.

### URL switches

All are harmless in production.

| Switch | Effect |
| --- | --- |
| `?capture=1` | Fixed seed, frozen frame (no wind, no cloud drift), camera pose from `&view=N` (0 to 3). Screenshots repeat exactly. |
| `&view=N` | Camera pose: 0 arrival, 1 from the shade side against the light, 2 low among the flowers, 3 wide from up the slope. Also works without `capture`. |
| `?gl=2` | Forces the WebGL2 backend. |
| `?perf=1` | Overlay with frame time, per-pass GPU timings (timestamp queries where available), backend name and resolution scale. Also on `window.__ws.perf`. |
| `&brush=B` | Brush strength from 0 (gouache) to 1 (impasto). Lone Tree Meadow is 1. |
| `&painterly=0` | The gate's control: plain lit three.js, no painterly pipeline. |
| `&seed=N` | Seed for the one random generator. |
| `&scale=S` | Overrides the internal resolution scale (0.25 to 1). |
| `&still=1` | Shows the still fallback as if no GPU backend were available. |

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
  and no secrets.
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

## Engine

Phase 0 decisions are recorded here as the engine is built.

## Performance budget

The PRD's budgets are for an M1 MacBook Air at 60 fps: terrain, foliage and flowers 6 ms;
water and sky 2 ms; post 3 ms. Development runs on an M3 Pro.

- **Assumed speed ratio: 2.7×** (M3 Pro over M1). Source: the Geekbench Metal GPU chart at
  browser.geekbench.com/metal-benchmarks, fetched 4 Dec 2026: Apple M3 Pro 72,461 and Apple
  M1 27,067, a ratio of 2.68. It's conservative for this Mac, because the chart averages the
  14-core and 18-core M3 Pro (this one has 14 cores) against the 7-core and 8-core M1.
- **Targets on this Mac:** scene 6 / 2.7 = 2.22 ms, sky 2 / 2.7 = 0.74 ms, post
  3 / 2.7 = 1.11 ms, measured per pass at the real drawing-buffer size.

## Licences and names

- [CREDITS.md](CREDITS.md) lists every outside source, method and paper.
- [REAL_NAMES.md](REAL_NAMES.md) lists every real person, place, brand or work named in the
  code, copy or docs, for review.
- The PRD and the reference images are not in this repository and are never deployed.
