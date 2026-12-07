import { toHalf, Fnv } from "./bits.ts";
import { atan2, cos, exp, PI, sin, smoothstep, TAU } from "./dmath.ts";
import { edgeDistance, makeWobble } from "./edge.ts";
import { sampleFlora, sampleGrid, worldHeight } from "./grid.ts";
import { createNoise2, fbm, type Noise2 } from "./noise.ts";
import { LONE_TREE_MEADOW, resolveRecipe, type PoiKind, type Recipe } from "./recipe.ts";
import { createRng, type Rng } from "./rng.ts";
import { makeRock, rockPlanes } from "./rocks.ts";
import { aimAt, cast, followFrame, scoreFrame, toPose, type Frame, type Scene, type Subject } from "./scorer.ts";
import { rockSeats, SIT_REACH } from "./seats.ts";
import { createTerrain, type Terrain } from "./terrain.ts";
import { buildTreeModel } from "./tree.ts";
import { EDGE, FAR, FLORA, NEAR, type Accent, type Arrival, type Box, type CamPose, type Poi, type Rock, type Seat, type Vec2, type Vec3, type World } from "./types.ts";

// One seeded generator: the same seed builds the same world, byte for byte, on any device.
// Everything you can collide with and everything that decides where things are is computed
// here, on the CPU, with deterministic maths (dmath.ts); the GPU only adds dense visual
// scatter. It runs in a Web Worker (worker.ts), and in Node for tools/world-hash.mjs.
//
// Order (PRD p.13): terrain from layered noise, steered by the recipe's terrain type; the
// points of interest, which shape the land under them; a footpath linking them; rocks and
// human-scale props; flora density maps; then the view scorer picks the arrival.

export const GENERATOR_VERSION = 3;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

type Placed = Poi & { exclude: number };

const sq = (v: number) => v * v;

export function generate(seedIn: number, recipe: Recipe = LONE_TREE_MEADOW): { world: World; scene: Scene } {
  const seed = seedIn >>> 0;
  const t0 = now();
  let tPrev = t0;
  const stageMs: Record<string, number> = {};
  const stage = (name: string) => {
    const t = now();
    stageMs[name] = Math.round((t - tPrev) * 10) / 10;
    tPrev = t;
  };

  const root = createRng(seed);
  const resolved = resolveRecipe(recipe, seed);
  const wobble = makeWobble(root.fork("edge"));
  const terrain = createTerrain(recipe, root.fork("terrain"), wobble);
  const edgeAt = (x: number, z: number) => edgeDistance(wobble, x, z);

  // ---- Points of interest ----------------------------------------------------------------
  const pois = placePois(recipe, terrain, edgeAt, root.fork("pois"));
  stage("pois");

  // ---- Height grids ----------------------------------------------------------------------
  const edgeGrid = bakeEdge(edgeAt);
  const eAt = (x: number, z: number) => sampleGrid(edgeGrid, EDGE_GRID, x, z);
  const near = bakeNear(terrain);
  stage("near");
  const far = bakeFar(terrain);
  stage("far");
  const hAt = (x: number, z: number) => worldHeight(near.h, far.h, x, z);
  const slopeAt = (x: number, z: number) => {
    const dx = (hAt(x + 0.6, z) - hAt(x - 0.6, z)) / 1.2;
    const dz = (hAt(x, z + 0.6) - hAt(x, z - 0.6)) / 1.2;
    return Math.sqrt(dx * dx + dz * dz);
  };
  for (const p of pois) p.pos[1] = hAt(p.pos[0], p.pos[2]);

  // ---- Footpath --------------------------------------------------------------------------
  const path = buildPath(pois, eAt, hAt, root.fork("path"));
  stage("path");

  // ---- Props: the gate and its walls, the bench, rocks, the cairn --------------------------
  const boxes: Box[] = [];
  const rocks: Rock[] = [];
  const wallLines: number[][] = [];
  const prng = root.fork("props");
  const pathNear = pathIndex(path);
  for (const poi of pois) {
    if (poi.kind === "gate") placeGate(poi, path, pathNear, hAt, prng, boxes, wallLines);
    else if (poi.kind === "bench") placeBench(poi, hAt, boxes);
    else if (poi.kind === "boulder") rocks.push(placeBoulder(poi, hAt, prng));
    else if (poi.kind === "cairn") rocks.push(...placeCairn(poi, hAt, prng));
    else if (poi.kind === "outcrop") rocks.push(...placeOutcrop(poi, hAt, slopeAt, prng));
  }
  placeFreeWalls(pois, terrain, eAt, hAt, pathNear, prng, boxes, wallLines);
  placeFieldRocks(pois, eAt, hAt, pathNear, boxes, prng, rocks);
  stage("props");

  // ---- The tree --------------------------------------------------------------------------
  const treePoi = pois.find((p) => p.kind === "lone-tree")!;
  const tree = buildTreeModel([treePoi.pos[0], treePoi.pos[1], treePoi.pos[2]], root.fork("tree"));
  stage("tree");

  // ---- Seats and the accent --------------------------------------------------------------
  const seats = placeSeats(pois, rocks, boxes, terrain, hAt);
  const accent = placeAccent(recipe, resolved.accentColor, pois, rocks, path, resolved.look.sunDir, hAt, root.fork("accent"));
  boxes.push(packBox(accent));
  // Rocks after the pack, which can stand in a rock seat's way.
  seats.push(...rockSeats(rocks, boxes, tree, hAt, atan2(terrain.fall[1], terrain.fall[0])));
  // Nobody sits on the rucksack.
  for (let i = seats.length - 1; i >= 0; i--) if (sq(seats[i].pos[0] - accent.pos[0]) + sq(seats[i].pos[2] - accent.pos[2]) < 0.81) seats.splice(i, 1);
  stage("seats");

  // ---- Flora and wear --------------------------------------------------------------------
  const flora = bakeFlora(recipe, pois, rocks, wallLines, path, eAt, root.fork("flora"));
  stage("flora");
  const woods = placeWoods(terrain, hAt, root.fork("woods"));
  stage("woods");

  // ---- The scene the scorer sees, and the arrival ------------------------------------------
  const scene: Scene = {
    height: hAt,
    edge: eAt,
    flowers: (x, z) => sampleFlora(flora, x, z, 0),
    spheres: sceneSpheres(tree, rocks, boxes),
    sunDir: resolved.look.sunDir,
  };
  const arrival = pickArrival(scene, pois, rocks, slopeAt, root.fork("arrival"));
  stage("arrival");
  const exit = pickExit(scene, pois, rocks, boxes, wallLines, tree, hAt, slopeAt, root.fork("exit")) ?? arrival;
  stage("exit");

  const world: World = {
    seed,
    recipe: recipe.id,
    hour: resolved.hour,
    nudge: resolved.nudge,
    sunDir: resolved.look.sunDir,
    accentColor: resolved.accentColor,
    carried: resolved.carried,
    hash: "",
    genMs: 0,
    stageMs,
    edgeWobble: wobble,
    near,
    far,
    flora,
    tree,
    rocks,
    boxes,
    pois: pois.map(({ exclude: _x, ...p }) => p),
    seats,
    accent,
    path: path.flat,
    walls: wallLines,
    woods,
    arrival,
    exit,
    views: [],
  };
  world.hash = hashWorld(world);
  stage("hash");
  world.genMs = Math.round((now() - t0) * 10) / 10;
  return { world, scene };
}

// ---------------------------------------------------------------------------------------------
// Points of interest

function randomIn(rng: Rng, edgeAt: (x: number, z: number) => number, eMax: number): Vec2 {
  for (let i = 0; i < 1000; i++) {
    const x = rng.range(-eMax, eMax);
    const z = rng.range(-eMax, eMax);
    if (edgeAt(x, z) < eMax) return [x, z];
  }
  return [0, 0];
}

function placePois(recipe: Recipe, terrain: Terrain, edgeAt: (x: number, z: number) => number, rng: Rng): Placed[] {
  const base = terrain.base;
  const slope = (x: number, z: number) => {
    const dx = (base(x + 2, z) - base(x - 2, z)) / 4;
    const dz = (base(x, z + 2) - base(x, z - 2)) / 4;
    return Math.sqrt(dx * dx + dz * dz);
  };
  const ring = (x: number, z: number, r: number) => {
    let s = 0;
    for (let k = 0; k < 8; k++) s += base(x + cos((k / 8) * TAU) * r, z + sin((k / 8) * TAU) * r);
    return s / 8;
  };
  const placed: Placed[] = [];
  const add = (kind: PoiKind, x: number, z: number, radius: number, facing: number, height: number, exclude: number) => {
    const p: Placed = { kind, pos: [x, 0, z], radius, facing, height, exclude };
    placed.push(p);
    return p;
  };
  const far = (x: number, z: number, d: number) => placed.every((p) => sq(p.pos[0] - x) + sq(p.pos[2] - z) >= d * d);

  // The one huge tree, on the most prominent of a few spots in the middle of the world.
  {
    let best: Vec2 = [0, 0];
    let bestScore = -Infinity;
    for (let i = 0; i < 24; i++) {
      const [x, z] = randomIn(rng, edgeAt, 330);
      const s = base(x, z) - ring(x, z, 60) - 4 * slope(x, z);
      if (s > bestScore) {
        bestScore = s;
        best = [x, z];
      }
    }
    add("lone-tree", best[0], best[1], 12.5, 0, 25, 4.5);
    terrain.addBump(best[0], best[1], 4, 45);
  }
  const tree = placed[0];
  // The boulder, near enough to the tree to read as its companion.
  {
    let pos: Vec2 = [tree.pos[0] + 30, tree.pos[2]];
    for (let i = 0; i < 40; i++) {
      const a = rng.range(0, TAU);
      const d = rng.range(18, 70);
      const x = tree.pos[0] + cos(a) * d;
      const z = tree.pos[2] + sin(a) * d;
      if (slope(x, z) < 0.3 && edgeAt(x, z) < 470) {
        pos = [x, z];
        break;
      }
    }
    add("boulder", pos[0], pos[1], 3, rng.range(0, TAU), 1.8, 4.6);
  }
  // The rest from the recipe's pool, each at least 150 m from the others.
  const total = rng.int(recipe.pois.min, recipe.pois.max);
  const pool = recipe.pois.pool.slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const extras = pool.slice(0, Math.max(1, total - placed.length));
  for (const kind of extras) {
    let best: { x: number; z: number; facing: number } | null = null;
    let bestScore = -Infinity;
    for (let spacing = 150; spacing >= 90 && !best; spacing -= 30) {
      for (let i = 0; i < 36; i++) {
        const [x, z] = randomIn(rng, edgeAt, 430);
        if (!far(x, z, spacing)) continue;
        const s = slope(x, z);
        let score = 0;
        let facing = rng.range(0, TAU);
        if (kind === "bench") {
          // A viewpoint: the spot with the longest fall in front of it.
          let drop = -Infinity;
          for (let k = 0; k < 12; k++) {
            const a = (k / 12) * TAU;
            const d = base(x, z) - base(x + cos(a) * 120, z + sin(a) * 120);
            if (d > drop) {
              drop = d;
              facing = a;
            }
          }
          score = drop - 30 * Math.max(0, s - 0.12);
        } else if (kind === "cairn") score = base(x, z) - ring(x, z, 40) - 8 * Math.max(0, s - 0.2);
        else if (kind === "gate") score = -s;
        else if (kind === "outcrop") score = -Math.abs(s - 0.27);
        if (score > bestScore) {
          bestScore = score;
          best = { x, z, facing };
        }
      }
    }
    if (!best) continue;
    if (kind === "bench") {
      add(kind, best.x, best.z, 1.2, best.facing, 0.9, 2);
      terrain.addLevel(best.x, best.z, 3);
    } else if (kind === "cairn") {
      add(kind, best.x, best.z, 1, best.facing, 1.5, 2.2);
      terrain.addBump(best.x, best.z, 2.2, 16);
    } else if (kind === "gate") {
      add(kind, best.x, best.z, 2, best.facing, 1.3, 0);
      terrain.addLevel(best.x, best.z, 3.5);
    } else add(kind, best.x, best.z, 6, best.facing, 2.5, 9);
  }
  return placed;
}

// ---------------------------------------------------------------------------------------------
// Grids

const EDGE_GRID = { n: 513, half: 640, step: 2.5 };

function bakeEdge(edgeAt: (x: number, z: number) => number): Float32Array {
  const g = EDGE_GRID;
  const out = new Float32Array(g.n * g.n);
  for (let iz = 0; iz < g.n; iz++) {
    const z = -g.half + iz * g.step;
    for (let ix = 0; ix < g.n; ix++) out[iz * g.n + ix] = edgeAt(-g.half + ix * g.step, z);
  }
  return out;
}

function bakeNear(terrain: Terrain): { h: Float32Array; tex: Uint16Array } {
  const { n, half, step } = NEAR;
  const h = new Float32Array(n * n);
  for (let iz = 0; iz < n; iz++) {
    const z = -half + iz * step;
    for (let ix = 0; ix < n; ix++) h[iz * n + ix] = terrain.height(-half + ix * step, z);
  }
  const tex = new Uint16Array(n * n * 4);
  for (let iz = 0; iz < n; iz++) {
    const z = -half + iz * step;
    const z0 = iz > 0 ? iz - 1 : iz;
    const z1 = iz < n - 1 ? iz + 1 : iz;
    for (let ix = 0; ix < n; ix++) {
      const x0 = ix > 0 ? ix - 1 : ix;
      const x1 = ix < n - 1 ? ix + 1 : ix;
      const dx = (h[iz * n + x1] - h[iz * n + x0]) / ((x1 - x0) * step);
      const dz = (h[z1 * n + ix] - h[z0 * n + ix]) / ((z1 - z0) * step);
      const l = Math.sqrt(dx * dx + 1 + dz * dz);
      const i = (iz * n + ix) * 4;
      tex[i] = toHalf(h[iz * n + ix]);
      tex[i + 1] = toHalf(-dx / l);
      tex[i + 2] = toHalf(-dz / l);
      // Hollows hold their green, crests dry and pale: the Laplacian over 20 m.
      const r = 16;
      const xa = ix >= r ? ix - r : 0;
      const xb = ix + r < n ? ix + r : n - 1;
      const za = iz >= r ? iz - r : 0;
      const zb = iz + r < n ? iz + r : n - 1;
      const lap = (h[iz * n + xa] + h[iz * n + xb] + h[za * n + ix] + h[zb * n + ix] - 4 * h[iz * n + ix]) / sq(r * step);
      const t = terrain.tone(-half + ix * step, z) - Math.max(-0.3, Math.min(0.3, lap * 45));
      tex[i + 3] = toHalf(t < 0 ? 0 : t > 1 ? 1 : t);
    }
  }
  return { h, tex };
}

function bakeFar(terrain: Terrain): { h: Float32Array; tex: Uint16Array } {
  const { n, half, step } = FAR;
  const h = new Float32Array(n * n);
  for (let iz = 0; iz < n; iz++) {
    const z = -half + iz * step;
    for (let ix = 0; ix < n; ix++) h[iz * n + ix] = terrain.height(-half + ix * step, z);
  }
  const tex = new Uint16Array(n * n * 4);
  for (let iz = 0; iz < n; iz++) {
    const z = -half + iz * step;
    const z0 = iz > 0 ? iz - 1 : iz;
    const z1 = iz < n - 1 ? iz + 1 : iz;
    for (let ix = 0; ix < n; ix++) {
      const x0 = ix > 0 ? ix - 1 : ix;
      const x1 = ix < n - 1 ? ix + 1 : ix;
      const dx = (h[iz * n + x1] - h[iz * n + x0]) / ((x1 - x0) * step);
      const dz = (h[z1 * n + ix] - h[z0 * n + ix]) / ((z1 - z0) * step);
      const l = Math.sqrt(dx * dx + 1 + dz * dz);
      const i = (iz * n + ix) * 4;
      tex[i] = toHalf(h[iz * n + ix]);
      tex[i + 1] = toHalf(-dx / l);
      tex[i + 2] = toHalf(-dz / l);
      tex[i + 3] = toHalf(terrain.woods(-half + ix * step, z));
    }
  }
  return { h, tex };
}

// ---------------------------------------------------------------------------------------------
// The footpath: a Catmull-Rom spline through the points of interest. Each end runs out
// toward the edge, turns along it and curves back in (PRD p.8: "the path gently curves you
// back"), fading as it goes.

type Path = { pts: Vec3[]; flat: number[]; fade: number[] };

function catmull(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const t2 = t * t;
  const t3 = t2 * t;
  const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  return [f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])];
}

/** The point along a ray from `from` in direction `dir` where the edge distance reaches `e`. */
function toEdge(eAt: (x: number, z: number) => number, from: Vec2, dir: Vec2, e: number): Vec2 {
  let lo = 0;
  let hi = 1400;
  for (let k = 0; k < 40; k++) {
    const m = (lo + hi) / 2;
    if (eAt(from[0] + dir[0] * m, from[1] + dir[1] * m) < e) lo = m;
    else hi = m;
  }
  return [from[0] + dir[0] * lo, from[1] + dir[1] * lo];
}

function buildPath(pois: Placed[], eAt: (x: number, z: number) => number, hAt: (x: number, z: number) => number, rng: Rng): Path {
  // Visit order: nearest neighbour, starting from the point of interest nearest the edge.
  const left = pois.slice();
  left.sort((a, b) => eAt(b.pos[0], b.pos[2]) - eAt(a.pos[0], a.pos[2]));
  const order: Placed[] = [left.shift()!];
  while (left.length) {
    const last = order[order.length - 1];
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i < left.length; i++) {
      const d = sq(left[i].pos[0] - last.pos[0]) + sq(left[i].pos[2] - last.pos[2]);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    order.push(left.splice(bi, 1)[0]);
  }
  const unit = (x: number, z: number): Vec2 => {
    const l = Math.sqrt(x * x + z * z) || 1;
    return [x / l, z / l];
  };
  const hook = (p: Placed, side: number): Vec2[] => {
    const u = unit(p.pos[0], p.pos[2]);
    const out = toEdge(eAt, [p.pos[0], p.pos[2]], u, 528);
    const v: Vec2 = [-u[1] * side, u[0] * side];
    const along0: Vec2 = [out[0] + v[0] * 55 + u[0] * 14, out[1] + v[1] * 55 + u[1] * 14];
    const along = toEdge(eAt, [0, 0], unit(along0[0], along0[1]), 542);
    const back0: Vec2 = [along[0] + v[0] * 50, along[1] + v[1] * 50];
    const back = toEdge(eAt, [0, 0], unit(back0[0], back0[1]), 492);
    return [back, along, out];
  };
  const ctrl: Vec2[] = [];
  ctrl.push(...hook(order[0], rng.next() < 0.5 ? 1 : -1));
  for (let i = 0; i < order.length; i++) {
    const p = order[i];
    if (p.kind === "gate") {
      ctrl.push([p.pos[0], p.pos[2]]);
      continue;
    }
    const prev = i > 0 ? order[i - 1].pos : [ctrl[ctrl.length - 1][0], 0, ctrl[ctrl.length - 1][1]];
    const next = i < order.length - 1 ? order[i + 1].pos : [0, 0, 0];
    const t = unit(next[0] - prev[0], next[2] - prev[2]);
    const side = rng.next() < 0.5 ? 1 : -1;
    const off = p.exclude + 3.5;
    ctrl.push([p.pos[0] - t[1] * side * off, p.pos[2] + t[0] * side * off]);
  }
  const endHook = hook(order[order.length - 1], rng.next() < 0.5 ? 1 : -1);
  ctrl.push(endHook[2], endHook[1], endHook[0]);
  // Meander: long legs get a point or two pushed off the straight line.
  const meander: Vec2[] = [ctrl[0]];
  for (let i = 1; i < ctrl.length; i++) {
    const a = ctrl[i - 1];
    const b = ctrl[i];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.sqrt(dx * dx + dz * dz);
    const k = Math.floor(len / 70);
    for (let j = 1; j <= k; j++) {
      const t = j / (k + 1);
      const s = rng.range(-0.12, 0.12) * Math.min(len, 160);
      meander.push([a[0] + dx * t - (dz / len) * s, a[1] + dz * t + (dx / len) * s]);
    }
    meander.push(b);
  }
  // Sample the spline finely, push it clear of the solid points of interest, then resample
  // every 2 m.
  const fine: Vec2[] = [];
  const P = (i: number) => meander[Math.max(0, Math.min(meander.length - 1, i))];
  for (let i = 0; i < meander.length - 1; i++) {
    const a = P(i);
    const b = P(i + 1);
    const steps = Math.max(2, Math.ceil(Math.sqrt(sq(b[0] - a[0]) + sq(b[1] - a[1])) / 0.5));
    for (let s = 0; s < steps; s++) fine.push(catmull(P(i - 1), a, b, P(i + 2), s / steps));
  }
  fine.push(meander[meander.length - 1]);
  for (const q of fine) {
    for (const p of pois) {
      if (!p.exclude) continue;
      const dx = q[0] - p.pos[0];
      const dz = q[1] - p.pos[2];
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < p.exclude && d > 1e-6) {
        q[0] = p.pos[0] + (dx / d) * p.exclude;
        q[1] = p.pos[2] + (dz / d) * p.exclude;
      }
    }
  }
  const pts: Vec3[] = [];
  let carry = 0;
  pts.push([fine[0][0], hAt(fine[0][0], fine[0][1]), fine[0][1]]);
  for (let i = 1; i < fine.length; i++) {
    const a = fine[i - 1];
    const b = fine[i];
    const seg = Math.sqrt(sq(b[0] - a[0]) + sq(b[1] - a[1]));
    let s = 2 - carry;
    while (s <= seg) {
      const t = s / seg;
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[1] + (b[1] - a[1]) * t;
      pts.push([x, hAt(x, z), z]);
      s += 2;
    }
    carry = seg - (s - 2);
  }
  // Fade: the last 60 m at each end wear away to nothing.
  const fade = pts.map((_, i) => smoothstep(0, 60, Math.min(i, pts.length - 1 - i) * 2));
  return { pts, flat: pts.flat(), fade };
}

/** Coarse bucket index over the path, for distance queries. */
function pathIndex(path: Path) {
  const cell = 16;
  const buckets = new Map<number, number[]>();
  const key = (ix: number, iz: number) => (ix + 512) * 4096 + (iz + 512);
  path.pts.forEach((p, i) => {
    const k = key(Math.floor(p[0] / cell), Math.floor(p[2] / cell));
    const b = buckets.get(k);
    if (b) b.push(i);
    else buckets.set(k, [i]);
  });
  /** Distance to the path centreline (up to `max`), and the nearest point's index. */
  return (x: number, z: number, max = 16): { d: number; i: number } => {
    const r = Math.ceil(max / cell);
    const cx = Math.floor(x / cell);
    const cz = Math.floor(z / cell);
    let best = max;
    let bi = -1;
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const b = buckets.get(key(cx + dx, cz + dz));
        if (!b) continue;
        for (const i of b) {
          const p = path.pts[i];
          const d = Math.sqrt(sq(p[0] - x) + sq(p[2] - z));
          if (d < best) {
            best = d;
            bi = i;
          }
        }
      }
    }
    return { d: best, i: bi };
  };
}

// ---------------------------------------------------------------------------------------------
// Props

/** A box yaw (three's Y rotation) that lays the box's x axis along (dx, dz). */
const yawAlong = (dx: number, dz: number) => atan2(-dz, dx);

function placeGate(
  poi: Placed,
  path: Path,
  pathNear: ReturnType<typeof pathIndex>,
  hAt: (x: number, z: number) => number,
  rng: Rng,
  boxes: Box[],
  walls: number[][],
) {
  // Stand the gate across the path where it passes, its leaf swung open against the wall.
  let bi = 0;
  let bd = Infinity;
  path.pts.forEach((p, i) => {
    const d = sq(p[0] - poi.pos[0]) + sq(p[2] - poi.pos[2]);
    if (d < bd) {
      bd = d;
      bi = i;
    }
  });
  const a = path.pts[Math.max(0, bi - 2)];
  const b = path.pts[Math.min(path.pts.length - 1, bi + 2)];
  const tl = Math.sqrt(sq(b[0] - a[0]) + sq(b[2] - a[2])) || 1;
  const t: Vec2 = [(b[0] - a[0]) / tl, (b[2] - a[2]) / tl];
  const n: Vec2 = [-t[1], t[0]];
  const c = path.pts[bi];
  poi.pos = [c[0], hAt(c[0], c[2]), c[2]];
  poi.facing = atan2(t[1], t[0]);
  const post = (s: number): Vec3 => {
    const x = c[0] + n[0] * 1.7 * s;
    const z = c[2] + n[1] * 1.7 * s;
    return [x, hAt(x, z), z];
  };
  const pa = post(-1);
  const pb = post(1);
  for (const p of [pa, pb]) boxes.push({ kind: "post", c: [p[0], p[1] + 0.62, p[2]], half: [0.11, 0.72, 0.11], yaw: yawAlong(t[0], t[1]) });
  // The leaf, hinged on post A and swung about 100 degrees open, away from the walker's way.
  const open = (100 * PI) / 180;
  const la = atan2(n[1], n[0]) + open * (rng.next() < 0.5 ? 1 : -1);
  const ld: Vec2 = [cos(la), sin(la)];
  const lc: Vec3 = [pa[0] + ld[0] * 1.62, 0, pa[2] + ld[1] * 1.62];
  lc[1] = Math.max(pa[1], hAt(lc[0], lc[2])) + 0.62;
  boxes.push({ kind: "gate-rail", c: lc, half: [1.55, 0.55, 0.045], yaw: yawAlong(ld[0], ld[1]) });
  // Dry-stone walls run off both posts, following the ground, tumbled in places.
  // Past the posts, a wall that meets the path again (where it bends back) leaves a gap.
  const crossing = (x: number, z: number) => sq(x - c[0]) + sq(z - c[2]) > 16 && pathNear(x, z, 2.5).i >= 0;
  for (const s of [-1, 1]) {
    const start = s < 0 ? pa : pb;
    wall(walls, boxes, [start[0] + n[0] * 0.25 * s, start[2] + n[1] * 0.25 * s], [n[0] * s, n[1] * s], rng.range(12, 34), hAt, rng, crossing);
  }
}

/** A dry-stone wall from `from` heading `dir`, every 1.5 m, its line drifting a little. */
function wall(
  walls: number[][],
  boxes: Box[],
  from: Vec2,
  dir: Vec2,
  length: number,
  hAt: (x: number, z: number) => number,
  rng: Rng,
  skip: ((x: number, z: number) => boolean) | null,
  gapAt = 0.93,
) {
  const full = rng.range(1.1, 1.35);
  let a = atan2(dir[1], dir[0]);
  let x = from[0];
  let z = from[1];
  let line: number[] = [];
  const made: number[][] = [];
  const flush = () => {
    if (line.length >= 8) {
      // Every line's ends have tumbled: each steps down over its last two points to a low heap,
      // so a walker rounding a wall's end passes rubble at shin height, not a stump at the
      // hip that reads as the figure standing in the wall (round 1 of the gate, 9d242d).
      const n = line.length / 4;
      for (let k = 0; k < Math.min(2, n); k++) {
        const top = full * (k === 0 ? 0.15 : 0.6);
        for (const j of [k, n - 1 - k]) line[j * 4 + 3] = Math.min(line[j * 4 + 3], top);
      }
      made.push(line);
    }
    line = [];
  };
  const phase = rng.range(0, 100);
  const steps = Math.ceil(length / 1.5);
  for (let i = 0; i <= steps; i++) {
    const s = i * 1.5;
    // Tumbled stretches and gaps: a slow profile with a few clean breaks.
    const ruin = 0.5 + 0.5 * sin(s / 7 + phase) * cos(s / 3.1 + phase * 0.7);
    const gap = ruin > gapAt || (skip !== null && skip(x, z));
    if (gap) flush();
    else {
      const h = full * (1 - 0.62 * smoothstep(0.55, 0.9, ruin));
      line.push(x, hAt(x, z), z, h);
    }
    a += rng.range(-0.06, 0.06);
    x += cos(a) * 1.5;
    z += sin(a) * 1.5;
  }
  flush();
  // Colliders: boxes along each segment, from the lower end's ground up to the lower top. A
  // segment whose height changes (a tumble) gets one box per 0.15 m of change, so the boxes
  // step down with the stones' top (props.ts drops the upper courses the same way).
  for (const l of made) {
    walls.push(l);
    for (let i = 0; i + 4 < l.length; i += 4) {
      const [ax, ay, az, ah, bx, by, bz, bh] = l.slice(i, i + 8);
      const parts = Math.max(1, Math.ceil(Math.abs(bh - ah) / 0.15 - 1e-9));
      for (let p = 0; p < parts; p++) {
        const t0 = p / parts;
        const t1 = (p + 1) / parts;
        const x0 = ax + (bx - ax) * t0;
        const z0 = az + (bz - az) * t0;
        const x1 = ax + (bx - ax) * t1;
        const z1 = az + (bz - az) * t1;
        const h = Math.min(ah + (bh - ah) * t0, ah + (bh - ah) * t1);
        const y = Math.min(ay + (by - ay) * t0, ay + (by - ay) * t1);
        const len = Math.sqrt(sq(x1 - x0) + sq(z1 - z0));
        boxes.push({ kind: "wall", c: [(x0 + x1) / 2, y + h / 2 - 0.1, (z0 + z1) / 2], half: [len / 2 + 0.05, h / 2 + 0.1, 0.32], yaw: yawAlong(x1 - x0, z1 - z0) });
      }
    }
  }
}

function placeFreeWalls(
  pois: Placed[],
  terrain: Terrain,
  eAt: (x: number, z: number) => number,
  hAt: (x: number, z: number) => number,
  pathNear: ReturnType<typeof pathIndex>,
  rng: Rng,
  boxes: Box[],
  walls: number[][],
) {
  // Old field walls, mostly tumbled: the meadow was farmed once. Most run along the
  // contours and a third straight down the slope, the way field boundaries do, so their long
  // lines break a kilometre of grass into fields a walker can read from anywhere in it
  // (tools/view-coverage.mjs). Gaps, about one every 25 m, keep every field open.
  const count = rng.int(14, 18);
  const clear = (x: number, z: number) =>
    pathNear(x, z, 3).i >= 0 || eAt(x, z) > 524 || pois.some((p) => sq(p.pos[0] - x) + sq(p.pos[2] - z) < sq(p.exclude + 6));
  for (let k = 0; k < count; k++) {
    for (let tries = 0; tries < 30; tries++) {
      const [x, z] = randomIn(rng, eAt, 505);
      if (clear(x, z)) continue;
      const gx = terrain.base(x + 2, z) - terrain.base(x - 2, z);
      const gz = terrain.base(x, z + 2) - terrain.base(x, z - 2);
      const gl = Math.sqrt(gx * gx + gz * gz) || 1;
      const dir: Vec2 = k % 3 === 2 ? [gx / gl, gz / gl] : [-gz / gl, gx / gl];
      const s = rng.next() < 0.5 ? 1 : -1;
      wall(walls, boxes, [x, z], [dir[0] * s, dir[1] * s], rng.range(160, 380), hAt, rng, clear, 0.86);
      break;
    }
  }
}

function placeBench(poi: Placed, hAt: (x: number, z: number) => number, boxes: Box[]) {
  // A plank bench on two stone blocks, facing the view.
  const f: Vec2 = [cos(poi.facing), sin(poi.facing)];
  const along: Vec2 = [-f[1], f[0]];
  const y = hAt(poi.pos[0], poi.pos[2]);
  const yaw = yawAlong(along[0], along[1]);
  boxes.push({ kind: "bench-seat", c: [poi.pos[0], y + 0.43, poi.pos[2]], half: [0.95, 0.045, 0.21], yaw });
  for (const s of [-0.68, 0.68]) {
    const x = poi.pos[0] + along[0] * s;
    const z = poi.pos[2] + along[1] * s;
    boxes.push({ kind: "bench-leg", c: [x, y + 0.17, z], half: [0.13, 0.25, 0.19], yaw });
  }
}

function sinkTo(hAt: (x: number, z: number) => number, x: number, z: number, r: number): number {
  let m = hAt(x, z);
  for (let k = 0; k < 8; k++) m = Math.min(m, hAt(x + cos((k / 8) * TAU) * r, z + sin((k / 8) * TAU) * r));
  return m;
}

function placeBoulder(poi: Placed, hAt: (x: number, z: number) => number, rng: Rng): Rock {
  // A glacial erratic about three metres tall: the recipe's second landmark has to read
  // from across the meadow, over the tall grass, not as a pebble beside the tree.
  const R = rng.range(2.8, 3.4);
  const r: Vec3 = [R * 1.1, R * 0.78, R * 0.92];
  const g = sinkTo(hAt, poi.pos[0], poi.pos[2], R * 0.8);
  const cy = g + 0.5 * r[1];
  const rock = makeRock("boulder", [poi.pos[0], cy, poi.pos[2]], r, poi.facing, rockPlanes(rng, 20), 5);
  poi.radius = R * 1.12;
  poi.height = cy + rock.top - hAt(poi.pos[0], poi.pos[2]);
  return rock;
}

function placeCairn(poi: Placed, hAt: (x: number, z: number) => number, rng: Rng): Rock[] {
  const out: Rock[] = [];
  const g = sinkTo(hAt, poi.pos[0], poi.pos[2], 0.5);
  let y = g - 0.06;
  let r = rng.range(0.5, 0.62);
  const n = rng.int(5, 7);
  for (let i = 0; i < n; i++) {
    const ry = r * rng.range(0.32, 0.42);
    const c: Vec3 = [poi.pos[0] + rng.range(-0.06, 0.06), y + ry * 0.85, poi.pos[2] + rng.range(-0.06, 0.06)];
    out.push(makeRock("cairn", c, [r, ry, r * rng.range(0.8, 1)], rng.range(0, TAU), rockPlanes(rng, 8, 0.76, 0.9), 3));
    y += ry * 1.6;
    r *= rng.range(0.74, 0.86);
  }
  poi.height = y - g;
  return out;
}

function placeOutcrop(poi: Placed, hAt: (x: number, z: number) => number, slopeAt: (x: number, z: number) => number, rng: Rng): Rock[] {
  const out: Rock[] = [];
  const n = rng.int(3, 6);
  for (let i = 0; i < n; i++) {
    const a = rng.range(0, TAU);
    const d = i === 0 ? 0 : rng.range(1.5, 5.5);
    const x = poi.pos[0] + cos(a) * d;
    const z = poi.pos[2] + sin(a) * d;
    const R = i === 0 ? rng.range(1.6, 2.2) : rng.range(0.7, 1.5);
    const r: Vec3 = [R * rng.range(0.9, 1.2), R * rng.range(0.5, 0.8), R * rng.range(0.75, 1)];
    const g = sinkTo(hAt, x, z, R * 0.7);
    out.push(makeRock("outcrop", [x, g + r[1] * (0.25 + 0.2 * Math.min(1, slopeAt(x, z))), z], r, rng.range(0, TAU), rockPlanes(rng, 14), 4));
  }
  return out;
}

function placeFieldRocks(
  pois: Placed[],
  eAt: (x: number, z: number) => number,
  hAt: (x: number, z: number) => number,
  pathNear: ReturnType<typeof pathIndex>,
  boxes: Box[],
  rng: Rng,
  rocks: Rock[],
) {
  // Scattered stones, clustered rather than even: a slow density field, more near the
  // boulder and the outcrops, none on the path or under the tree's trunk.
  const nR: Noise2 = createNoise2(rng.u32());
  const want = rng.int(50, 110);
  const near = (x: number, z: number) => {
    let k = 0;
    for (const p of pois) {
      if (p.kind !== "boulder" && p.kind !== "outcrop") continue;
      const d2 = sq(p.pos[0] - x) + sq(p.pos[2] - z);
      k = Math.max(k, exp(-d2 / (30 * 30)));
    }
    return k;
  };
  const blocked = (x: number, z: number, r: number) => {
    for (const p of pois) {
      const lim = p.kind === "lone-tree" ? 6 : p.kind === "bench" || p.kind === "gate" ? 4.5 : p.kind === "boulder" ? p.radius + 0.6 : 0;
      if (lim && sq(p.pos[0] - x) + sq(p.pos[2] - z) < sq(lim + r)) return true;
    }
    for (const b of boxes) if (sq(b.c[0] - x) + sq(b.c[2] - z) < sq(b.half[0] + r + 0.8)) return true;
    for (const q of rocks) if (sq(q.c[0] - x) + sq(q.c[2] - z) < sq(Math.max(q.r[0], q.r[2]) + r + 0.4)) return true;
    return false;
  };
  // Clusters first: one stone standing clear of the tall grass (one to two metres) with
  // smaller ones around it, 30 to 40 clusters at least 70 m apart, so open ground always has
  // something at human scale in the middle distance to walk toward or sit on. Of a few candidate spots each
  // takes the most prominent, so stones crown the rises, where they break the skyline and
  // read from across the meadow, rather than sinking into the hollows' tall grass.
  const prominence = (x: number, z: number) => {
    let m = 0;
    for (let k = 0; k < 8; k++) m += hAt(x + cos((k / 8) * TAU) * 35, z + sin((k / 8) * TAU) * 35);
    return hAt(x, z) - m / 8;
  };
  const clusters = rng.int(30, 40);
  for (let k = 0, tries = 0; k < clusters && tries < clusters * 40; tries++) {
    let best: Vec2 | null = null;
    let bestP = -Infinity;
    for (let c = 0; c < 4; c++) {
      const [x, z] = randomIn(rng, eAt, 518);
      if (pathNear(x, z, 6).i >= 0 || blocked(x, z, 4)) continue;
      if (rocks.some((q) => q.kind === "field" && sq(q.c[0] - x) + sq(q.c[2] - z) < 70 * 70)) continue;
      const pr = prominence(x, z) + rng.range(0, 1.5);
      if (pr > bestP) {
        bestP = pr;
        best = [x, z];
      }
    }
    if (!best) continue;
    const [cx, cz] = best;
    const m = rng.int(3, 7);
    for (let i = 0; i < m; i++) {
      const a = rng.range(0, TAU);
      const d = i === 0 ? 0 : rng.range(1.6, 6);
      const x = cx + cos(a) * d;
      const z = cz + sin(a) * d;
      const R = i === 0 ? rng.range(1.2, 1.75) : i < 3 ? rng.range(0.6, 1.05) : rng.range(0.25, 0.5);
      if (i > 0 && blocked(x, z, R)) continue;
      const r: Vec3 = [R, R * (i === 0 ? rng.range(0.7, 0.92) : rng.range(0.5, 0.8)), R * rng.range(0.75, 1.05)];
      const g = sinkTo(hAt, x, z, R * 0.7);
      rocks.push(makeRock("field", [x, g + r[1] * (i === 0 ? rng.range(0.28, 0.42) : rng.range(0.12, 0.35)), z], r, rng.range(0, TAU), rockPlanes(rng, rng.int(9, 14), 0.7, 0.88), R > 0.9 ? 4 : 3));
    }
    k++;
  }
  let placed = 0;
  for (let tries = 0; tries < want * 60 && placed < want; tries++) {
    const [x, z] = randomIn(rng, eAt, 515);
    const density = Math.max(smoothstep(0.05, 0.45, fbm(nR, x / 140, z / 140, 3)), near(x, z));
    if (rng.next() > density) continue;
    const u = rng.next();
    const R = rng.next() < 0.06 ? rng.range(0.95, 1.45) : 0.2 + 0.75 * u * u * u;
    if (pathNear(x, z, 2.4 + R).i >= 0 || blocked(x, z, R)) continue;
    const r: Vec3 = [R, R * rng.range(0.5, 0.85), R * rng.range(0.75, 1.1)];
    const g = sinkTo(hAt, x, z, R * 0.7);
    rocks.push(makeRock("field", [x, g + r[1] * rng.range(0.05, 0.35), z], r, rng.range(0, TAU), rockPlanes(rng, rng.int(8, 14), 0.7, 0.88), R > 0.9 ? 4 : 3));
    placed++;
  }
}

// ---------------------------------------------------------------------------------------------
// Seats and the accent

/** How far from `o` along `d` the rocks around it reach, below `maxY` (hull points). */
function reachAlong(rocks: Rock[], o: Vec3, d: Vec2, maxY: number, floor: number): number {
  let reach = floor;
  for (const r of rocks) {
    if (sq(r.c[0] - o[0]) + sq(r.c[2] - o[2]) > sq(Math.max(r.r[0], r.r[2]) + 8)) continue;
    for (let k = 0; k < r.hull.length; k += 3) {
      if (r.hull[k + 1] > maxY) continue;
      const along = (r.hull[k] - o[0]) * d[0] + (r.hull[k + 2] - o[2]) * d[1];
      const across = Math.abs((r.hull[k] - o[0]) * -d[1] + (r.hull[k + 2] - o[2]) * d[0]);
      if (across < 0.45 && along > reach) reach = along;
    }
  }
  return reach;
}

function placeSeats(pois: Placed[], rocks: Rock[], boxes: Box[], terrain: Terrain, hAt: (x: number, z: number) => number): Seat[] {
  const seats: Seat[] = [];
  const view = atan2(terrain.fall[1], terrain.fall[0]);
  pois.forEach((p, i) => {
    if (p.kind === "bench") {
      const b = boxes.find((q) => q.kind === "bench-seat" && Math.abs(q.c[0] - p.pos[0]) < 0.01 && Math.abs(q.c[2] - p.pos[2]) < 0.01);
      if (b) seats.push({ kind: "bench", pos: [b.c[0], b.c[1] + b.half[1], b.c[2]], facing: p.facing, poi: i, reach: SIT_REACH });
    }
    if (p.kind === "lone-tree" || p.kind === "boulder") {
      // At the foot, back to the trunk or the stone: one facing the fall of the land, one
      // turned a quarter away from it.
      for (const turn of [0, PI / 2]) {
        const a = view + turn;
        const d: Vec2 = [cos(a), sin(a)];
        const reach = p.kind === "lone-tree" ? 1.5 : reachAlong(rocks, p.pos, d, p.pos[1] + 0.9, 0.5) + 0.3;
        const x = p.pos[0] + d[0] * reach;
        const z = p.pos[2] + d[1] * reach;
        seats.push({ kind: "foot", pos: [x, hAt(x, z), z], facing: a, poi: i, reach: SIT_REACH });
      }
    }
  });
  return seats;
}

function placeAccent(
  recipe: Recipe,
  color: number,
  pois: Placed[],
  rocks: Rock[],
  path: Path,
  sun: Vec3,
  hAt: (x: number, z: number) => number,
  rng: Rng,
): Accent {
  // The one warm accent rests against one of the points of interest, on the side toward the
  // path so a walker comes upon it, turned a little toward the sun so its lit face shows.
  const choices = pois.map((p, i) => ({ p, i })).filter(({ p }) => recipe.accent.near.includes(p.kind) && p.kind !== "gate" && p.kind !== "bench");
  const { p, i } = choices[rng.int(0, choices.length - 1)];
  let bi = 0;
  let bd = Infinity;
  path.pts.forEach((q, k) => {
    const d = sq(q[0] - p.pos[0]) + sq(q[2] - p.pos[2]);
    if (d < bd) {
      bd = d;
      bi = k;
    }
  });
  const toPath = atan2(path.pts[bi][2] - p.pos[2], path.pts[bi][0] - p.pos[0]);
  const sunAz = atan2(sun[2], sun[0]);
  let turn = sunAz - toPath;
  while (turn > PI) turn -= TAU;
  while (turn < -PI) turn += TAU;
  const a = toPath + Math.max(-0.7, Math.min(0.7, turn * 0.5)) + rng.range(-0.15, 0.15);
  const d: Vec2 = [cos(a), sin(a)];
  // How far out the thing it leans on reaches, at pack height.
  const reach = p.kind === "lone-tree" ? 1.18 : reachAlong(rocks, p.pos, d, hAt(p.pos[0], p.pos[2]) + 0.9, 0.4);
  const x = p.pos[0] + d[0] * (reach + 0.17);
  const z = p.pos[2] + d[1] * (reach + 0.17);
  // The pack's face looks away from what it leans on; yaw turns +z onto that direction.
  return { poi: i, pos: [x, hAt(x, z) - 0.02, z], yaw: atan2(d[0], d[1]), lean: (7 * PI) / 180, color };
}

function packBox(a: Accent): Box {
  // Same rotation as the pack mesh: yaw about +y, so local z is the pack's face.
  const fx = sin(a.yaw);
  const fz = cos(a.yaw);
  return { kind: "pack", c: [a.pos[0] + fx * 0.15, a.pos[1] + 0.32, a.pos[2] + fz * 0.15], half: [0.22, 0.32, 0.15], yaw: a.yaw };
}

// ---------------------------------------------------------------------------------------------
// Flora: R wildflower density, G lushness, B distance to the path (0 to 8 m), A dryness.

function bakeFlora(
  recipe: Recipe,
  pois: Placed[],
  rocks: Rock[],
  walls: number[][],
  path: Path,
  eAt: (x: number, z: number) => number,
  rng: Rng,
): Uint8Array {
  const { n, half } = FLORA;
  const step = (2 * half) / n;
  const out = new Uint8Array(n * n * 4);
  const fl = recipe.flora.flowers;
  const nE: Noise2 = createNoise2(rng.u32());
  const nB: Noise2 = createNoise2(rng.u32());
  const nL: Noise2 = createNoise2(rng.u32());
  const nD: Noise2 = createNoise2(rng.u32());
  const nM: Noise2 = createNoise2(rng.u32());
  // Drifts placed as framing around each point of interest, plus the noise's own patches.
  const drifts: number[] = [];
  for (const p of pois) {
    const k = rng.int(2, 4);
    for (let i = 0; i < k; i++) {
      const a = rng.range(0, TAU);
      const d = rng.range(p.radius + 4, p.radius + 26);
      drifts.push(p.pos[0] + cos(a) * d, p.pos[2] + sin(a) * d, rng.range(3, 7));
    }
  }
  // Path distance, stamped segment by segment, widened where the path fades out.
  const pathD = new Float32Array(n * n).fill(8);
  const pts = path.pts;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const extra = (1 - path.fade[i]) * 8;
    if (extra >= 8) continue;
    const reach = 8 - extra;
    const x0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - reach + half) / step));
    const x1 = Math.min(n - 1, Math.ceil((Math.max(a[0], b[0]) + reach + half) / step));
    const z0 = Math.max(0, Math.floor((Math.min(a[2], b[2]) - reach + half) / step));
    const z1 = Math.min(n - 1, Math.ceil((Math.max(a[2], b[2]) + reach + half) / step));
    const ex = b[0] - a[0];
    const ez = b[2] - a[2];
    const el = ex * ex + ez * ez || 1;
    for (let iz = z0; iz <= z1; iz++) {
      const z = -half + (iz + 0.5) * step;
      for (let ix = x0; ix <= x1; ix++) {
        const x = -half + (ix + 0.5) * step;
        let t = ((x - a[0]) * ex + (z - a[2]) * ez) / el;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const dx = x - (a[0] + ex * t);
        const dz = z - (a[2] + ez * t);
        const d = Math.sqrt(dx * dx + dz * dz) + extra;
        const k = iz * n + ix;
        if (d < pathD[k]) pathD[k] = d;
      }
    }
  }
  // Rock footprints: no flowers under stone. Around stones and along the walls the grass
  // is grazed short (sheep shelter there), so the stone stands clear of the tall grass and
  // reads from a distance instead of drowning in it. stoneD is metres from the nearest
  // stone's edge, up to APRON.
  const APRON = 3;
  const bare = new Uint8Array(n * n);
  const stoneD = new Float32Array(n * n).fill(APRON);
  const stamp = (cx: number, cz: number, R: number) => {
    const reach = R + APRON;
    const x0 = Math.max(0, Math.floor((cx - reach + half) / step));
    const x1 = Math.min(n - 1, Math.ceil((cx + reach + half) / step));
    const z0 = Math.max(0, Math.floor((cz - reach + half) / step));
    const z1 = Math.min(n - 1, Math.ceil((cz + reach + half) / step));
    for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
      const x = -half + (ix + 0.5) * step;
      const z = -half + (iz + 0.5) * step;
      const d = Math.sqrt(sq(x - cx) + sq(z - cz)) - R;
      const k = iz * n + ix;
      if (d < stoneD[k]) stoneD[k] = d;
    }
  };
  for (const r of rocks) {
    const R = Math.max(r.r[0], r.r[2]) * 0.9;
    stamp(r.c[0], r.c[2], R);
    const x0 = Math.max(0, Math.floor((r.c[0] - R + half) / step));
    const x1 = Math.min(n - 1, Math.ceil((r.c[0] + R + half) / step));
    const z0 = Math.max(0, Math.floor((r.c[2] - R + half) / step));
    const z1 = Math.min(n - 1, Math.ceil((r.c[2] + R + half) / step));
    for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
      const x = -half + (ix + 0.5) * step;
      const z = -half + (iz + 0.5) * step;
      if (sq(x - r.c[0]) + sq(z - r.c[2]) < R * R) bare[iz * n + ix] = 1;
    }
  }
  for (const l of walls) for (let i = 0; i < l.length; i += 4) stamp(l[i], l[i + 2], 0.45);
  for (let iz = 0; iz < n; iz++) {
    const z = -half + (iz + 0.5) * step;
    for (let ix = 0; ix < n; ix++) {
      const x = -half + (ix + 0.5) * step;
      const k = iz * n + ix;
      const e = eAt(x, z);
      const thin = 1 - smoothstep(EDGE.steerFrom, EDGE.steerFrom + 35, e);
      const pd = pathD[k];
      const worn = 1 - smoothstep(0.5, 1.7, pd);
      // Wildflowers: the noise's drifts, the placed drifts, and a verge along the path.
      const patches = fbm(nE, x / fl.drift + 40, z / fl.drift - 13, 3);
      const fine = nB(x / 4.3 + 9, z / 4.3 - 4);
      let placed = 0;
      for (let i = 0; i < drifts.length; i += 3) {
        const dx = x - drifts[i];
        const dz = z - drifts[i + 1];
        const r2 = drifts[i + 2] * drifts[i + 2];
        const d2 = dx * dx + dz * dz;
        if (d2 < 9 * r2) placed = Math.max(placed, exp(-d2 / r2));
      }
      const verge = smoothstep(1.4, 2.2, pd) * (1 - smoothstep(2.8, 4.5, pd)) * smoothstep(-0.2, 0.4, fine);
      let flowers = Math.max(smoothstep(-0.12, 0.34, patches + 0.2 * fine), 0.7 * smoothstep(0.15, 0.75, placed + 0.3 * fine), 0.6 * verge);
      // Over a few hundred metres the meadow swings between flower-rich stretches and
      // plainer grass, so crossing it changes as you go instead of repeating one patch.
      const sweep = smoothstep(-0.35, 0.45, fbm(nM, x / 260 - 21, z / 260 + 8, 2));
      flowers *= 0.4 + 0.8 * sweep;
      flowers = Math.max(flowers, 0.7 * smoothstep(0.15, 0.75, placed + 0.3 * fine));
      flowers = Math.max(flowers, fl.scatter * smoothstep(0.3, 0.9, fine));
      flowers *= (1 - worn) * thin * (bare[k] ? 0 : 1);
      // Tall grass in sweeps, shorter on the dry rises, but never bald: below about half
      // lushness the grass thins until the smooth ground under it reads as a mown lawn.
      const lushN = 0.5 + 0.5 * smoothstep(-0.5, 0.6, fbm(nL, x / 70, z / 70, 2));
      const grazed = 0.22 + 0.78 * smoothstep(0, APRON, stoneD[k]);
      const lush = lushN * (1 - 0.85 * worn) * thin * grazed;
      const dry = smoothstep(0.15, 0.6, fbm(nD, x / 90 + 3, z / 90 - 7, 2));
      const o = k * 4;
      out[o] = Math.round(Math.max(0, Math.min(1, flowers)) * 255);
      out[o + 1] = Math.round(Math.max(0, Math.min(1, lush)) * 255);
      out[o + 2] = Math.round(Math.min(1, pd / 8) * 255);
      out[o + 3] = Math.round(dry * 255);
    }
  }
  return out;
}


// ---------------------------------------------------------------------------------------------
// Woods on the far hills: rings out from the core, spacing growing with distance so a mass
// keeps a similar size on screen. x, y, z, size, tone, variant per card.

function placeWoods(terrain: Terrain, hAt: (x: number, z: number) => number, rng: Rng): Float32Array {
  const out: number[] = [];
  let r = 760;
  while (r < 2400) {
    const ds = Math.max(8, 0.012 * r);
    const n = Math.floor((TAU * r) / ds);
    const a0 = rng.next() * TAU;
    for (let i = 0; i < n; i++) {
      const a = a0 + ((i + rng.range(-0.4, 0.4)) * TAU) / n;
      const rr = r + rng.range(-0.45, 0.45) * ds;
      const x = cos(a) * rr;
      const z = sin(a) * rr;
      const w = terrain.woods(x, z);
      if (w <= 0 || rng.next() > w) continue;
      const size = ds * rng.range(0.6, 0.9);
      out.push(x, hAt(x, z) + size * 0.35, z, size, rng.next(), rng.int(0, 3));
    }
    r += ds;
  }
  return new Float32Array(out);
}

// ---------------------------------------------------------------------------------------------
// Scene spheres and the arrival

function sceneSpheres(tree: World["tree"], rocks: Rock[], boxes: Box[]): number[] {
  const s: number[] = [];
  for (const c of tree.clumps) s.push(c.c[0], c.c[1], c.c[2], c.r * 0.85);
  for (const w of tree.wood) {
    if (w.ra < 0.4) continue;
    const dx = w.b[0] - w.a[0];
    const dy = w.b[1] - w.a[1];
    const dz = w.b[2] - w.a[2];
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const k = Math.max(1, Math.ceil(len / w.ra));
    for (let i = 0; i <= k; i++) s.push(w.a[0] + (dx * i) / k, w.a[1] + (dy * i) / k, w.a[2] + (dz * i) / k, w.ra);
  }
  for (const r of rocks) s.push(r.c[0], r.c[1], r.c[2], Math.max(r.r[0], r.r[1], r.r[2]) * 0.85);
  for (const b of boxes) if (b.kind !== "wall") s.push(b.c[0], b.c[1], b.c[2], Math.max(b.half[1], b.half[2], 0.2));
  return s;
}

// The exit anchor: where a rift from another world opens into this one. The figure steps
// out of the doorway onto it facing the tree, and the rift it came through stands behind
// it for four seconds, so it wants level ground with room all round: no rock, box, wall or
// trunk within EXIT_CLEAR of it, and the ground within that reach no more than EXIT_RISE
// above or below it. Its view is the arrival's composed shot (the same scorer and passes),
// so the camera that follows the figure through has somewhere worth arriving at. Chosen
// on its own fork of the seed, so the arrival and the world's hash are as they were.
const EXIT_CLEAR = 3;
const EXIT_RISE = 0.3;
const EXIT_SLOPE = 0.12;

function pickExit(
  scene: Scene,
  pois: Placed[],
  rocks: Rock[],
  boxes: Box[],
  walls: number[][],
  tree: World["tree"],
  hAt: (x: number, z: number) => number,
  slopeAt: (x: number, z: number) => number,
  rng: Rng,
): Arrival | null {
  const ok = (x: number, z: number) => {
    const h0 = hAt(x, z);
    if (slopeAt(x, z) > EXIT_SLOPE) return false;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      for (const r of [EXIT_CLEAR * 0.5, EXIT_CLEAR]) {
        const px = x + cos(a) * r;
        const pz = z + sin(a) * r;
        if (Math.abs(hAt(px, pz) - h0) > EXIT_RISE || slopeAt(px, pz) > EXIT_SLOPE * 2) return false;
      }
    }
    for (const q of rocks) if (sq(q.c[0] - x) + sq(q.c[2] - z) < sq(Math.max(q.r[0], q.r[2]) + EXIT_CLEAR)) return false;
    for (const b of boxes) if (sq(b.c[0] - x) + sq(b.c[2] - z) < sq(Math.hypot(b.half[0], b.half[2]) + EXIT_CLEAR)) return false;
    for (const w of walls) for (let i = 0; i + 3 < w.length; i += 4) if (sq(w[i] - x) + sq(w[i + 2] - z) < sq(EXIT_CLEAR + 0.75)) return false;
    // The trunk and the canopy's low boughs.
    if (sq(tree.base[0] - x) + sq(tree.base[2] - z) < sq(EXIT_CLEAR + 6)) return false;
    return true;
  };
  return composeStand(scene, pois, rocks, slopeAt, rng, ok);
}

function pickArrival(scene: Scene, pois: Placed[], rocks: Rock[], slopeAt: (x: number, z: number) => number, rng: Rng): Arrival {
  const shot = composeStand(scene, pois, rocks, slopeAt, rng);
  if (shot) return shot;
  const tree = pois.find((p) => p.kind === "lone-tree")!;
  const fig: Vec3 = [tree.pos[0] - 60, scene.height(tree.pos[0] - 60, tree.pos[2]), tree.pos[2]];
  return { figure: fig, facing: 0, camera: toPose(followFrame(scene, fig, 0), 0) };
}

/** A standing spot and its composed shot, or null if no spot passes `spotOk`. */
function composeStand(scene: Scene, pois: Placed[], rocks: Rock[], slopeAt: (x: number, z: number) => number, rng: Rng, spotOk?: (x: number, z: number) => boolean): Arrival | null {
  // The arrival is a composed shot, not the follow camera: the walker stands in the meadow
  // looking toward the tree, seen from behind and to one side at about eye height, with the
  // tree on a third, grass and flowers in the foreground and the far hills on the middle
  // third. The camera eases into the follow position once the player moves.
  //
  // Three passes keep it cheap: score each standing spot with one canonical camera on a
  // coarse grid, try every camera variant around the best six, then rescore the best few
  // finely.
  const tree = pois.find((p) => p.kind === "lone-tree")!;
  const treeTop: Vec3 = [tree.pos[0], tree.pos[1] + 12, tree.pos[2]];
  const subjects: Subject[] = [
    { p: treeTop, r: 10, weight: 1, thirds: true },
    ...pois.filter((p) => p !== tree).map((p) => ({ p: [p.pos[0], p.pos[1] + p.height * 0.5, p.pos[2]] as Vec3, r: 1, weight: 0.15, thirds: false })),
  ];
  const clear = (x: number, z: number, r: number) => !rocks.some((q) => sq(q.c[0] - x) + sq(q.c[2] - z) < sq(Math.max(q.r[0], q.r[2]) + r));
  type Cand = { fig: Vec3; facing: number; frame: Frame; score: number };
  const frameFor = (fig: Vec3, facing: number, d: number, rel: number, lift: number): Frame | null => {
    // rel: the camera's angle off directly behind the walker; the tree goes on the far third.
    const a = facing + PI + rel;
    const x = fig[0] + cos(a) * d;
    const z = fig[2] + sin(a) * d;
    if (!clear(x, z, 1.2)) return null;
    const eye: Vec3 = [x, Math.max(scene.height(x, z), fig[1]) + lift, z];
    const u = rel > 0 ? 1 / 3 : 2 / 3;
    const aim = aimAt(eye, treeTop, u, 0.4, 40);
    return { eye, yaw: aim.yaw, pitch: aim.pitch, fov: 40 };
  };
  const figPoint = (c: Cand): Vec3 => [c.fig[0], c.fig[1] + 0.9, c.fig[2]];
  const spots: Cand[] = [];
  const a0 = rng.range(0, TAU);
  for (const dist of [38, 52, 68, 86]) {
    for (let k = 0; k < 14; k++) {
      const a = a0 + (k / 14) * TAU + rng.range(-0.1, 0.1);
      const x = tree.pos[0] + cos(a) * dist;
      const z = tree.pos[2] + sin(a) * dist;
      if (scene.edge(x, z) > 420 || slopeAt(x, z) > 0.22 || !clear(x, z, 1.5) || (spotOk && !spotOk(x, z))) continue;
      const fig: Vec3 = [x, scene.height(x, z), z];
      const facing = atan2(tree.pos[2] - z, tree.pos[0] - x);
      const frame = frameFor(fig, facing, 15, 0.42, 2);
      if (frame) spots.push({ fig, facing, frame, score: 0 });
    }
  }
  for (const c of spots) c.score = scoreFrame(scene, c.frame, subjects, 8, 5, figPoint(c)).score;
  spots.sort((a, b) => b.score - a.score);
  const cands: Cand[] = [];
  for (const sp of spots.slice(0, 6)) {
    for (const d of [11, 15, 19]) {
      for (const rel of [-0.55, -0.32, 0.32, 0.55]) {
        for (const lift of [1.7, 2.6]) {
          const frame = frameFor(sp.fig, sp.facing, d, rel, lift);
          if (frame) cands.push({ fig: sp.fig, facing: sp.facing, frame, score: 0 });
        }
      }
    }
  }
  for (const c of cands) c.score = scoreFrame(scene, c.frame, subjects, 12, 7, figPoint(c)).score;
  cands.sort((a, b) => b.score - a.score);
  const top = cands.slice(0, 6);
  for (const c of top) c.score = scoreFrame(scene, c.frame, subjects, 24, 14, figPoint(c)).score;
  top.sort((a, b) => b.score - a.score);
  return top[0] ? { figure: top[0].fig, facing: top[0].facing, camera: toPose(top[0].frame, top[0].score) } : null;
}

// ---------------------------------------------------------------------------------------------
// Queries the engine asks for later: the idle wide shot, the sit shot, the look test's views.

export function wideShot(scene: Scene, world: Pick<World, "pois">, fig: Vec3, facing: number): CamPose {
  // Pull back to a wide composed shot: the walker small on a lower third, with the nearest
  // point of interest (or the land beyond) in frame.
  const near = world.pois.slice().sort((a, b) => dist2(a.pos, fig) - dist2(b.pos, fig))[0];
  const subjects: Subject[] = near ? [{ p: [near.pos[0], near.pos[1] + Math.max(1, near.height * 0.6), near.pos[2]], r: Math.min(near.radius, 4), weight: 0.8, thirds: false }] : [];
  const figure: Vec3 = [fig[0], fig[1] + 0.9, fig[2]];
  let best: { f: Frame; s: number } | null = null;
  for (const rel of [180, 150, 210, 125, 235, 100, 260]) {
    for (const d of [34, 44, 56]) {
      for (const lift of [2.5, 5.5]) {
        const a = facing + (rel * PI) / 180;
        const x = fig[0] + cos(a) * d;
        const z = fig[2] + sin(a) * d;
        const eye: Vec3 = [x, Math.max(scene.height(x, z) + lift, fig[1] + lift * 0.6), z];
        for (const u of [0.36, 0.64]) {
          const aim = aimAt(eye, figure, u, 0.66, 40);
          const f: Frame = { eye, yaw: aim.yaw, pitch: aim.pitch, fov: 40 };
          const s = scoreFrame(scene, f, subjects, 12, 7, figure).score;
          if (!best || s > best.s) best = { f, s };
        }
      }
    }
  }
  return toPose(best!.f, best!.s);
}

export function sitShot(scene: Scene, seatPos: Vec3, facing: number): CamPose {
  // Low, behind and to one side of the sitter, looking where they look. Sitting reads best
  // 30 to 60 degrees off their back (straight behind hides the bent legs), so those angles
  // get a small lead. When something stands behind them, as the trunk does at a tree's
  // foot, the side and then the front are tried: the scorer sinks any frame that hides the
  // sitter, so a clear view always beats a blocked one.
  const figure: Vec3 = [seatPos[0], seatPos[1] + 0.45, seatPos[2]];
  // The scorer sees one point of the sitter, and the scene's spheres are rounder than a
  // trunk's root flare: a sight line can graze past and still leave the sitter behind the
  // bark. So the head and both sides of the body must be in sight too.
  const hidden = (eye: Vec3): number => {
    const dx = figure[0] - eye[0];
    const dz = figure[2] - eye[2];
    const h = Math.sqrt(dx * dx + dz * dz) || 1;
    const sx = (-dz / h) * 0.4;
    const sz = (dx / h) * 0.4;
    let n = 0;
    for (const p of [
      [figure[0], seatPos[1] + 0.85, figure[2]],
      [figure[0] + sx, figure[1], figure[2] + sz],
      [figure[0] - sx, figure[1], figure[2] - sz],
    ] as Vec3[]) {
      const ex = p[0] - eye[0];
      const ey = p[1] - eye[1];
      const ez = p[2] - eye[2];
      const d = Math.sqrt(ex * ex + ey * ey + ez * ez);
      if (cast(scene, eye, [ex / d, ey / d, ez / d], d).t < d - 0.5) n++;
    }
    return n;
  };
  let best: { f: Frame; s: number } | null = null;
  for (const rel of [140, 220, 125, 235, 160, 200, 105, 255, 80, 280, 50, 310]) {
    const off = Math.abs(rel - 180);
    const lead = off >= 30 && off <= 60 ? 0.3 : off > 60 ? (-0.2 * (off - 60)) / 70 : 0;
    for (const d of [8, 11, 14]) {
      for (const lift of [1.4, 2.4]) {
        const a = facing + (rel * PI) / 180;
        const x = seatPos[0] + cos(a) * d;
        const z = seatPos[2] + sin(a) * d;
        const eye: Vec3 = [x, Math.max(scene.height(x, z) + lift, seatPos[1] + lift * 0.5), z];
        const u = rel < 180 ? 0.64 : 0.36;
        const aim = aimAt(eye, figure, u, 0.68, 40);
        const f: Frame = { eye, yaw: aim.yaw, pitch: aim.pitch, fov: 40 };
        const s = scoreFrame(scene, f, [], 12, 7, figure).score + lead - 3 * hidden(eye);
        if (!best || s > best.s) best = { f, s };
      }
    }
  }
  return toPose(best!.f, best!.s);
}

/** Four composed views for the look test (?capture=1&view=N) on its fixed seed. */
export function captureViews(scene: Scene, world: Pick<World, "pois" | "arrival">): CamPose[] {
  const tree = world.pois.find((p) => p.kind === "lone-tree")!;
  const treeSubject: Subject = { p: [tree.pos[0], tree.pos[1] + 12, tree.pos[2]], r: 10, weight: 1, thirds: true };
  const views: CamPose[] = [world.arrival.camera];
  const arrivalBearing = atan2(world.arrival.figure[2] - tree.pos[2], world.arrival.figure[0] - tree.pos[0]);
  const search = (eyeLift: number, fov: number, dists: number[], minTurn: number, needFlowers: boolean) => {
    let best: { f: Frame; s: number } | null = null;
    for (const d of dists) {
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * TAU;
        let turn = Math.abs(a - arrivalBearing) % TAU;
        if (turn > PI) turn = TAU - turn;
        if (turn < minTurn) continue;
        const x = tree.pos[0] + cos(a) * d;
        const z = tree.pos[2] + sin(a) * d;
        if (scene.edge(x, z) > 480) continue;
        if (needFlowers && scene.flowers(x, z) < 0.3) continue;
        const eye: Vec3 = [x, scene.height(x, z) + eyeLift, z];
        for (const u of [0.34, 0.66]) {
          const aim = aimAt(eye, treeSubject.p, u, 0.45, fov);
          const f: Frame = { eye, yaw: aim.yaw, pitch: aim.pitch, fov };
          const s = scoreFrame(scene, f, [treeSubject], 12, 7).score;
          if (!best || s > best.s) best = { f, s };
        }
      }
    }
    return best ? toPose(best.f, best.s) : world.arrival.camera;
  };
  views.push(search(2.4, 46, [40, 55], PI / 2, false));
  views.push(search(1.2, 42, [30, 40, 50, 65], PI / 3, true));
  views.push(search(1.4, 36, [70, 90, 110], PI / 4, false));
  return views;
}

const dist2 = (a: Vec3, b: Vec3) => sq(a[0] - b[0]) + sq(a[2] - b[2]);

// ---------------------------------------------------------------------------------------------
// The layout hash: FNV-1a over every array and field that decides where things are.

export function hashWorld(w: World): string {
  const f = new Fnv();
  f.text(`v${GENERATOR_VERSION}:${w.recipe}:${w.seed}`);
  f.numbers([w.hour, w.nudge, ...w.sunDir, w.accentColor, ...w.edgeWobble.amp, ...w.edgeWobble.phase]);
  f.words(new Uint32Array(w.near.h.buffer, w.near.h.byteOffset, w.near.h.length));
  f.words(new Uint32Array(w.far.h.buffer, w.far.h.byteOffset, w.far.h.length));
  f.bytes(w.flora);
  for (const r of w.rocks) f.text(r.kind).numbers([...r.c, ...r.r, r.yaw, ...r.planes, ...r.hull, r.top]);
  for (const b of w.boxes) f.text(b.kind).numbers([...b.c, ...b.half, b.yaw]);
  for (const p of w.pois) f.text(p.kind).numbers([...p.pos, p.radius, p.facing, p.height]);
  for (const s of w.seats) f.text(s.kind).numbers([...s.pos, s.facing, s.poi, s.reach, ...(s.sides ?? [])]);
  f.numbers([w.accent.poi, ...w.accent.pos, w.accent.yaw, w.accent.lean, w.accent.color]);
  f.numbers(w.path);
  for (const l of w.walls) f.numbers(l);
  f.numbers(w.tree.base).numbers(w.tree.canopyCenter).numbers(w.tree.canopyRadii);
  for (const c of w.tree.clumps) f.numbers([...c.c, c.r, c.density, c.dapple, c.cards]);
  for (const s of w.tree.wood) f.numbers([...s.a, ...s.b, s.ra, s.rb]);
  f.words(new Uint32Array(w.woods.buffer, w.woods.byteOffset, w.woods.length));
  f.numbers([...w.arrival.figure, w.arrival.facing, ...w.arrival.camera.eye, ...w.arrival.camera.target, w.arrival.camera.fov]);
  return f.hex();
}
