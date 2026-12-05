import { cos, exp, sin, smoothstep, TAU } from "./dmath.ts";
import { edgeDistance, edgeLip, squareDistance, type Wobble } from "./edge.ts";
import { createNoise2, fbm, ridged, type Noise2 } from "./noise.ts";
import type { Recipe } from "./recipe.ts";
import type { Rng } from "./rng.ts";

// Terrain from layered noise, steered by the recipe's terrain type. Phase 1 implements the
// meadow (rolling grassy hills); the valley, lakeshore and marsh types arrive with their
// recipes in Phase 4 and are refused here rather than faked.
//
// Height is built in layers: the land itself (base), then shaping for the points of
// interest (a rise under the tree, a knoll under the cairn, level ground for the bench and
// gate), then the lip that turns the walker back at the edge, then the painted horizon band.

export type Shape =
  | { kind: "bump"; x: number; z: number; height: number; radius: number }
  | { kind: "level"; x: number; z: number; radius: number; level: number };

export type Terrain = {
  /** The land before any shaping. */
  base(x: number, z: number): number;
  /** Final height: base, shaping, lip and horizon band. */
  height(x: number, z: number): number;
  /** Meadow colour field, 0 deep green to 1 yellow-green. */
  tone(x: number, z: number): number;
  /** Woods on the far hills, 0 to 1; zero in the core. */
  woods(x: number, z: number): number;
  addBump(x: number, z: number, height: number, radius: number): void;
  /** Level the ground around a point to its current height. */
  addLevel(x: number, z: number, radius: number): void;
  /** Direction the land falls across the core (xz, unit). */
  fall: [number, number];
  shapes: Shape[];
};

export function createTerrain(recipe: Recipe, rng: Rng, wobble: Wobble): Terrain {
  const spec = recipe.terrain;
  if (spec.type !== "meadow") throw new Error(`terrain type "${spec.type}" arrives in Phase 4`);
  const hz = recipe.horizon;
  const nA: Noise2 = createNoise2(rng.u32());
  const nB: Noise2 = createNoise2(rng.u32());
  const nC: Noise2 = createNoise2(rng.u32());
  const nD: Noise2 = createNoise2(rng.u32());
  const nE: Noise2 = createNoise2(rng.u32());
  const nF: Noise2 = createNoise2(rng.u32());
  const nG: Noise2 = createNoise2(rng.u32());
  const ox = rng.range(-40, 40);
  const oz = rng.range(-40, 40);
  const fallAngle = rng.range(0, TAU);
  const fall: [number, number] = [cos(fallAngle), sin(fallAngle)];
  const shapes: Shape[] = [];

  const base = (x: number, z: number) => {
    let h = spec.swell * fbm(nA, x / spec.swellScale + ox, z / spec.swellScale + oz, 4);
    h += spec.undulation * fbm(nB, x / spec.undulationScale, z / spec.undulationScale, 3);
    // A broad fall across the core, so the meadow opens toward a valley on one side.
    h -= spec.tilt * smoothstep(-450, 450, x * fall[0] + z * fall[1]);
    return h;
  };

  const shaped = (x: number, z: number) => {
    let h = base(x, z);
    for (const s of shapes) {
      const dx = x - s.x;
      const dz = z - s.z;
      const d2 = dx * dx + dz * dz;
      if (s.kind === "bump") {
        const r2 = s.radius * s.radius;
        if (d2 < 9 * r2) h += s.height * exp(-d2 / r2);
      } else {
        const r = s.radius;
        if (d2 < 4 * r * r) {
          const w = 1 - smoothstep(r * 0.6, r * 2, Math.sqrt(d2));
          h += (s.level - h) * w;
        }
      }
    }
    return h;
  };

  const band = (x: number, z: number) => {
    const sq = squareDistance(x, z);
    if (sq < 640) return 0;
    const r = Math.sqrt(x * x + z * z);
    let h = 0;
    // Rolling hills past the canvas, then ranges, then far mountains: each layer higher and
    // further, so aerial haze separates them into painted planes.
    const hills = smoothstep(650, 1300, sq);
    if (hills > 0) h += hills * hz.hills.height * (0.23 + 0.86 * smoothstep(-0.25, 0.45, fbm(nC, x / 650, z / 650, 4)));
    const ranges = smoothstep(hz.ranges.from, hz.ranges.from + 1200, r);
    if (ranges > 0) h += ranges * hz.ranges.height * ridged(nD, x / 1900 + 5.3, z / 1900 - 2.2, 5);
    const mtn = smoothstep(hz.mountains.from, hz.mountains.from + 1500, r);
    if (mtn > 0) h += mtn * hz.mountains.height * ridged(nF, x / 3000 - 1.1, z / 3000 + 7.7, 4);
    return h;
  };

  const height = (x: number, z: number) => {
    let h = shaped(x, z);
    const sq = squareDistance(x, z);
    if (sq > 480) h += edgeLip(edgeDistance(wobble, x, z));
    return h + band(x, z);
  };

  const tone = (x: number, z: number) => {
    const t = 0.55 + 0.75 * fbm(nE, x / 55, z / 55, 3) + 0.15 * nE(x / 9, z / 9);
    return t < 0 ? 0 : t > 1 ? 1 : t;
  };

  // Woods on the far hills only, so the meadow keeps its one tree: copses in patches and
  // hedgerows along contour-like bands.
  const woods = (x: number, z: number) => {
    const near = smoothstep(760, 1000, squareDistance(x, z));
    if (near <= 0) return 0;
    const patch = smoothstep(0.12, 0.4, fbm(nG, x / 300, z / 300, 3));
    const hedge = 1 - smoothstep(0.015, 0.05, Math.abs(fbm(nG, x / 520 + 17, z / 520 - 5, 2)));
    return near * (hz.woods / 0.45) * Math.max(patch, hedge * 0.9);
  };

  return {
    base,
    height,
    tone,
    woods,
    fall,
    shapes,
    addBump: (x, z, height, radius) => {
      shapes.push({ kind: "bump", x, z, height, radius });
    },
    addLevel: (x, z, radius) => {
      shapes.push({ kind: "level", x, z, radius, level: shaped(x, z) });
    },
  };
}
