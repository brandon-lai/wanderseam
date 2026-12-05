import { createNoise2, fbm, ridged, smoothstep, type Noise2 } from "../noise";
import { createRng, type Rng } from "../rng";

// The world's shape for one seed: terrain height, and where the tree, boulder, parasol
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
  tree: { base: Vec3 };
  boulder: { center: Vec3; radius: number };
  parasol: { base: Vec3; tilt: [number, number]; height: number; radius: number };
  figure: { base: Vec3; facing: number; height: number };
};

export function createLayout(seed: number): Layout {
  const rng = createRng(seed);
  const nA: Noise2 = createNoise2(rng.u32());
  const nB: Noise2 = createNoise2(rng.u32());
  const nC: Noise2 = createNoise2(rng.u32());
  const nD: Noise2 = createNoise2(rng.u32());
  const nE: Noise2 = createNoise2(rng.u32());

  const height = (x: number, z: number) => {
    const r = Math.hypot(x, z);
    // Rolling meadow: long low swells with a little shorter undulation.
    let h = 6.5 * fbm(nA, x / 260 + 3.1, z / 260 - 1.7, 4) + 1.6 * fbm(nB, x / 75, z / 75, 3);
    // The tree's gentle rise.
    h += 4.2 * Math.exp(-(x * x + z * z) / (46 * 46));
    // Far hills and ridgelines, layered with distance, staying low on the horizon.
    const farMask = smoothstep(420, 1400, r);
    if (farMask > 0) {
      const hills = 70 * (0.5 + 0.5 * fbm(nC, x / 900, z / 900, 4));
      const ridge = 260 * ridged(nD, x / 2400 + 5.3, z / 2400 - 2.2, 5);
      const far = smoothstep(1800, 4200, r);
      h += farMask * (hills + far * ridge);
    }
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

  const flowerDensity = (x: number, z: number) => {
    const patches = fbm(nE, x / 23 + 40, z / 23 - 13, 3);
    const fine = nB(x / 4.3 + 9, z / 4.3 - 4);
    return smoothstep(0.02, 0.42, patches + 0.18 * fine);
  };

  const at = (x: number, z: number, lift = 0): Vec3 => [x, height(x, z) + lift, z];

  const layout: Layout = {
    seed,
    rng,
    height,
    normal,
    meadowTone,
    flowerDensity,
    tree: { base: at(0, 0) },
    boulder: { center: at(-6.2, -2.4, 0.55), radius: 2.1 },
    parasol: { base: at(5.4, -8.6), tilt: [0.16, -0.1], height: 1.75, radius: 1.05 },
    figure: { base: at(6.2, -39.4), facing: Math.atan2(-6.2, 39.4), height: 1.74 },
  };
  return layout;
}
