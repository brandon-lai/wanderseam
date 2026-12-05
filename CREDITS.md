# Credits

Every outside source, method and paper used by Wanderseam. All textures, brushes, models,
clouds and colours are generated in code for this project; no outside image or model asset
is used. Any future outside asset must be CC0 and listed here.

## Software

| What | Licence | Use |
| --- | --- | --- |
| [three.js](https://threejs.org) 0.187.0 | MIT | WebGPURenderer, TSL node materials, WebGL2 fallback, OrbitControls |
| [Vite](https://vite.dev) 8.4.1 | MIT | Dev server and build |
| [TypeScript](https://www.typescriptlang.org) 7.0.2 | Apache-2.0 | Type checking |
| [culori](https://culorijs.org) 4.0.2 | MIT | OKLCH palette generation and contrast in `tools/palette.mjs` (build-time only) |
| [sharp](https://sharp.pixelplumbing.com) 0.35.6 | Apache-2.0 | Image resizing and JPEG encoding in the capture tools (build-time only) |

## Fonts

| What | Licence | Use |
| --- | --- | --- |
| Alegreya Sans, by Juan Pablo del Peral (Huerta Tipográfica), via Fontsource | SIL Open Font License 1.1 | Page text; self-hosted WOFF2, licence text in `public/fonts/OFL.txt` |

## Methods and papers

- **Anisotropic Kuwahara filter.** Jan Eric Kyprianidis, Henry Kang, Jürgen Döllner,
  "Image and Video Abstraction by Anisotropic Kuwahara Filtering", Computer Graphics Forum
  28(7), Pacific Graphics 2009. The structure tensor, its smoothing, and the elliptical
  sector filter follow this paper.
- **Polynomial sector weights.** Jan Eric Kyprianidis, Amir Semmo, Henry Kang, Jürgen
  Döllner, "Anisotropic Kuwahara Filtering with Polynomial Weighting Functions", EG UK Theory
  and Practice of Computer Graphics 2010. The sector weighting avoids per-sector textures.
- **Generalized Kuwahara.** Giuseppe Papari, Nicolai Petkov, Patrizio Campisi, "Artistic
  Edge and Corner Enhancing Smoothing", IEEE Transactions on Image Processing 16(10), 2007.
  The overlapping, smoothly weighted sectors and the sharpness exponent come from this
  paper.
- **The original Kuwahara filter.** Michiyoshi Kuwahara and others, "Processing of
  RI-angiocardiographic images", Digital Processing of Biomedical Images, 1976.
- **OKLab and OKLCH.** Björn Ottosson, "A perceptual color space for image processing",
  2020. All palette ramps are built in OKLCH.
- **sfc32 and splitmix32** pseudo-random generators: public-domain algorithms (sfc32 from
  Chris Doty-Humphrey's PractRand; splitmix from Steele, Lea and Flood, "Fast Splittable
  Pseudorandom Number Generators", OOPSLA 2014).
- **HTML5 "Tearable Cloth" demo** by dissimulate on CodePen (codepen.io/dissimulate/pen/KrAwx),
  MIT, 2013. The PRD models the knife's thread fabric on it. It is used from Phase 2; when it
  is, its copyright notice will be kept with the adapted code.

## Benchmarks cited

- Geekbench Metal GPU benchmark chart, Primate Labs, browser.geekbench.com/metal-benchmarks,
  fetched 4 Dec 2026, for the M1 to M3 Pro speed ratio in the README.
