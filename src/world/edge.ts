import { atan2, sin, smoothstep, TAU } from "./dmath.ts";
import type { Rng } from "./rng.ts";
import { EDGE } from "./types.ts";

// The world's outline. `e` is a rounded-square distance from the centre, (x⁴ + z⁴)^¼, with a
// slow wobble of about ±12 m around it so the edge never reads as a ruled line. The core is
// e < 520; past it the paint thins, turns to pencil underdrawing, then bare canvas
// (575 to 650), and the painted horizon resumes beyond. The same function steers the
// walker back (character controller), shapes the lip and shades the edge on the GPU
// (terrain.ts evaluates the same sum per vertex from the same coefficients).

export type Wobble = { amp: number[]; phase: number[] };

/** Terms k = 3..10 of the wobble. */
export const WOBBLE_K0 = 3;
export const WOBBLE_TERMS = 8;

export function makeWobble(rng: Rng): Wobble {
  const amp: number[] = [];
  const phase: number[] = [];
  let total = 0;
  for (let i = 0; i < WOBBLE_TERMS; i++) {
    const k = WOBBLE_K0 + i;
    const a = rng.range(0.4, 1) / k;
    amp.push(a);
    phase.push(rng.range(0, TAU));
    total += a;
  }
  // At most about 12 m either way.
  for (let i = 0; i < WOBBLE_TERMS; i++) amp[i] = (amp[i] / total) * 12;
  return { amp, phase };
}

/** Rounded-square distance without the wobble. */
export function squareDistance(x: number, z: number): number {
  const x2 = x * x;
  const z2 = z * z;
  return Math.sqrt(Math.sqrt(x2 * x2 + z2 * z2));
}

export function edgeDistance(w: Wobble, x: number, z: number): number {
  const base = squareDistance(x, z);
  if (base < 1) return base;
  const th = atan2(z, x);
  let off = 0;
  for (let i = 0; i < WOBBLE_TERMS; i++) off += w.amp[i] * sin((WOBBLE_K0 + i) * th + w.phase[i]);
  return base + off;
}

/** How much the ground rises at the edge: none in the core, 6 m by the canvas. */
export function edgeLip(e: number): number {
  const k = smoothstep(EDGE.core, EDGE.core + 70, e);
  return 6 * k * k;
}
