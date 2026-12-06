import { atan2, cos, sin, TAU } from "./dmath.ts";
import type { Box, Rock, Seat, TreeModel, Vec3 } from "./types.ts";

// Rock seats, decided in the worker. The sit (play/player.ts, rockSeat) puts the hips on a
// rock's edge and the feet on whatever is below, and needs a standing spot beyond the feet.
// Physics is the main thread's, so the worker asks the same questions of the shapes the
// colliders are built from: the land's heights, each rock as the cut sphere its hull is
// sampled from, the walls' and props' boxes and the tree's wood. A rock is listed as a seat
// only if it takes a sitter on at least one side, and its seat lists every side that does,
// so the sit can always try a side the worker has checked.
//
// The hull is a coarse sample of the cut sphere, so it sits a few millimetres to a few
// centimetres inside it. The worker's limits are a little tighter than the sit's to cover
// that, and the player's tests (tools/seats.mjs) press E at every seat to prove it.

/** The sides a rock is tried from: this many facings around it. */
export const SEAT_SIDES = 16;
/** The sit's own limits (play/player.ts), shared so the two can't drift apart. */
export const ROCK_SIT = {
  /** The hips go this far out from the top's centre at most, in steps of `step`. */
  out: 0.6,
  step: 0.05,
  /** The hips may sit this far below the rock's top at most. */
  below: 0.12,
  /** The feet go this far beyond the hips, the standing spot this far. */
  feet: 0.45,
  stand: 0.75,
  /** Hips to feet, metres. */
  drop: [0.25, 0.8] as const,
};
/** The worker's extra margin on each limit, metres. */
const MARGIN = 0.03;
/** The walker's capsule (play/physics.ts): its half length, radius and the lift of its centre above the feet. */
const CAP = { half: 0.6, radius: 0.25, lift: 0.6 + 0.25 + 0.02 };
/** Benches and the foot seats are taken from within this reach of where the hips go, metres. */
export const SIT_REACH = 1.8;
/** How far beyond a rock's widest point you can stand and still take it (and never less
 *  than SIT_REACH from its seat), metres. Standing against a rock is 0.25 m out, and the
 *  route planner's free spots near one up to about 1.2. */
export const ROCK_REACH = 1.2;

type Span = { lo: number; hi: number };
type Solids = {
  height: (x: number, z: number) => number;
  /** The solid spans on the vertical line through x, z (the land not included). */
  spans: (x: number, z: number, out: Span[]) => Span[];
};

/** The vertical span of a cut sphere through x, z, or null if the line misses it. */
function rockSpan(r: Rock, x: number, z: number): Span | null {
  const dx = x - r.c[0];
  const dz = z - r.c[2];
  const cy = cos(r.yaw);
  const sy = sin(r.yaw);
  const ux = (dx * cy - dz * sy) / r.r[0];
  const uz = (dx * sy + dz * cy) / r.r[2];
  const q = 1 - ux * ux - uz * uz;
  if (q <= 0) return null;
  let lo = -Math.sqrt(q);
  let hi = -lo;
  const p = r.planes;
  for (let k = 0; k < p.length; k += 5) {
    const rest = p[k + 3] - p[k] * ux - p[k + 2] * uz;
    const ny = p[k + 1];
    if (Math.abs(ny) < 1e-9) {
      if (rest < 0) return null;
    } else if (ny > 0) hi = Math.min(hi, rest / ny);
    else lo = Math.max(lo, rest / ny);
    if (lo >= hi) return null;
  }
  return { lo: r.c[1] + lo * r.r[1], hi: r.c[1] + hi * r.r[1] };
}

/** The vertical span of an oriented box through x, z, or null. */
function boxSpan(b: Box, x: number, z: number): Span | null {
  const dx = x - b.c[0];
  const dz = z - b.c[2];
  // The box turns by yaw about +y the way three's rotation does.
  const c = cos(b.yaw);
  const s = sin(b.yaw);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  if (Math.abs(lx) > b.half[0] || Math.abs(lz) > b.half[2]) return null;
  return { lo: b.c[1] - b.half[1], hi: b.c[1] + b.half[1] };
}

/** A generous span for a wood segment (a capsule) through x, z, or null. */
function woodSpan(a: Vec3, b: Vec3, r: number, x: number, z: number): Span | null {
  const ex = b[0] - a[0];
  const ez = b[2] - a[2];
  const l2 = ex * ex + ez * ez;
  const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[2]) * ez) / l2)) : 0;
  const qx = a[0] + ex * t - x;
  const qz = a[2] + ez * t - z;
  if (qx * qx + qz * qz > r * r) return null;
  return { lo: Math.min(a[1], b[1]) - r, hi: Math.max(a[1], b[1]) + r };
}

/** The solids near a set of rocks, for the seat checks. */
function solidsFor(rocks: Rock[], boxes: Box[], tree: TreeModel, height: (x: number, z: number) => number): Solids {
  // A coarse grid of what is where, so each line only looks at what's near it.
  const CELL = 4;
  const grid = new Map<number, ((x: number, z: number) => Span | null)[]>();
  const key = (ix: number, iz: number) => (ix + 4096) * 8192 + (iz + 4096);
  const add = (x0: number, z0: number, x1: number, z1: number, f: (x: number, z: number) => Span | null) => {
    for (let ix = Math.floor(x0 / CELL); ix <= Math.floor(x1 / CELL); ix++)
      for (let iz = Math.floor(z0 / CELL); iz <= Math.floor(z1 / CELL); iz++) {
        const k = key(ix, iz);
        let l = grid.get(k);
        if (!l) grid.set(k, (l = []));
        l.push(f);
      }
  };
  for (const r of rocks) {
    const e = Math.max(r.r[0], r.r[2]);
    add(r.c[0] - e, r.c[2] - e, r.c[0] + e, r.c[2] + e, (x, z) => rockSpan(r, x, z));
  }
  for (const b of boxes) {
    const e = Math.sqrt(b.half[0] * b.half[0] + b.half[2] * b.half[2]);
    add(b.c[0] - e, b.c[2] - e, b.c[0] + e, b.c[2] + e, (x, z) => boxSpan(b, x, z));
  }
  for (const w of tree.wood) {
    const r = Math.max(w.ra, w.rb);
    if (r < 0.06) continue;
    add(Math.min(w.a[0], w.b[0]) - r, Math.min(w.a[2], w.b[2]) - r, Math.max(w.a[0], w.b[0]) + r, Math.max(w.a[2], w.b[2]) + r, (x, z) => woodSpan(w.a, w.b, r, x, z));
  }
  return {
    height,
    spans(x, z, out) {
      out.length = 0;
      for (const g of grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
        const s = g(x, z);
        if (s) out.push(s);
      }
      return out;
    },
  };
}

const tmp: Span[] = [];

/** The first solid below (x, from, z) within `reach`, as the sit's ray finds it, or NaN. */
function dropTo(S: Solids, x: number, from: number, z: number, reach: number): number {
  let y = -Infinity;
  const g = S.height(x, z);
  if (g <= from) y = g;
  for (const s of S.spans(x, z, tmp)) {
    if (s.lo <= from && s.hi >= from) return from;
    if (s.hi < from) y = Math.max(y, s.hi);
  }
  return from - y <= reach ? y : NaN;
}

/** True if the walker's capsule stands clear at (x, feet y, z), with a margin. */
function clear(S: Solids, x: number, y: number, z: number): boolean {
  const lo = y + CAP.lift + 0.06 - CAP.half - CAP.radius;
  const hi = lo + 2 * (CAP.half + CAP.radius);
  const r = CAP.radius + MARGIN;
  for (let k = 0; k <= 8; k++) {
    const a = (k / 8) * TAU;
    const px = k === 8 ? x : x + r * cos(a);
    const pz = k === 8 ? z : z + r * sin(a);
    // The capsule's round end clears land that rises less than half its radius at the rim.
    if (S.height(px, pz) > lo + (k === 8 ? 0 : CAP.radius / 2)) return false;
    for (const s of S.spans(px, pz, tmp)) if (s.hi > lo && s.lo < hi) return false;
  }
  return true;
}

/** Whether a sitter fits on a rock's top facing `facing`, by the sit's own steps, with the worker's margins. */
function sideFits(S: Solids, top: Vec3, facing: number): boolean {
  const fx = cos(facing);
  const fz = sin(facing);
  const L = ROCK_SIT;
  // The sit takes the farthest step out whose hips are on the rock; that step must fit,
  // and so must the next one in, in case the hull's top there is a little lower.
  let first = -1;
  for (let i = Math.round(L.out / L.step); i >= 0; i--) {
    const dd = i * L.step;
    const hx = top[0] + fx * dd;
    const hz = top[2] + fz * dd;
    const hip = dropTo(S, hx, top[1] + 0.3, hz, 1);
    if (Number.isNaN(hip) || hip < top[1] - L.below + MARGIN) {
      if (first >= 0) return false;
      continue;
    }
    if (!fits(S, hx, hz, hip, fx, fz)) return false;
    if (first >= 0) return true;
    first = i;
    if (i === 0) return true;
  }
  return false;
}

function fits(S: Solids, hx: number, hz: number, hip: number, fx: number, fz: number): boolean {
  const L = ROCK_SIT;
  const foot = dropTo(S, hx + fx * L.feet, hip + 0.3, hz + fz * L.feet, 2);
  const drop = hip - foot;
  if (Number.isNaN(foot) || drop < L.drop[0] + MARGIN || drop > L.drop[1] - MARGIN) return false;
  const sx = hx + fx * L.stand;
  const sz = hz + fz * L.stand;
  const sy = dropTo(S, sx, foot + 1.5, sz, 4);
  return !Number.isNaN(sy) && clear(S, sx, sy, sz);
}

/** The rocks of sitting height as seats, each with the sides a sitter fits on; rocks with none aren't listed. */
export function rockSeats(rocks: Rock[], boxes: Box[], tree: TreeModel, height: (x: number, z: number) => number, view: number): Seat[] {
  const seats: Seat[] = [];
  let S: Solids | null = null;
  for (const r of rocks) {
    if (r.kind !== "field" && r.kind !== "outcrop") continue;
    const top = r.c[1] + r.top - height(r.c[0], r.c[2]);
    if (!(top > 0.32 && top < 0.75 && Math.min(r.r[0], r.r[2]) > 0.38)) continue;
    S ??= solidsFor(rocks, boxes, tree, height);
    const pos: Vec3 = [r.c[0], r.c[1] + r.top, r.c[2]];
    const sides: number[] = [];
    for (let k = 0; k < SEAT_SIDES; k++) {
      const a = (k / SEAT_SIDES) * TAU;
      if (sideFits(S, pos, a)) sides.push(a);
    }
    if (!sides.length) continue;
    let extent = 0;
    for (let i = 0; i < r.hull.length; i += 3) {
      const ex = r.hull[i] - r.c[0];
      const ez = r.hull[i + 2] - r.c[2];
      extent = Math.max(extent, Math.sqrt(ex * ex + ez * ez));
    }
    // Facing the view if it can, else the side nearest it.
    let facing = sides[0];
    let best = Infinity;
    for (const a of sides) {
      const d = Math.abs(atan2(sin(a - view), cos(a - view)));
      if (d < best) [best, facing] = [d, a];
    }
    seats.push({ kind: "rock", pos, facing, poi: -1, reach: Math.max(SIT_REACH, extent + ROCK_REACH), sides });
  }
  return seats;
}
