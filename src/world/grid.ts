import { EDGE, FAR, FLORA, NEAR, type Grid } from "./types.ts";
import { smoothstep } from "./dmath.ts";

// Bilinear samplers over the generated grids (row-major: index = iz * n + ix). The walkable
// core reads the near grid; the horizon band reads the far grid; they blend between 600 and
// 630 m (rounded-square distance), the same rule the terrain shader uses, so the collider,
// the scorer and the painted ground agree.

export function sampleGrid(data: Float32Array, g: Grid, x: number, z: number, stride = 1, channel = 0): number {
  const n = g.n;
  const fx = (x + g.half) / g.step;
  const fz = (z + g.half) / g.step;
  let ix = Math.floor(fx);
  let iz = Math.floor(fz);
  if (ix < 0) ix = 0;
  else if (ix > n - 2) ix = n - 2;
  if (iz < 0) iz = 0;
  else if (iz > n - 2) iz = n - 2;
  let tx = fx - ix;
  let tz = fz - iz;
  tx = tx < 0 ? 0 : tx > 1 ? 1 : tx;
  tz = tz < 0 ? 0 : tz > 1 ? 1 : tz;
  const i00 = (iz * n + ix) * stride + channel;
  const i10 = i00 + stride;
  const i01 = i00 + n * stride;
  const i11 = i01 + stride;
  const a = data[i00] + (data[i10] - data[i00]) * tx;
  const b = data[i01] + (data[i11] - data[i01]) * tx;
  return a + (b - a) * tz;
}

export const NEAR_BLEND = [600, 630] as const;

/** Share of the far grid in the blend, by rounded-square distance (no wobble). */
export function farShare(x: number, z: number): number {
  const x2 = x * x;
  const z2 = z * z;
  const e = Math.sqrt(Math.sqrt(x2 * x2 + z2 * z2));
  return smoothstep(NEAR_BLEND[0], NEAR_BLEND[1], e);
}

export function worldHeight(near: Float32Array, far: Float32Array, x: number, z: number): number {
  const f = farShare(x, z);
  if (f <= 0) return sampleGrid(near, NEAR, x, z);
  const hf = sampleGrid(far, FAR, x, z);
  if (f >= 1) return hf;
  const hn = sampleGrid(near, NEAR, x, z);
  return hn + (hf - hn) * f;
}

export const inCore = (e: number) => e < EDGE.clamp;

/** Flora map channel at a point, 0 to 1 (nearest texel; 0 outside the map). */
export function sampleFlora(flora: Uint8Array, x: number, z: number, channel: number): number {
  const { n, half } = FLORA;
  const step = (2 * half) / n;
  const ix = Math.floor((x + half) / step);
  const iz = Math.floor((z + half) / step);
  if (ix < 0 || iz < 0 || ix >= n || iz >= n) return 0;
  return flora[(iz * n + ix) * 4 + channel] / 255;
}
