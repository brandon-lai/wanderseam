import { createNoise2, fbm, ridged, smoothstep, type Noise2 } from "../world/noise";
import { createRng, type Rng } from "../world/rng";

// The world's shape for one seed: terrain height, and where the tree, boulder, rucksack
// and figure stand. Everything is a pure function of the seed.

export type Vec3 = [number, number, number];

export type Layout = {
  seed: number;
  rng: Rng;
  height: (x: number, z: number) => number;
  normal: (x: number, z: number) => Vec3;
  /** Low-frequency meadow colour field in [0, 1]: 0 deep green, 1 yellow-green. */
  meadowTone: (x: number, z: number) => number;
  /** Wildflower patch density in [0, 1]. */
  flowerDensity: (x: number, z: number) => number;
  /** Density of distant woods in [0, 1]; zero on the meadow. */
  woods: (x: number, z: number) => number;
  tree: { base: Vec3 };
  boulder: { center: Vec3; radius: number };
  /** The one warm accent, a rucksack leaning on the tree's trunk on the side that faces
   * `toward` (xz), turned a little toward the sun. Props resolves the exact spot. */
  pack: { toward: [number, number] };
  figure: { base: Vec3; facing: number; height: number };
};

/** Downhill direction of the tree's hillside (xz, unit): the meadow falls this way. */
export const DOWNHILL: [number, number] = [0.17, 0.985];

export function createLayout(seed: number): Layout {
  const rng = createRng(seed);
  const nA: Noise2 = createNoise2(rng.u32());
  const nB: Noise2 = createNoise2(rng.u32());
  const nC: Noise2 = createNoise2(rng.u32());
  const nD: Noise2 = createNoise2(rng.u32());
  const nE: Noise2 = createNoise2(rng.u32());
  const nF: Noise2 = createNoise2(rng.u32());
  const nG: Noise2 = createNoise2(rng.u32());

  const height = (x: number, z: number) => {
    const r = Math.hypot(x, z);
    // Rolling meadow: long low swells with a little shorter undulation.
    let h = 7 * fbm(nA, x / 320 + 3.1, z / 320 - 1.7, 4) + 1.8 * fbm(nB, x / 80, z / 80, 3);
    // The tree stands on the shoulder of a broad hillside that falls into a valley.
    const along = x * DOWNHILL[0] + z * DOWNHILL[1];
    h -= 34 * smoothstep(-200, 600, along);
    h += 4 * Math.exp(-(r * r) / (55 * 55));
    // Rolling hills across the valley, then ranges, then far mountains, each layer
    // higher and further so aerial haze separates them into painted planes.
    const mid = smoothstep(380, 1000, r);
    if (mid > 0) h += mid * (16 + 60 * smoothstep(-0.25, 0.45, fbm(nC, x / 650, z / 650, 4)));
    const range = smoothstep(1500, 2700, r);
    if (range > 0) h += range * 240 * ridged(nD, x / 1900 + 5.3, z / 1900 - 2.2, 5);
    const mtn = smoothstep(3300, 4800, r);
    if (mtn > 0) h += mtn * 560 * ridged(nF, x / 3000 - 1.1, z / 3000 + 7.7, 4);
    return h;
  };

  const normal = (x: number, z: number): Vec3 => {
    const e = 0.75;
    const dx = height(x + e, z) - height(x - e, z);
    const dz = height(x, z + e) - height(x, z - e);
    const nx = -dx;
    const ny = 2 * e;
    const nz = -dz;
    const l = Math.hypot(nx, ny, nz);
    return [nx / l, ny / l, nz / l];
  };

  const meadowTone = (x: number, z: number) =>
    Math.min(1, Math.max(0, 0.55 + 0.75 * fbm(nE, x / 55, z / 55, 3) + 0.15 * nE(x / 9, z / 9)));

  // Drifts wherever the noise puts them, plus some placed by hand as framing: in the
  // arrival view's foreground, around the low flowers view's lens and in front of the
  // rise view's lens. Each is [x, z, radius] in metres.
  const DRIFTS: [number, number, number][] = [
    [-26.5, -12.2, 4.5],
    [-25.0, -17.2, 3.0],
    [-17.3, -15.7, 3.5],
    [-4.2, -21.2, 4.0],
    [-44.5, -55.0, 4.5],
    [-52.0, -63.5, 5.0],
  ];
  const flowerDensity = (x: number, z: number) => {
    const patches = fbm(nE, x / 23 + 40, z / 23 - 13, 3);
    const fine = nB(x / 4.3 + 9, z / 4.3 - 4);
    let placed = 0;
    for (const [cx, cz, r] of DRIFTS) placed = Math.max(placed, Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (r * r)));
    return Math.max(smoothstep(0.02, 0.42, patches + 0.18 * fine), 0.7 * smoothstep(0.15, 0.75, placed + 0.3 * fine));
  };

  // Woods on the far hills only, so the meadow keeps its one tree: copses in patches and
  // hedgerows along contour-like bands.
  const woods = (x: number, z: number) => {
    const r = Math.hypot(x, z);
    const near = smoothstep(330, 560, r);
    if (near <= 0) return 0;
    const patch = smoothstep(0.12, 0.4, fbm(nG, x / 300, z / 300, 3));
    const band = 1 - smoothstep(0.015, 0.05, Math.abs(fbm(nG, x / 520 + 17, z / 520 - 5, 2)));
    return near * Math.max(patch, band * 0.9);
  };

  const at = (x: number, z: number, lift = 0): Vec3 => [x, height(x, z) + lift, z];

  const layout: Layout = {
    seed,
    rng,
    height,
    normal,
    meadowTone,
    flowerDensity,
    woods,
    tree: { base: at(0, 0) },
    boulder: { center: at(3.5, -6.5, 0.7), radius: 2.6 },
    // Facing the arrival view's eye, so the accent is on show where the world opens.
    pack: { toward: [-30, -20] },
    // Seen from behind in the arrival view, 16 m out, looking down over the valley: about
    // a tenth of the frame's height above the grass (PRD composition rule).
    figure: { base: at(-19.5, -7.5), facing: Math.atan2(0.7, 0.71), height: 1.74 },
  };
  return layout;
}
