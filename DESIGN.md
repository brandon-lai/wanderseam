---
version: alpha
name: Wanderseam
description: >-
  A quiet painterly 3D browser game. The page is a canvas for the world; the
  interface recedes. Palette, brush rules and shadow colours for every recipe
  are decided here, from the PRD's own words, never sampled from the mood board.
colors:
  primary: "#fd7d5a"
  on-primary: "#101f66"
  primary-text: "#ffcbbd"
  surface: "#192b81"
  surface-raised: "#273ea1"
  text: "#faf6ea"
  text-muted: "#ded8c9"
  focus: "#ede8db"
  ultramarine-50: "#f2f6ff"
  ultramarine-100: "#e1e8f9"
  ultramarine-200: "#cfd9f1"
  ultramarine-300: "#b1c0e7"
  ultramarine-400: "#90a6e0"
  ultramarine-500: "#6f8bd9"
  ultramarine-600: "#516fcd"
  ultramarine-700: "#3955bb"
  ultramarine-800: "#273ea1"
  ultramarine-900: "#192b81"
  ultramarine-950: "#101f66"
  cobalt-50: "#eff7ff"
  cobalt-100: "#d8ebff"
  cobalt-200: "#bedcfc"
  cobalt-300: "#9ac5f2"
  cobalt-400: "#73ade7"
  cobalt-500: "#4c93d8"
  cobalt-600: "#2b79c2"
  cobalt-700: "#1262a5"
  cobalt-800: "#084d84"
  cobalt-900: "#083963"
  cobalt-950: "#082b4a"
  sap-50: "#eefcd7"
  sap-100: "#dff1c1"
  sap-200: "#cde3a7"
  sap-300: "#b2cd7d"
  sap-400: "#96b64f"
  sap-500: "#7c9d21"
  sap-600: "#658300"
  sap-700: "#526a00"
  sap-800: "#3f5300"
  sap-900: "#2f3e0a"
  sap-950: "#242e0c"
  emerald-50: "#e7fcef"
  emerald-100: "#d4f1e0"
  emerald-200: "#bee3ce"
  emerald-300: "#98d0b1"
  emerald-400: "#6dbb92"
  emerald-500: "#3ea575"
  emerald-600: "#008c5b"
  emerald-700: "#00724a"
  emerald-800: "#005a39"
  emerald-900: "#004329"
  emerald-950: "#00331e"
  ochre-50: "#fff4e6"
  ochre-100: "#ffe4c1"
  ochre-200: "#f9d19d"
  ochre-300: "#e9b773"
  ochre-400: "#d49c49"
  ochre-500: "#bb8124"
  ochre-600: "#9e6a0e"
  ochre-700: "#805610"
  ochre-800: "#624416"
  ochre-900: "#473317"
  ochre-950: "#342714"
  cream-50: "#faf6ea"
  cream-100: "#ede8db"
  cream-200: "#ded8c9"
  cream-300: "#c8c1ae"
  cream-400: "#afa793"
  cream-500: "#958e7b"
  cream-600: "#7c7665"
  cream-700: "#646053"
  cream-800: "#4e4b42"
  cream-900: "#393732"
  cream-950: "#2b2926"
  vermilion-50: "#fff3ef"
  vermilion-100: "#ffe1d9"
  vermilion-200: "#ffcbbd"
  vermilion-300: "#ffa78f"
  vermilion-400: "#fd7d5a"
  vermilion-500: "#e95932"
  vermilion-600: "#cc3c0c"
  vermilion-700: "#a92d00"
  vermilion-800: "#862201"
  vermilion-900: "#621c08"
  vermilion-950: "#49170a"
  shadow-moonlit-lake: "#263366"
  shadow-daisy-stream: "#6fa8bb"
  shadow-lotus-pond: "#639bb4"
  shadow-lone-tree-meadow: "#69a6bb"
  shadow-hydrangea-coast: "#6886bd"
  shadow-afternoon-shade: "#5f9899"
  shadow-country-halt: "#76a9c7"
  shadow-red-canoe-lake: "#5b8ea5"
  shadow-iris-marsh: "#336163"
typography:
  display:
    fontFamily: Alegreya Sans
    fontSize: 40px
    fontWeight: 500
    lineHeight: 1.1
    letterSpacing: -0.01em
  title:
    fontFamily: Alegreya Sans
    fontSize: 24px
    fontWeight: 500
    lineHeight: 1.2
  body:
    fontFamily: Alegreya Sans
    fontSize: 18px
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: Alegreya Sans
    fontSize: 15px
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: 0.01em
  world-name:
    fontFamily: Alegreya Sans SC
    fontSize: 22px
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: 0.04em
    fontFeature: "'kern' 1, 'liga' 1"
rounded:
  none: 0px
  paper: 2px
  control: 10px
  sheet: 18px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 40px
  xxl: 64px
components:
  page:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
  still-caption:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.sheet}"
    padding: "{spacing.md}"
  not-found-link:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "{spacing.sm}"
---

# Wanderseam design

## Overview

**Mode: Experience.** The world is the artifact and the interface recedes. Through Phase 3
there is no interface at all while you play: no HUD, no buttons, no text over the painting.
Phase 4 adds a small native `<dialog>` for postcards, the journal and settings, and nothing
else.

**What it is.** A quiet 3D browser game: you walk a small figure through hand-painted
worlds, cut a doorway in the air with a knife, and step through into the next world with no
loading screen.

**Scene sentence.** One person, alone, on a laptop in the evening or a phone on a quiet break,
lights low, wanting ten minutes somewhere else. The canvas is bright daylight, so the page
around it is the deep ultramarine of the sky's zenith, never white: the frame recedes and
the painting carries the light.

**The world.** Oil and gouache landscape painting, seen as a physical object: a stretched,
primed canvas with visible weave, short loaded brush strokes that catch the light (impasto),
or flat opaque gouache shapes with soft paper tooth. Other worlds were weighed and rejected:
a picture-book page (too illustrative, invites outlines), a stained-glass window (hard
outlines), a diorama (miniature, toy-like), a woven tapestry (kept for the thread fabric of
the knife in Phase 2, not for the world). Paint carries the mechanism: you cut through a
painted canvas and see another painting behind it.

**Signature.** At launch, the cut: the air tears like woven thread and the next world shows
through, live. For Phase 0, which has no cut yet, the signature is that any frame can be
paused and hung on a wall: short directional strokes whose relief catches the light, and
shadows that are blue-green paint rather than darkness.

**Mirror test.** A neighbouring "cozy painterly exploration" PRD lands on pastel skies,
a cream paper page, a serif title and copied studio backgrounds. This design changes three
of those on purpose: the page is deep ultramarine, the face is a humanist sans (Alegreya
Sans, no serif), and the look is built from the PRD's own rules (stepped light, coloured
shadows, Kuwahara strokes, canvas grain), never from the mood board.

### Painterly rules (all phases)

These come from PRD pages 5, 6 and 13, and they win over anything below.

1. **No pure black, no grey shadows.** Every shadow is the recipe's shadow colour multiplied
   into the surface colour. The final grade lifts the floor so that no pixel's channel sum
   falls under 24 of 765 (on the 0-255 scale), and the darkest pixels keep the recipe's
   shadow hue. Verified from pixel statistics on captures, not by eye
   (`tools/pixel-stats.mjs`). In Phase 0, every painterly capture's darkest pixel sums to
   91 to 130, with no pixel under 24 and none pure black, and the darkest 0.1% sit at OKLCH
   hue 166 to 178 with chroma about 0.06: deep blue-green, not grey. The plain three.js
   control falls to 11 ([gate report](docs/gates/phase-0.md)).
2. **No hard outlines.** Edges come only from value and hue contrast and from stroke ends.
   No edge-detect or ink pass is ever added.
3. **Exactly one warm accent per world**, placed near a point of interest. Nothing else in
   the frame may reach the accent's chroma at warm hues (hue 20 to 70): flowers stay
   cream-white, pale cobalt and pale sap; wood stays at ochre chroma 0.12 or below.
4. **One brush-strength setting per world**, from 0 (gouache) to 1 (impasto).
5. **The figure** is about 1/10 of the frame's height in arrival views, seen from behind.
6. **Arrival views are composed:** foreground framing, a clear midground subject, a far
   horizon, and a large sculpted cumulus.
7. **Original only.** Palette from the PRD's words; every brush, dab, texture, model and
   cloud is generated in code. Nothing is sampled, traced, projected or fitted from the
   references. No studio is named.

### Brush rules

Brush strength `b` sets the whole post chain, so both painting families come from one
renderer. Sizes are in pixels at a 900 px frame height and scale with the frame.

| Parameter | Gouache (b = 0) | Impasto (b = 1) | Rule |
| --- | --- | --- | --- |
| Kuwahara radius | 2.5 px | 7 px | linear in b |
| Kuwahara sharpness (q) | 8 | 10 | sector weighting exponent |
| Anisotropy (alpha) | 1 | 1 | strokes follow local structure |
| Stroke relief (emboss) | 0 | 1.2, its shading clamped to ±14% | lit from the upper left: a ridge where the paint brightens, plus the stroke texture's own ridges |
| Stroke texture | 0.3 | 1 | times a stroke contrast of 0.16; streaks along each brush cell's direction |
| Surface grain | paper tooth, ±0.025 | canvas weave, ±0.045 | applied after the filter, at scene resolution, fixed to the frame |
| Vignette | 0.12 | 0.16 | tinted toward the shadow colour, never black |

Stroke direction, before post: sky strokes run with the cloud contours and near-horizontal
in clear sky; ground strokes follow the slope's fall line and lie horizontal on flats; leaf
masses use round dabs; grass uses upward tapered strokes; water (Phase 3+) uses horizontal
strokes broken by glitter.

Lighting, every surface: soft stepped diffuse in three bands (shadow, half-light, light)
with smoothed band edges, cast shadows from the analytic occluders, then
`albedo × mix(shadowColour, sunColour, light)` and aerial haze toward the recipe's horizon
colour. Foliage normals bend outward from each clump's centre.

### Recipes

Every recipe fixes its moment, shadow colour, sun colour, accent and brush. Phase 0 builds
Lone Tree Meadow only; the other eight are decided here so later phases inherit one system.

| Recipe | Moment | Shadow colour | Sun colour | Sky (zenith to horizon) | Accent | Brush |
| --- | --- | --- | --- | --- | --- | --- |
| Moonlit Lake | Night, full moon | `shadow-moonlit-lake` | cream-100 at 0.35 | ultramarine-950 to cobalt-800 | warm lantern on the rowboat, ochre-300 | 1 |
| Daisy Stream | Midday | `shadow-daisy-stream` | ochre-50 | cobalt-500 to cobalt-100 | orange-red rowboat, vermilion-500 | 0.5 |
| Lotus Pond | Midday | `shadow-lotus-pond` | ochre-50 | cobalt-500 to cobalt-100 | koi, vermilion-400 | 0 |
| Lone Tree Meadow | Late morning | `shadow-lone-tree-meadow` | ochre-50 | ultramarine-600 to cobalt-100 | vermilion rucksack against the trunk, vermilion-500 | 1 |
| Hydrangea Coast | Afternoon | `shadow-hydrangea-coast` | ochre-100 | cobalt-600 to cream-50 | vermilion postbox on the path | 1 |
| Afternoon Shade | Afternoon | `shadow-afternoon-shade` | ochre-100 | cobalt-400 to cream-100 | red-orange blanket in the shade | 0 |
| Country Halt | Midday | `shadow-country-halt` | ochre-50 | cobalt-500 to cobalt-50 | red bicycle at the shelter | 0 |
| Red Canoe Lake | Morning | `shadow-red-canoe-lake` | ochre-50 | cobalt-600 to cobalt-100 | the red canoe, vermilion-600 | 1 |
| Iris Marsh | Dusk, green sky | `shadow-iris-marsh` | ochre-200 at 0.7 | emerald-700 to sap-100 | paper lantern on the boardwalk, vermilion-400 | 0 |

Each shadow colour is the colour that cream-50 takes in that recipe's shade. All nine are
blue, blue-green or teal (OKLCH hue 198 to 270, chroma 0.05 to 0.09); none is grey. Their
OKLCH specs live in `tools/palette.mjs`.

## Colors

Seven ramps, each one hue angle with chroma peaking mid-ramp, generated in OKLCH by
`tools/palette.mjs` (culori) from the PRD's words: ultramarine and cobalt blues, sap and
emerald greens, cream-white highlights, warm ochre for wood, and vermilion for the one warm
accent. Primitives are named by hue and step; the page uses only the semantic tokens.

- **Surface (ultramarine-900):** the page behind and around the canvas, the zenith at dusk.
- **Text (cream-50) and text-muted (cream-200):** the tinted neutral; never pure white.
- **Primary (vermilion-400) with on-primary (ultramarine-950):** the interface accent, used
  once per screen at most (the 404's way home). The fill step was chosen because its text
  measures 5.86:1; vermilion-500 measured 3.49:1 with ultramarine-900 and failed. The world's
  own accent (the rucksack) is vermilion-500, which is paint, not text.
- **Shadow colours:** one per recipe, listed above.

In the engine the same ramps are linear-sRGB constants (`src/palette.gen.ts`). Lone Tree
Meadow uses sap-300 to sap-600 for lit grass, emerald-500 to emerald-800 for foliage and
grass in shade, ochre-300 to ochre-600 for the trunk and straw, cream-50 for cloud tops and
the shirt, cobalt-100 to cobalt-400 for haze and distant hills, ultramarine-600 for the
zenith and ultramarine-900 for the trousers, and vermilion-500 only for the rucksack.

Computed pairs: text on surface 11.41:1, text-muted on surface 8.67:1, primary-text on
surface 8.53:1, on-primary on primary 5.86:1 (the lowest; target 4.5:1).

Measured on the rendered pages with `contrast.mjs` (`/?still=1` and `/404.html`, at 1440
and 390 wide): 0 failing pairs. The lowest is 5.85:1, on-primary on primary, the 404's
"Back to the meadow" link. Two surfaces the tool can't composite were computed by hand: the
still's caption on its 92% sheet is at worst 9.16:1, even over a white sky. On the 404, the
underdrawing passes under text only on landscape phones (844×390 and 667×375 of 14 sizes
checked), and only its faint strokes (30% alpha), where the muted text measures 4.65:1.

The linter reports every ramp step as an orphaned token. That is expected: the ramps are
primitives the engine reads from `src/palette.gen.ts`, and components only reference the
semantic tokens.

## Typography

One family, Alegreya Sans (OFL), self-hosted as Latin-subset WOFF2 with only the weights in
use. Its calligraphic, humanist strokes sit with brushwork without imitating it.
Alegreya Sans SC is reserved for world names on postcards in Phase 4. The display size is
fluid on screen: `min(40px, 6vw + 12px)`, recorded here at its maximum. Text never appears
over the painting while you play.

## Layout

Full bleed. The canvas fills the viewport with `100dvh`; no scroll. The still fallback uses
the same frame with `object-fit: cover` and one line of copy in a caption sheet anchored to
the bottom-left inside a 24px safe margin and `env(safe-area-inset-*)`. Text measure is
capped at 60ch.

## Elevation & Depth

No drop shadows over the painting. A caption sits on an opaque surface sheet at 92% with a
1px inner ring of cream at 10%, over a transparent border, so it reads as paper laid on the
canvas rather than a glowing card.

## Shapes

Painted edges are soft; interface edges are quiet. Captions and dialogs use an 18px radius;
controls inside them 10px (outer radius = inner radius + padding). Postcards (Phase 4) use a
2px paper radius with a thin cream border.

## Components

- **Canvas.** The only element while you play. `aria-label` describes the scene.
- **Still fallback.** With neither WebGPU nor WebGL2, an engine-rendered still of the scene
  fills the frame with one caption line.
- **Not found.** Bare canvas weave with a pencil-blue underdrawing of hills (the world's
  edge, per the PRD), a title, one line, and one vermilion link home. 44px hit target,
  instant focus ring in cream-100, press scale 0.96 under `prefers-reduced-motion:
  no-preference`.
- **Phase 4 (decided now, built then):** postcard sheet and journal grid in native
  `<dialog>`, settings in a popover, all on surface and surface-raised.

## Do's and Don'ts

- Do keep every shadow coloured and every frame free of pure black.
- Do keep exactly one warm accent per world.
- Do pause rendering when the tab is hidden or the canvas is off-screen.
- Don't add outlines, glows, gradient text, emoji or a HUD.
- Don't add loading screens, spinners or fades to black between worlds.
- Don't sample, trace or project anything from the reference images, and don't name the
  studio they lean toward.
