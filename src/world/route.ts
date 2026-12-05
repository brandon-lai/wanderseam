import type { Scene } from "./scorer.ts";
import type { World } from "./types.ts";

// Routes for the test hook's pilot (window.__ws.play.walkTo): an occupancy grid of the
// walkable core at 1 m and A* over it, so a scripted walk goes round rocks, walls, the
// bench and the trunk the way a player steering a stick would. The game itself never asks
// for a route; the grid is built on the first request (about a quarter of a second, in this
// worker) and kept for the world.

const CELL = 1;
const HALF = 600;
const N = (2 * HALF) / CELL;
/** Capsule radius (0.25 m) plus a margin, so routes don't graze what they pass. */
const INFLATE = 0.45;
/** Routes keep off ground steeper than this (the walker climbs 35°). */
const MAX_SLOPE_DEG = 30;
/** Routes stay inside this edge distance: the edge steering starts at 530 m. */
const MAX_EDGE = 515;
/** The walker's height, and a little more: anything lower than this above the ground blocks it. */
const HEADROOM = 2.0;
/** Lips lower than this the capsule's round foot rides over. */
const LIP = 0.04;
const MAX_EXPANSIONS = 600_000;

export type Occupancy = { blocked: Uint8Array; buildMs: number };

const idx = (ix: number, iz: number) => iz * N + ix;
const cellOf = (v: number) => Math.max(0, Math.min(N - 1, Math.floor((v + HALF) / CELL)));
const centre = (i: number) => -HALF + (i + 0.5) * CELL;

/** Convex hull of 2D points (Andrew's monotone chain), counter-clockwise. */
function hull2(pts: [number, number][]): [number, number][] {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: [number, number][] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

/** Distance from a point to a convex CCW polygon (0 inside). */
function polyDist(poly: [number, number][], x: number, z: number): number {
  let inside = true;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0];
    const ez = b[1] - a[1];
    if (ex * (z - a[1]) - ez * (x - a[0]) < 0) inside = false;
    const l2 = ex * ex + ez * ez || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / l2));
    const dx = a[0] + ex * t - x;
    const dz = a[1] + ez * t - z;
    best = Math.min(best, Math.hypot(dx, dz));
  }
  return inside ? 0 : best;
}

export function buildOccupancy(world: World, scene: Scene): Occupancy {
  const t0 = performance.now();
  const blocked = new Uint8Array(N * N);
  // The land: heights at the cell corners, then each cell's slope and edge distance.
  const M = N + 1;
  const h = new Float32Array(M * M);
  for (let iz = 0; iz < M; iz++) for (let ix = 0; ix < M; ix++) h[iz * M + ix] = scene.height(-HALF + ix * CELL, -HALF + iz * CELL);
  const maxRise = Math.tan((MAX_SLOPE_DEG * Math.PI) / 180) * CELL;
  for (let iz = 0; iz < N; iz++) {
    for (let ix = 0; ix < N; ix++) {
      const x = centre(ix);
      const z = centre(iz);
      // A cheap bound first: the rounded-square distance with no wobble is within 30 m of it.
      const plain = Math.sqrt(Math.sqrt(x * x * x * x + z * z * z * z));
      if (plain > MAX_EDGE - 30 && scene.edge(x, z) > MAX_EDGE) {
        blocked[idx(ix, iz)] = 1;
        continue;
      }
      const a = h[iz * M + ix];
      const b = h[iz * M + ix + 1];
      const c = h[(iz + 1) * M + ix];
      const d = h[(iz + 1) * M + ix + 1];
      const gx = (b + d - a - c) / 2;
      const gz = (c + d - a - b) / 2;
      if (Math.hypot(gx, gz) > maxRise) blocked[idx(ix, iz)] = 1;
    }
  }
  const stampDisc = (x: number, z: number, r: number) => {
    const x0 = cellOf(x - r);
    const x1 = cellOf(x + r);
    const z0 = cellOf(z - r);
    const z1 = cellOf(z + r);
    for (let iz = z0; iz <= z1; iz++)
      for (let ix = x0; ix <= x1; ix++) if (Math.hypot(centre(ix) - x, centre(iz) - z) <= r) blocked[idx(ix, iz)] = 1;
  };

  // Rocks: the footprint of each collider hull, grown by the capsule and a margin.
  for (const rock of world.rocks) {
    const pts: [number, number][] = [];
    let above = -Infinity;
    for (let i = 0; i < rock.hull.length; i += 3) {
      const x = rock.hull[i];
      const y = rock.hull[i + 1];
      const z = rock.hull[i + 2];
      above = Math.max(above, y - scene.height(x, z));
      pts.push([x, z]);
    }
    if (above < LIP) continue;
    const poly = hull2(pts);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of poly) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    for (let iz = cellOf(minZ - INFLATE); iz <= cellOf(maxZ + INFLATE); iz++)
      for (let ix = cellOf(minX - INFLATE); ix <= cellOf(maxX + INFLATE); ix++)
        if (polyDist(poly, centre(ix), centre(iz)) <= INFLATE) blocked[idx(ix, iz)] = 1;
  }

  // Boxes (walls, the bench, the gate's rails and stiles, posts, the pack): oriented
  // rectangles, where they reach down into the walker's height.
  for (const b of world.boxes) {
    const g = scene.height(b.c[0], b.c[2]);
    if (b.c[1] - b.half[1] > g + HEADROOM || b.c[1] + b.half[1] < g + LIP) continue;
    const cs = Math.cos(b.yaw);
    const sn = Math.sin(b.yaw);
    const ex = b.half[0] + INFLATE;
    const ez = b.half[2] + INFLATE;
    const r = Math.hypot(ex, ez);
    for (let iz = cellOf(b.c[2] - r); iz <= cellOf(b.c[2] + r); iz++)
      for (let ix = cellOf(b.c[0] - r); ix <= cellOf(b.c[0] + r); ix++) {
        const dx = centre(ix) - b.c[0];
        const dz = centre(iz) - b.c[2];
        // A rotation by yaw about +y, undone: local x = cos·dx − sin·dz, local z = sin·dx + cos·dz.
        const lx = cs * dx - sn * dz;
        const lz = sn * dx + cs * dz;
        if (Math.abs(lx) <= ex && Math.abs(lz) <= ez) blocked[idx(ix, iz)] = 1;
      }
  }

  // The tree's wood (what has a collider: radius 6 cm or more) within the walker's height.
  for (const w of world.tree.wood) {
    if (Math.max(w.ra, w.rb) < 0.06) continue;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1], w.b[2] - w.a[2]);
    const n = Math.max(1, Math.ceil(len / 0.2));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = w.a[0] + (w.b[0] - w.a[0]) * t;
      const y = w.a[1] + (w.b[1] - w.a[1]) * t;
      const z = w.a[2] + (w.b[2] - w.a[2]) * t;
      const r = w.ra + (w.rb - w.ra) * t;
      const g = scene.height(x, z);
      if (y - r > g + HEADROOM || y + r < g + LIP) continue;
      stampDisc(x, z, r + INFLATE);
    }
  }
  return { blocked, buildMs: performance.now() - t0 };
}

/** The nearest free cell centre to a point within `reach` metres, or null. */
export function nearestFree(occ: Occupancy, x: number, z: number, reach = 12): [number, number] | null {
  const ix0 = cellOf(x);
  const iz0 = cellOf(z);
  if (!occ.blocked[idx(ix0, iz0)]) return [centre(ix0), centre(iz0)];
  const R = Math.ceil(reach / CELL);
  let best: [number, number] | null = null;
  let bestD = Infinity;
  for (let r = 1; r <= R; r++) {
    for (let dz = -r; dz <= r; dz++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const ix = ix0 + dx;
        const iz = iz0 + dz;
        if (ix < 0 || iz < 0 || ix >= N || iz >= N || occ.blocked[idx(ix, iz)]) continue;
        const d = Math.hypot(centre(ix) - x, centre(iz) - z);
        if (d < bestD) {
          bestD = d;
          best = [centre(ix), centre(iz)];
        }
      }
    // A ring further out can't hold anything nearer than r - 1 cells.
    if (best && bestD <= r * CELL) break;
  }
  return best;
}

/** True when the straight line between two points crosses no blocked cell. */
function clearLine(occ: Occupancy, ax: number, az: number, bx: number, bz: number): boolean {
  const len = Math.hypot(bx - ax, bz - az);
  const n = Math.max(1, Math.ceil(len / (CELL * 0.25)));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (occ.blocked[idx(cellOf(ax + (bx - ax) * t), cellOf(az + (bz - az) * t))]) return false;
  }
  return true;
}

let g: Float32Array | null = null;
let parent: Int32Array | null = null;
let stamp: Uint32Array | null = null;
let closed: Uint32Array | null = null;
let query = 0;

/**
 * A route from one point to another as flat x, z waypoints (the start not included), pulled
 * tight so it only turns where something is in the way; null if there is none.
 */
export function findRoute(occ: Occupancy, from: [number, number], to: [number, number]): { points: number[]; expanded: number } | null {
  const start = nearestFree(occ, from[0], from[1], 4);
  const goal = nearestFree(occ, to[0], to[1], 20);
  if (!start || !goal) return null;
  if (!g) {
    g = new Float32Array(N * N);
    parent = new Int32Array(N * N);
    stamp = new Uint32Array(N * N);
    closed = new Uint32Array(N * N);
  }
  const q = ++query;
  const s = idx(cellOf(start[0]), cellOf(start[1]));
  const t = idx(cellOf(goal[0]), cellOf(goal[1]));
  const tx = t % N;
  const tz = (t / N) | 0;
  const H = (i: number) => {
    const dx = Math.abs((i % N) - tx);
    const dz = Math.abs(((i / N) | 0) - tz);
    return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
  };
  // A binary heap of (f, node).
  let heapF = new Float64Array(1 << 16);
  let heapN = new Int32Array(1 << 16);
  let size = 0;
  const push = (f: number, n: number) => {
    if (size === heapF.length) {
      const f2 = new Float64Array(size * 2);
      f2.set(heapF);
      heapF = f2;
      const n2 = new Int32Array(size * 2);
      n2.set(heapN);
      heapN = n2;
    }
    let i = size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= f) break;
      heapF[i] = heapF[p];
      heapN[i] = heapN[p];
      i = p;
    }
    heapF[i] = f;
    heapN[i] = n;
  };
  const pop = () => {
    const top = heapN[0];
    const f = heapF[--size];
    const n = heapN[size];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= size) break;
      if (c + 1 < size && heapF[c + 1] < heapF[c]) c++;
      if (heapF[c] >= f) break;
      heapF[i] = heapF[c];
      heapN[i] = heapN[c];
      i = c;
    }
    heapF[i] = f;
    heapN[i] = n;
    return top;
  };
  g![s] = 0;
  parent![s] = -1;
  stamp![s] = q;
  push(H(s), s);
  let expanded = 0;
  let found = false;
  const blocked = occ.blocked;
  while (size > 0) {
    const cur = pop();
    if (closed![cur] === q) continue;
    closed![cur] = q;
    if (cur === t) {
      found = true;
      break;
    }
    if (++expanded > MAX_EXPANSIONS) break;
    const cx = cur % N;
    const cz = (cur / N) | 0;
    const gc = g![cur];
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
        const ni = nz * N + nx;
        if (blocked[ni] || closed![ni] === q) continue;
        // No cutting a blocked corner on a diagonal.
        if (dx && dz && (blocked[cz * N + nx] || blocked[nz * N + cx])) continue;
        const ng = gc + (dx && dz ? Math.SQRT2 : 1);
        if (stamp![ni] === q && g![ni] <= ng) continue;
        stamp![ni] = q;
        g![ni] = ng;
        parent![ni] = cur;
        push(ng + H(ni), ni);
      }
  }
  if (!found) return null;
  // The cells back to the start, then pulled tight: from each kept point, on along the
  // cells for as long as the straight line to them stays clear.
  const cells: [number, number][] = [];
  for (let i = t; i !== -1; i = parent![i]) cells.push([centre(i % N), centre((i / N) | 0)]);
  cells.reverse();
  const out: number[] = [];
  let a = 0;
  while (a < cells.length - 1) {
    let b = a + 1;
    while (b + 1 < cells.length && clearLine(occ, cells[a][0], cells[a][1], cells[b + 1][0], cells[b + 1][1])) b++;
    out.push(cells[b][0], cells[b][1]);
    a = b;
  }
  if (!out.length) out.push(goal[0], goal[1]);
  return { points: out, expanded };
}
