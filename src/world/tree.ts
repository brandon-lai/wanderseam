import { asin, cos, hypot3, sin, TAU } from "./dmath.ts";
import type { Rng } from "./rng.ts";
import type { Clump, Segment, TreeModel, Vec3 } from "./types.ts";

// The one huge tree's skeleton: a short thick trunk that forks into a few limbs, branches
// out to about twenty-five leaf clumps filling a broad dome. Built in the generator with
// deterministic maths, since the trunk, roots and low limbs are colliders; the engine
// (engine/tree.ts) dresses it with bark and a few thousand painted leaf cards.

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dist = (a: Vec3, b: Vec3) => hypot3(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function buildTreeModel(base: Vec3, rng: Rng): TreeModel {
  const B = base;
  const C: Vec3 = add(B, [0, 13, 0]);
  const R: Vec3 = [12.5, 7.5, 12.5];
  const clumps: Clump[] = [];

  const tryPlace = (s0: number, s1: number, rMin: number, rMax: number, yMin: number, tries: number, want: number) => {
    let placed = 0;
    for (let t = 0; t < tries && placed < want; t++) {
      const az = rng.next() * TAU;
      const el = asin(rng.range(yMin, 1));
      const d: Vec3 = [cos(el) * cos(az), sin(el), cos(el) * sin(az)];
      const s = rng.range(s0, s1);
      const p: Vec3 = [C[0] + d[0] * R[0] * s, C[1] + d[1] * R[1] * s, C[2] + d[2] * R[2] * s];
      const r = rng.range(rMin, rMax);
      if (clumps.some((c) => dist(c.c, p) < 0.72 * (c.r + r))) continue;
      clumps.push({ c: p, r, density: 0.55, dapple: 0.75, cards: 0 });
      placed++;
    }
  };
  // The outer shell, which makes the silhouette, then a few inner clumps for depth.
  tryPlace(0.6, 0.86, 2.6, 4.3, -0.4, 4000, 24);
  tryPlace(0.1, 0.45, 3.6, 4.6, -0.2, 400, 4);
  for (const c of clumps) {
    const q = c.r / 3.5;
    c.cards = Math.round(150 * q * q);
  }

  // Wood. The trunk leans and bends a little; the fork is low and wide, like an old oak.
  const wood: Segment[] = [];
  const F: Vec3 = add(B, [0.35, 5.0, -0.2]);
  const trunkMid: Vec3 = add(B, [-0.15, 2.6, 0.12]);
  wood.push({ a: add(B, [0, -0.8, 0]), b: trunkMid, ra: 1.15, rb: 0.92 });
  wood.push({ a: trunkMid, b: F, ra: 0.92, rb: 0.78 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + rng.range(-0.3, 0.3);
    const dir: Vec3 = [cos(a), 0, sin(a)];
    wood.push({
      a: add(B, add(scale(dir, 0.5), [0, 0.7, 0])),
      b: add(B, add(scale(dir, rng.range(2.0, 2.8)), [0, -0.35, 0])),
      ra: 0.5,
      rb: 0.12,
    });
  }
  const limbEnds: Vec3[] = [];
  const nLimbs = 4;
  const az0 = rng.next() * TAU;
  for (let i = 0; i < nLimbs; i++) {
    const az = az0 + (i / nLimbs) * TAU + rng.range(-0.35, 0.35);
    const reach = rng.range(5.5, 7.5);
    const end: Vec3 = add(F, [cos(az) * reach, rng.range(4.5, 6.5), sin(az) * reach]);
    const mid: Vec3 = add(lerp3(F, end, 0.5), [0, 0.9, 0]);
    wood.push({ a: F, b: mid, ra: 0.6, rb: 0.45 });
    wood.push({ a: mid, b: end, ra: 0.45, rb: 0.3 });
    limbEnds.push(end, mid);
  }
  for (const c of clumps) {
    let best = limbEnds[0];
    for (const e of limbEnds) if (dist(e, c.c) < dist(best, c.c)) best = e;
    const to = lerp3(best, c.c, 0.7);
    const kink: Vec3 = add(lerp3(best, to, 0.5), [rng.range(-0.6, 0.6), rng.range(0, 0.8), rng.range(-0.6, 0.6)]);
    wood.push({ a: best, b: kink, ra: 0.26, rb: 0.17 });
    wood.push({ a: kink, b: to, ra: 0.17, rb: 0.08 });
  }
  return { base: B, canopyCenter: C, canopyRadii: R, clumps, wood };
}
