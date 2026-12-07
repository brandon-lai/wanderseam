import * as THREE from "three";
import type { Box, Rock, Segment, TreeModel, Vec3, World } from "../world/types.ts";
import { NEAR } from "../world/types.ts";
import { createRng, type Rng } from "../world/rng.ts";
import type { Look, Rgb } from "../world/recipe.ts";

// The CPU half of a world's build, with nothing of the GPU in it, so the generator worker
// can run it (world/worker.ts) while the main thread keeps its frames: the tree's still
// shadow as analytic occluders and its CPU test (shadow.ts bakes the ground's on the GPU),
// the tree's wood and leaf cards (tree.ts), and the props' geometry (props.ts). What comes
// out is plain typed arrays, transferred to the main thread and put into meshes there.

export type Sphere = { c: Vec3; r: number; density: number; dapple: number };
export type Capsule = { a: Vec3; b: Vec3; r: number };
export type Occluders = { spheres: Sphere[]; capsules: Capsule[] };

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function hash3(x: number, y: number, z: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
function valueNoise3(x: number, y: number, z: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = zf * zf * (3 - 2 * zf);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (i: number, j: number, k: number) => hash3(xi + i, yi + j, zi + k);
  return l(l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v), l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v), w);
}

/** Sun visibility at p along direction L (normalized), CPU version. */
export function visibilityCPU(occ: Occluders, p: Vec3, L: Vec3, skip?: Sphere): number {
  let vis = 1;
  for (const s of occ.spheres) {
    if (s === skip) continue;
    const oc = sub(s.c, p);
    const tca = dot(oc, L);
    if (tca < 0) continue;
    const d2 = dot(oc, oc) - tca * tca;
    const r2 = s.r * s.r;
    if (d2 >= r2) continue;
    const chord = 2 * Math.sqrt(r2 - d2);
    const q: Vec3 = [p[0] + L[0] * tca, p[1] + L[1] * tca, p[2] + L[2] * tca];
    const n = s.dapple > 0 ? valueNoise3(q[0] * 0.55, q[1] * 0.55, q[2] * 0.55) : 0.5;
    const dens = s.density * (1 - s.dapple + s.dapple * 2 * n);
    const edge = 1 - smooth(r2 * 0.55, r2, d2);
    vis *= 1 - (1 - Math.exp(-dens * chord)) * edge;
  }
  for (const c of occ.capsules) {
    const d = rayCapsuleDistance(p, L, c.a, c.b);
    vis *= smooth(c.r * 0.6, c.r * 1.25, d);
  }
  return vis;
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Closest distance between the ray p + tL (t ≥ 0) and the segment ab. */
function rayCapsuleDistance(p: Vec3, L: Vec3, a: Vec3, b: Vec3) {
  const ab = sub(b, a);
  const ap = sub(p, a);
  const abL = dot(ab, L);
  const abab = dot(ab, ab);
  const apL = dot(ap, L);
  const apab = dot(ap, ab);
  const den = abab - abL * abL;
  let s = den > 1e-6 ? (apab - apL * abL) / den : 0;
  s = Math.min(1, Math.max(0, s));
  const q: Vec3 = [a[0] + ab[0] * s, a[1] + ab[1] * s, a[2] + ab[2] * s];
  const t = Math.max(0, dot(sub(q, p), L));
  const r: Vec3 = [p[0] + L[0] * t - q[0], p[1] + L[1] * t - q[1], p[2] + L[2] * t - q[2]];
  return Math.sqrt(dot(r, r));
}

const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function treeOccluders(model: TreeModel): Occluders {
  const capsules: Capsule[] = model.wood.filter((w) => w.ra > 0.2).map((w) => ({ a: w.a, b: w.b, r: (w.ra + w.rb) / 2 }));
  return { spheres: [...model.clumps], capsules };
}

/** How far a point is buried in the canopy, 0 outside to 1 deep among the leaves. */
function canopyDepth(model: TreeModel, p: Vec3) {
  const C = model.canopyCenter;
  const R = model.canopyRadii;
  const q = Math.hypot((p[0] - C[0]) / R[0], (p[1] - C[1]) / R[1], (p[2] - C[2]) / R[2]);
  let deep = 1 - smooth(0.55, 0.95, q);
  for (const c of model.clumps) deep = Math.max(deep, 1 - smooth(0.55, 1.1, dist(c.c, p) / c.r));
  return deep;
}

/** Tapered tubes for the trunk, roots, limbs and branches, with CPU sun visibility and
 * canopy depth per vertex. A segment and the one that carries on from its far end (the same
 * girth, turning less than 60°) are one tube: a smooth curve through the chain's joints, its
 * rings carried along it without twisting, so a trunk in two pieces or a limb with a kink
 * has no seam, pinch or elbow where the pieces meet. Each tube bends a little along its
 * length and its section is lobed, never a perfect cylinder; the bends and lobes vanish at
 * both ends of the tube, so it still meets the knuckles at its forks. `barkc` holds each
 * point's place on the unbent tube (x and y around it, z along it from the chain's start, in
 * metres), so bark fissures run along every limb and on across its joints. */
function woodGeometry(model: TreeModel, occ: Occluders, sunDir: Vec3, rng: Rng) {
  const radial = 20;
  const pos: number[] = [];
  const nrm: number[] = [];
  const uvs: number[] = [];
  const barkc: number[] = [];
  const vis: number[] = [];
  const deep: number[] = [];
  const idx: number[] = [];
  const seams: [number, number][] = [];
  const wood = model.wood;
  const key = (p: Vec3) => p.map((x) => x.toFixed(3)).join(",");
  const v3 = (p: Vec3) => new THREE.Vector3(p[0], p[1], p[2]);
  const dirOf = (s: Segment) => v3(s.b).sub(v3(s.a)).normalize();
  // Each segment's draws, in the model's order, whether or not its chain uses them.
  const draws = wood.map(() => {
    const bendDir = rng.next() * Math.PI * 2;
    const bendF = rng.range(0.015, 0.04);
    return { bendDir, bendF, ph1: rng.next() * 6.283, ph2: rng.next() * 6.283 };
  });
  const startsAt = new Map<string, number[]>();
  wood.forEach((s, i) => {
    const l = startsAt.get(key(s.a));
    if (l) l.push(i);
    else startsAt.set(key(s.a), [i]);
  });
  const next = wood.map(() => -1);
  const prev = wood.map(() => -1);
  wood.forEach((e, i) => {
    const de = dirOf(e);
    let best = -1;
    let bestDot = 0.5;
    for (const j of startsAt.get(key(e.b)) ?? []) {
      const s = wood[j];
      if (prev[j] >= 0 || Math.abs(s.ra - e.rb) > 0.02 * Math.max(s.ra, e.rb) + 1e-3) continue;
      const d = de.dot(dirOf(s));
      if (d > bestDot) {
        bestDot = d;
        best = j;
      }
    }
    if (best >= 0) {
      next[i] = best;
      prev[best] = i;
    }
  });
  /** Metres along its chain at each segment's far end (for the bark on the knuckles). */
  const lenAtEnd = wood.map(() => 0);
  const tangent = new THREE.Vector3();
  const lastT = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  for (let head = 0; head < wood.length; head++) {
    if (prev[head] >= 0) continue;
    const chain = [head];
    while (next[chain[chain.length - 1]] >= 0) chain.push(next[chain[chain.length - 1]]);
    const lens = chain.map((i) => dist(wood[i].a, wood[i].b));
    const total = lens.reduce((a, b) => a + b, 0);
    const K = chain.length;
    const curve = K > 1 ? new THREE.CatmullRomCurve3([v3(wood[head].a), ...chain.map((i) => v3(wood[i].b))], false, "centripetal") : null;
    const { bendDir, bendF, ph1, ph2 } = draws[head];
    const bend = total * bendF;
    const bx = Math.cos(bendDir) * bend;
    const by = Math.sin(bendDir) * bend;
    const lobeAmp = wood[head].ra > 0.7 ? 0.09 : 0.05;
    // Where the rings go: each piece's own spacing, the joints shared.
    const samples: { k: number; t: number }[] = [];
    chain.forEach((_, k) => {
      const steps = Math.max(2, Math.ceil(lens[k] / 0.6));
      for (let j = 0; j < steps; j++) samples.push({ k, t: j / steps });
    });
    samples.push({ k: K - 1, t: 1 });
    const base = pos.length / 3;
    const u = new THREE.Vector3();
    const v = new THREE.Vector3();
    let along = 0;
    let k0 = 0;
    samples.forEach(({ k, t }, ring) => {
      const s = wood[chain[k]];
      if (k !== k0) {
        along += lens[k0];
        k0 = k;
      }
      const c = curve ? (curve.getPoint((k + t) / K).toArray() as Vec3) : lerp3(s.a, s.b, t);
      if (curve) curve.getTangent((k + t) / K, tangent);
      else tangent.copy(dirOf(s));
      if (ring === 0) {
        const helper = Math.abs(tangent.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        u.crossVectors(tangent, helper).normalize();
      } else {
        turn.setFromUnitVectors(lastT, tangent);
        u.applyQuaternion(turn);
        u.addScaledVector(tangent, -u.dot(tangent)).normalize();
      }
      v.crossVectors(tangent, u).normalize();
      lastT.copy(tangent);
      const L = along + t * lens[k];
      const T = total > 0 ? L / total : t;
      const r = s.ra + (s.rb - s.ra) * t;
      const env = Math.sin(Math.PI * T);
      const off = u
        .clone()
        .multiplyScalar(bx * env)
        .addScaledVector(v, by * env);
      for (let i = 0; i <= radial; i++) {
        const a = (i / radial) * Math.PI * 2;
        const n = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
        const lobe = 1 + lobeAmp * env * (0.6 * Math.sin(3 * a + ph1) + 0.4 * Math.sin(5 * a + ph2));
        const p: Vec3 = [c[0] + off.x + n.x * r * lobe, c[1] + off.y + n.y * r * lobe, c[2] + off.z + n.z * r * lobe];
        pos.push(...p);
        nrm.push(n.x, n.y, n.z);
        uvs.push(L / 3, i / radial);
        barkc.push(Math.cos(a) * r, Math.sin(a) * r, L);
        vis.push(visibilityCPU(occ, [p[0] + n.x * 0.05, p[1] + n.y * 0.05, p[2] + n.z * 0.05], sunDir));
        deep.push(canopyDepth(model, p));
      }
      seams.push([base + ring * (radial + 1), base + ring * (radial + 1) + radial]);
      if (t === 1 || (ring + 1 < samples.length && samples[ring + 1].k !== k)) lenAtEnd[chain[k]] = along + lens[k];
    });
    // Counter-clockwise seen from outside: ring i runs anticlockwise about the axis.
    for (let k = 0; k < samples.length - 1; k++) {
      for (let i = 0; i < radial; i++) {
        const a = base + k * (radial + 1) + i;
        const b = a + radial + 1;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  // A knuckle at every fork, so tubes meeting there at an angle never leave a notch. A joint
  // the tube carries on through needs none: anything else starting there is thinner and
  // starts inside it.
  const joints = new Map<string, { p: Vec3; r: number; L: number }>();
  wood.forEach((s) => {
    wood.forEach((e, ei) => {
      if (e !== s && next[ei] < 0 && key(e.b) === key(s.a)) {
        const j = joints.get(key(s.a));
        const r = Math.max(e.rb, s.ra);
        if (!j || j.r < r) joints.set(key(s.a), { p: s.a, r, L: lenAtEnd[ei] });
      }
    });
  });
  const rows = 8;
  for (const { p: c, r, L } of joints.values()) {
    const base = pos.length / 3;
    for (let k = 0; k <= rows; k++) {
      const el = (k / rows) * Math.PI - Math.PI / 2;
      for (let i = 0; i <= radial; i++) {
        const az = (i / radial) * Math.PI * 2;
        const n: Vec3 = [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)];
        const p: Vec3 = [c[0] + n[0] * r, c[1] + n[1] * r, c[2] + n[2] * r];
        pos.push(...p);
        nrm.push(...n);
        uvs.push(i / radial, k / rows);
        barkc.push(n[0] * r, n[2] * r, L + n[1] * r);
        vis.push(visibilityCPU(occ, [p[0] + n[0] * 0.05, p[1] + n[1] * 0.05, p[2] + n[2] * 0.05], sunDir));
        deep.push(canopyDepth(model, p));
      }
      seams.push([base + k * (radial + 1), base + k * (radial + 1) + radial]);
    }
    for (let k = 0; k < rows; k++) {
      for (let i = 0; i < radial; i++) {
        const a = base + k * (radial + 1) + i;
        const b = a + radial + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute("barkc", new THREE.Float32BufferAttribute(barkc, 3));
  g.setAttribute("vis", new THREE.Float32BufferAttribute(vis, 1));
  g.setAttribute("deep", new THREE.Float32BufferAttribute(deep, 1));
  g.setIndex(idx);
  // Normals of the bent, lobed surface; the duplicated seam column shares one normal.
  g.computeVertexNormals();
  const n = g.attributes.normal;
  for (const [a, b] of seams) {
    const x = n.getX(a) + n.getX(b);
    const y = n.getY(a) + n.getY(b);
    const z = n.getZ(a) + n.getZ(b);
    const l = Math.hypot(x, y, z) || 1;
    n.setXYZ(a, x / l, y / l, z / l);
    n.setXYZ(b, x / l, y / l, z / l);
  }
  g.computeBoundingSphere();
  return g;
}

const TILE = 160;
const CAST_CELL = 32; // metres per wall cell (the fine pebble, and the shadow)
const TREE_SHADE = 60; // metres from the trunk within which the tree's shadow is baked

type Part = { geo: THREE.BufferGeometry; color: Rgb };

/** Concatenate indexed geometries into one, with a per-vertex colour per part. */
function merge(parts: Part[]): THREE.BufferGeometry {
  let vCount = 0;
  let iCount = 0;
  for (const p of parts) {
    vCount += p.geo.attributes.position.count;
    iCount += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count;
  }
  const pos = new Float32Array(vCount * 3);
  const nrm = new Float32Array(vCount * 3);
  const col = new Float32Array(vCount * 3);
  const idx = new Uint32Array(iCount);
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    const g = p.geo;
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array as Float32Array, vo * 3);
    nrm.set(g.attributes.normal.array as Float32Array, vo * 3);
    for (let i = 0; i < n; i++) col.set(p.color, (vo + i) * 3);
    if (g.index) {
      const a = g.index.array;
      for (let i = 0; i < a.length; i++) idx[io + i] = a[i] + vo;
      io += a.length;
    } else {
      for (let i = 0; i < n; i++) idx[io + i] = vo + i;
      io += n;
    }
    vo += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  out.setAttribute("color", new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

/** A soft box: a sphere pushed toward a cube (a superellipsoid), for padded fabric. */
function softBox(c: Vec3, r: Vec3, square = 0.55, w = 16, h = 12): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, w, h);
  const p = g.attributes.position;
  const f = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), square);
  for (let i = 0; i < p.count; i++) p.setXYZ(i, c[0] + r[0] * f(p.getX(i)), c[1] + r[1] * f(p.getY(i)), c[2] + r[2] * f(p.getZ(i)));
  g.computeVertexNormals();
  return g;
}

/** Per-vertex sun visibility under the tree, baked once; 1 beyond the tree's reach. */
function bakeVis(geo: THREE.BufferGeometry, occ: Occluders, sun: Vec3, tree: Vec3, skipOwn = 0.05) {
  const p = geo.attributes.position;
  const n = geo.attributes.normal;
  const vis = new Float32Array(p.count).fill(1);
  for (let i = 0; i < p.count; i++) {
    const dx = p.getX(i) - tree[0];
    const dz = p.getZ(i) - tree[2];
    if (dx * dx + dz * dz > TREE_SHADE * TREE_SHADE) continue;
    const q: Vec3 = [p.getX(i) + n.getX(i) * skipOwn, p.getY(i) + n.getY(i) * skipOwn, p.getZ(i) + n.getZ(i) * skipOwn];
    vis[i] = visibilityCPU(occ, q, sun);
  }
  geo.setAttribute("vis", new THREE.BufferAttribute(vis, 1));
}

/** Concatenates non-indexed geometries that share the named attributes. */
function concat(geos: THREE.BufferGeometry[], names: string[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const size = geos[0].getAttribute(name).itemSize;
    const total = geos.reduce((t, g) => t + g.getAttribute(name).count, 0);
    const arr = new Float32Array(total * size);
    let o = 0;
    for (const g of geos) {
      const a = g.getAttribute(name).array as Float32Array;
      arr.set(a, o);
      o += a.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  out.computeBoundingSphere();
  return out;
}

/** Group items by the square cell of `size` metres their xz falls in. */
function byCell<V>(items: V[], at: (v: V) => [number, number], size: number): Map<string, V[]> {
  const m = new Map<string, V[]>();
  for (const it of items) {
    const [x, z] = at(it);
    const k = `${Math.floor(x / size)},${Math.floor(z / size)}`;
    const l = m.get(k);
    if (l) l.push(it);
    else m.set(k, [it]);
  }
  return m;
}
const byTile = <V>(items: V[], at: (v: V) => [number, number]) => byCell(items, at, TILE);

/**
 * A rock painted in planes, the way a painter blocks one in: a sphere cut by the
 * generator's planes into broad flat facets. Each plane keeps one flat normal and one value
 * of its own, so it reads as a single stroke of paint, and the narrow facets where two
 * planes meet read as the chamfered edges between strokes.
 */
export function rockGeometry(rock: Rock): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, rock.detail); // non-indexed: one normal per triangle
  const pl = rock.planes;
  const p = geo.attributes.position;
  const owner = new Int16Array(p.count).fill(-1);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let r = 1;
    for (let k = 0; k < pl.length; k += 5) {
      const c = v.x * pl[k] + v.y * pl[k + 1] + v.z * pl[k + 2];
      if (c * r > pl[k + 3]) {
        r = pl[k + 3] / c;
        owner[i] = k / 5;
      }
    }
    v.multiplyScalar(r);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  // The same transform as the collider (world/rocks.ts rockToWorld).
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...rock.c),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rock.yaw),
    new THREE.Vector3(...rock.r),
  );
  geo.applyMatrix4(m);
  geo.computeVertexNormals();
  // One value per plane; the chamfers between planes take a value from their own facing.
  const facet = new Float32Array(p.count);
  const nrm = geo.attributes.normal;
  for (let t = 0; t < p.count; t += 3) {
    const o = owner[t];
    let val: number;
    if (o >= 0 && owner[t + 1] === o && owner[t + 2] === o) val = pl[o * 5 + 4];
    else {
      // A chamfer takes the mean of the planes it joins: a value of its own made each small
      // triangle read as a polygon facet (gemini-4-carbon, Phase 1 recheck).
      let sum = 0;
      let n = 0;
      for (let j = 0; j < 3; j++) {
        const oj = owner[t + j];
        if (oj >= 0) {
          sum += pl[oj * 5 + 4];
          n++;
        }
      }
      if (n > 0) val = sum / n;
      else {
        const key = Math.round(nrm.getX(t) * 3) * 73 + Math.round(nrm.getY(t) * 3) * 19 + Math.round(nrm.getZ(t) * 3) * 7;
        val = ((((Math.sin(key * 12.9898) * 43758.5453) % 1) + 1) % 1) * 2 - 1;
      }
    }
    facet[t] = facet[t + 1] = facet[t + 2] = val;
  }
  geo.setAttribute("facet", new THREE.BufferAttribute(facet, 1));
  // Occlusion toward the ground where the rock meets the grass.
  const bottom = rock.c[1] - rock.r[1];
  const ao = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) ao[i] = Math.min(1, Math.max(0.25, (p.getY(i) - bottom) / (rock.r[1] * 1.1)));
  geo.setAttribute("ao", new THREE.BufferAttribute(ao, 1));
  geo.deleteAttribute("uv");
  return geo;
}

/** Wall stones, as instances of one pebble: a matrix, a value, and the occlusion at the foot. */
type StoneSet = {
  matrices: number[];
  facet: number[];
  foot: number[];
  top: number[];
};

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _sc = new THREE.Vector3();
const _m = new THREE.Matrix4();

/**
 * A dry-stone wall: courses of flat stones along the generator's line, each a scaled and
 * turned copy of one pebble. Appends each stone to `out`: its matrix, its value, its wall's
 * ground height and occlusion scale (the shade toward its foot), and the top of the stone.
 */
function wallStones(line: number[], rng: Rng, out: StoneSet) {
  const last = line.length - 8;
  for (let i = 0; i + 4 < line.length; i += 4) {
    const ax = line[i];
    const ay = line[i + 1];
    const az = line[i + 2];
    const ah = line[i + 3];
    const bx = line[i + 4];
    const by = line[i + 5];
    const bz = line[i + 6];
    const bh = line[i + 7];
    const len = Math.hypot(bx - ax, bz - az);
    const dir = [(bx - ax) / len, (bz - az) / len];
    const yaw = Math.atan2(-dir[1], dir[0]);
    // Courses are laid for the taller end; where the wall has tumbled lower along the segment
    // its upper courses are gone, so the top steps down stone by stone (the colliders step
    // with it, generate.ts).
    const h = Math.max(ah, bh);
    const courses = Math.max(1, Math.round(h / 0.24));
    const ch = h / courses;
    for (let c = 0; c < courses; c++) {
      // The line's own ends are squared off: no stone hangs past its first or last point.
      let t = i === 0 ? 0 : rng.range(-0.15, 0);
      const depth = 0.3 * (1 - (0.22 * c) / courses);
      while (t < 1) {
        let sl = rng.range(0.32, 0.55) / len;
        if (i === last && t + sl > 1) {
          sl = 1 - t;
          if (sl * len < 0.12) break;
        }
        const mid = Math.min(1, t + sl / 2);
        const here = ah + (bh - ah) * mid;
        const lift = rng.range(-0.06, 0.06);
        if (c > 0 && (c + 0.5) * ch > here + lift) {
          t += sl;
          continue;
        }
        const x = ax + (bx - ax) * mid;
        const z = az + (bz - az) * mid;
        const ground = ay + (by - ay) * mid;
        const crown = (c + 1.5) * ch > here + lift; // the top course here
        const cut = crown && rng.next() < 0.35 ? 0.7 : 1; // a few top stones missing their crown
        _e.set(rng.range(-0.12, 0.12), yaw + rng.range(-0.15, 0.15), rng.range(-0.1, 0.1));
        _q.setFromEuler(_e);
        _p.set(x + rng.range(-0.03, 0.03), ground + (c + 0.5) * ch - 0.05, z + rng.range(-0.03, 0.03));
        _sc.set((sl * len) / 2 + 0.03, (ch / 2) * cut * rng.range(0.95, 1.15), depth * rng.range(0.9, 1.08));
        _m.compose(_p, _q, _sc);
        for (let k = 0; k < 16; k++) out.matrices.push(_m.elements[k]);
        out.facet.push(rng.range(-1, 1));
        out.foot.push(ground, 1 / (h * 1.1));
        out.top.push(_p.x, _p.y + _sc.y, _p.z);
        t += sl;
      }
    }
  }
}

/** One pebble, flat-shaded: every face keeps its own normal, and instancing turns it with the stone. */
export function pebble(detail: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute("uv");
  g.computeVertexNormals(); // non-indexed, so these are the face normals
  return g;
}

// Rucksack size in metres: width, height, depth.
const PACK = { w: 0.44, h: 0.64, d: 0.3 };

/** The gate's leaf in its box's frame: two stiles, five rails and a diagonal brace. */
function gateLeaf(b: Box): THREE.BufferGeometry[] {
  const [hx, hy, hz] = b.half;
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) parts.push(softBox([sx * (hx - 0.05), 0, 0], [0.055, hy, hz], 0.3, 8, 6));
  for (let k = 0; k < 5; k++) parts.push(softBox([0, -hy + 0.06 + (k * (2 * hy - 0.12)) / 4, 0], [hx - 0.05, 0.04, hz * 0.7], 0.3, 10, 6));
  const brace = softBox([0, 0, 0], [Math.hypot(2 * hx - 0.2, 2 * hy - 0.12) / 2, 0.04, hz * 0.6], 0.3, 10, 6);
  brace.rotateZ(Math.atan2(2 * hy - 0.12, 2 * hx - 0.2));
  parts.push(brace);
  return parts;
}

// ---------------------------------------------------------------------------------------------
// Shipping geometry between threads

/** A geometry as plain arrays: its attributes, its index, and its bounding sphere. */
export type Geo = {
  attrs: Record<string, { array: Float32Array; size: number }>;
  index: Uint32Array | Uint16Array | null;
  sphere: [number, number, number, number];
};

export function packGeo(g: THREE.BufferGeometry): Geo {
  const attrs: Geo["attrs"] = {};
  for (const [name, a] of Object.entries(g.attributes)) attrs[name] = { array: a.array as Float32Array, size: a.itemSize };
  if (!g.boundingSphere) g.computeBoundingSphere();
  const s = g.boundingSphere!;
  return {
    attrs,
    index: g.index ? (g.index.array as Uint32Array | Uint16Array) : null,
    sphere: [s.center.x, s.center.y, s.center.z, s.radius],
  };
}

export function unpackGeo(p: Geo): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(p.attrs)) g.setAttribute(name, new THREE.BufferAttribute(a.array, a.size));
  if (p.index) g.setIndex(new THREE.BufferAttribute(p.index, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(p.sphere[0], p.sphere[1], p.sphere[2]), p.sphere[3]);
  return g;
}

function geoBuffers(p: Geo, out: Transferable[]) {
  for (const a of Object.values(p.attrs)) out.push(a.array.buffer);
  if (p.index) out.push(p.index.buffer);
}

// ---------------------------------------------------------------------------------------------
// The tree

export type TreeData = {
  wood: Geo;
  /** Per card: xyz and size; clump centre and rotation; vis, ao, tone and atlas variant. */
  center: Float32Array;
  clumpC: Float32Array;
  extra: Float32Array;
  cards: number;
};

export function treeData(model: TreeModel, occ: Occluders, sun: Vec3, rng: Rng): TreeData {
  const wood = packGeo(woodGeometry(model, occ, sun, rng.fork("wood")));
  // Leaf cards
  const total = model.clumps.reduce((a, c) => a + c.cards, 0);
  const center = new Float32Array(total * 4); // xyz, size
  const clumpC = new Float32Array(total * 4); // clump centre xyz, rotation
  const extra = new Float32Array(total * 4); // vis, ao, tone, variant
  let k = 0;
  const C = model.canopyCenter;
  const Rr = model.canopyRadii;
  for (const cl of model.clumps) {
    // Each clump mixes its own green, so the crown reads as clumps of paint, not one tone.
    const clumpTone = rng.range(-0.22, 0.22);
    for (let i = 0; i < cl.cards; i++) {
      const z = rng.range(-1, 1);
      const a = rng.next() * Math.PI * 2;
      const q = Math.sqrt(1 - z * z);
      const d: Vec3 = [q * Math.cos(a), z, q * Math.sin(a)];
      const f = 0.5 + 0.5 * Math.sqrt(rng.next());
      const p: Vec3 = [cl.c[0] + d[0] * cl.r * f, cl.c[1] + d[1] * cl.r * f * 0.85, cl.c[2] + d[2] * cl.r * f];
      const size = rng.range(1.15, 1.85) * (0.75 + 0.25 * (cl.r / 3.5));
      const e = Math.hypot((p[0] - C[0]) / Rr[0], (p[1] - C[1]) / Rr[1], (p[2] - C[2]) / Rr[2]);
      // Thin the outer shell, so the silhouette breaks into clumps with sky between them.
      const thin = rng.next();
      if (e > 0.86 && thin < 0.42 * Math.min(1, (e - 0.86) / 0.14)) continue;
      const vis = visibilityCPU(occ, p, sun, cl);
      const under = Math.max(0, Math.min(1, (C[1] - p[1]) / Rr[1]));
      const ao = Math.max(0.2, Math.min(1, 0.25 + 0.95 * e - 0.35 * under * under));
      center.set([p[0], p[1], p[2], size], k * 4);
      clumpC.set([cl.c[0], cl.c[1], cl.c[2], rng.next() * Math.PI * 2], k * 4);
      extra.set([vis, ao, Math.min(1, Math.max(0, rng.next() * 0.8 + 0.1 + clumpTone)), rng.int(0, 3)], k * 4);
      k++;
    }
  }
  return { wood, center, clumpC, extra, cards: k };
}

// ---------------------------------------------------------------------------------------------
// The props

/** One set of wall stones as instances: n of them, their matrices, values, feet and tree
 *  shade, and the bounds of them all drawn with the fine pebble and with the coarse one
 *  (each pebble's own bounds, as InstancedMesh.computeBoundingSphere takes them). */
export type StoneInstances = {
  n: number;
  matrices: Float32Array;
  facet: Float32Array;
  foot: Float32Array;
  vis: Float32Array;
  spheres: [Sphere4, Sphere4];
};
type Sphere4 = [number, number, number, number];

export type PropsData = {
  /** The rocks, merged by tile. */
  stones: { key: string; geo: Geo }[];
  /** The wall stones by tile (the coarse pebble, far off) and, within it, by cell (the fine
   *  pebble near the camera, and the shadow's casters). */
  walls: {
    key: string;
    whole: StoneInstances;
    cells: { key: string; set: StoneInstances }[];
  }[];
  /** The bench, the gate and its posts, by tile. */
  built: { key: string; geo: Geo }[];
  pack: Geo;
  stats: {
    rocks: number;
    wallStones: number;
    wallTiles: number;
    stoneVerts: number;
  };
};

/** The props' colours from the world's look, and its sun. */
export type PropsLook = Pick<Look, "timber" | "stone" | "accent" | "mat">;

export function propsData(world: World, treeOcc: Occluders, recipe: PropsLook, sun: Vec3): PropsData {
  const tree = world.tree.base;
  const rng = createRng(world.seed ^ 0x51ab).fork("props");

  // Stone. The rocks are merged by tile. The walls run to tens of thousands of stones, each
  // a scaled, turned copy of one pebble, so they are instances: copied out, they were ten
  // million vertices and a second of main thread, and as instances each stone is 22 floats.
  const rocks = world.rocks.map((r) => ({
    geo: rockGeometry(r),
    x: r.c[0],
    z: r.c[2],
  }));
  let stoneVerts = 0;
  const stones: PropsData["stones"] = [];
  for (const [key, list] of byTile(rocks, (v) => [v.x, v.z])) {
    const geo = concat(
      list.map((v) => v.geo),
      ["position", "normal", "facet", "ao"],
    );
    bakeVis(geo, treeOcc, sun, tree);
    stoneVerts += geo.attributes.position.count;
    stones.push({ key, geo: packGeo(geo) });
  }

  const set: StoneSet = { matrices: [], facet: [], foot: [], top: [] };
  const wallRng = rng.fork("walls");
  for (const l of world.walls) wallStones(l, wallRng, set);
  const stoneCount = set.facet.length;
  const ids: number[] = [];
  const visAll = new Float32Array(stoneCount).fill(1);
  for (let i = 0; i < stoneCount; i++) {
    ids.push(i);
    const tx = set.top[i * 3];
    const ty = set.top[i * 3 + 1];
    const tz = set.top[i * 3 + 2];
    if ((tx - tree[0]) ** 2 + (tz - tree[2]) ** 2 < TREE_SHADE * TREE_SHADE) visAll[i] = visibilityCPU(treeOcc, [tx, ty + 0.05, tz], sun);
  }
  const pebbles = [pebble(1), pebble(0)];
  const pebbleBounds = pebbles.map((g) => {
    g.computeBoundingSphere();
    return g.boundingSphere!;
  });
  const one = new THREE.Sphere();
  const m4 = new THREE.Matrix4();
  const instances = (list: number[]): StoneInstances => {
    const n = list.length;
    const matrices = new Float32Array(n * 16);
    const facet = new Float32Array(n);
    const foot = new Float32Array(n * 2);
    const vis = new Float32Array(n);
    const bounds = [new THREE.Sphere(), new THREE.Sphere()];
    for (const b of bounds) b.makeEmpty();
    list.forEach((id, j) => {
      for (let k = 0; k < 16; k++) matrices[j * 16 + k] = set.matrices[id * 16 + k];
      facet[j] = set.facet[id];
      foot[j * 2] = set.foot[id * 2];
      foot[j * 2 + 1] = set.foot[id * 2 + 1];
      vis[j] = visAll[id];
      m4.fromArray(matrices, j * 16);
      for (let l = 0; l < 2; l++) bounds[l].union(one.copy(pebbleBounds[l]).applyMatrix4(m4));
    });
    const sph = (b: THREE.Sphere): Sphere4 => [b.center.x, b.center.y, b.center.z, b.radius];
    return {
      n,
      matrices,
      facet,
      foot,
      vis,
      spheres: [sph(bounds[0]), sph(bounds[1])],
    };
  };
  const walls: PropsData["walls"] = [];
  for (const [key, list] of byTile(ids, (i) => [set.top[i * 3], set.top[i * 3 + 2]])) {
    const cells = [...byCell(list, (i) => [set.top[i * 3], set.top[i * 3 + 2]], CAST_CELL)].map(([ck, cl]) => ({ key: ck, set: instances(cl) }));
    walls.push({ key, whole: instances(list), cells });
    stoneVerts += list.length * pebbles[0].attributes.position.count;
  }

  // Built things: the bench, the gate and its posts, vertex-coloured, batched by tile.
  const built: { part: Part; x: number; z: number }[] = [];
  const timber = (k: number): Rgb => [recipe.timber[0] * k, recipe.timber[1] * k, recipe.timber[2] * k];
  const stoneCol = (k: number): Rgb => [recipe.stone[0] * k, recipe.stone[1] * k, recipe.stone[2] * k];
  for (const b of world.boxes) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(...b.c),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.yaw),
      new THREE.Vector3(1, 1, 1),
    );
    const add = (geo: THREE.BufferGeometry, color: Rgb) => {
      geo.applyMatrix4(m);
      built.push({ part: { geo, color }, x: b.c[0], z: b.c[2] });
    };
    const [hx, hy, hz] = b.half;
    if (b.kind === "bench-seat") {
      // Two planks with a gap, a little apart in value.
      for (const sz of [-1, 1]) add(softBox([0, 0, sz * hz * 0.52], [hx, hy, hz * 0.46], 0.28, 12, 6), timber(rng.range(0.9, 1.08)));
    } else if (b.kind === "bench-leg") add(softBox([0, 0, 0], [hx, hy, hz], 0.45, 10, 8), stoneCol(rng.range(0.85, 1.0)));
    else if (b.kind === "post") add(softBox([0, 0, 0], [hx, hy, hz], 0.3, 8, 10), timber(rng.range(0.78, 0.92)));
    else if (b.kind === "gate-rail") for (const g of gateLeaf(b)) add(g, timber(rng.range(0.92, 1.1)));
  }
  const builtTiles: PropsData["built"] = [];
  for (const [key, list] of byTile(built, (v) => [v.x, v.z])) {
    const geo = merge(list.map((v) => v.part));
    bakeVis(geo, treeOcc, sun, tree);
    builtTiles.push({ key, geo: packGeo(geo) });
  }

  // The rucksack, the world's one warm accent (PRD rule 4), vertex-coloured: a padded body,
  // a top flap, a front pocket, side pockets and a rolled cream mat strapped on top, set
  // down upright and leaning back a little against what it rests by.
  const a = world.accent;
  const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a.yaw);
  const lean = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -a.lean);
  const matrix = new THREE.Matrix4().compose(new THREE.Vector3(...a.pos), yaw.multiply(lean), new THREE.Vector3(1, 1, 1));
  const { w, h, d } = PACK;
  const packParts: Part[] = [
    {
      geo: softBox([0, h * 0.45, d * 0.5], [w * 0.5, h * 0.45, d * 0.5]),
      color: recipe.accent,
    },
    {
      geo: softBox([0, h * 0.86, d * 0.58], [w * 0.47, h * 0.1, d * 0.5], 0.7),
      color: recipe.accent,
    },
    {
      geo: softBox([0, h * 0.3, d * 1.02], [w * 0.34, h * 0.2, d * 0.14], 0.6),
      color: recipe.accent,
    },
    {
      geo: softBox([w * 0.53, h * 0.3, d * 0.5], [w * 0.06, h * 0.16, d * 0.3], 0.6),
      color: recipe.accent,
    },
    {
      geo: softBox([-w * 0.53, h * 0.3, d * 0.5], [w * 0.06, h * 0.16, d * 0.3], 0.6),
      color: recipe.accent,
    },
    {
      geo: new THREE.CylinderGeometry(0.085, 0.085, w * 1.08, 12).rotateZ(Math.PI / 2).translate(0, h * 1.02, d * 0.46),
      color: recipe.mat,
    },
  ];
  for (const p of packParts) p.geo.applyMatrix4(matrix);
  const packGeoBuilt = merge(packParts);
  bakeVis(packGeoBuilt, treeOcc, sun, tree);
  return {
    stones,
    walls,
    built: builtTiles,
    pack: packGeo(packGeoBuilt),
    stats: {
      rocks: world.rocks.length,
      wallStones: stoneCount,
      wallTiles: walls.length,
      stoneVerts,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// A world's CPU build, as the worker makes it

export type WorldParts = { tree: TreeData; props: PropsData; blocks: HeightBlocks; ms: number };

/** The near grid's lowest and highest ground in blocks of HEIGHT_BLOCK × HEIGHT_BLOCK
 *  samples (row-major, `n` a side), for the flowers' chunk bounds: a million samples, so
 *  read here in the worker rather than on the main thread. */
export type HeightBlocks = {
  n: number;
  lo: Float32Array;
  hi: Float32Array;
  /** Both grids' lowest and highest heights (client.ts createGround). */
  bounds: { nearMin: number; nearMax: number; farMin: number; farMax: number };
};
export const HEIGHT_BLOCK = 16;
export function heightBlocks(h: Float32Array, far: Float32Array): HeightBlocks {
  const nb = Math.ceil(NEAR.n / HEIGHT_BLOCK);
  const lo = new Float32Array(nb * nb).fill(Infinity);
  const hi = new Float32Array(nb * nb).fill(-Infinity);
  for (let j = 0; j < NEAR.n; j++)
    for (let i = 0; i < NEAR.n; i++) {
      const b = Math.floor(j / HEIGHT_BLOCK) * nb + Math.floor(i / HEIGHT_BLOCK);
      const v = h[j * NEAR.n + i];
      if (v < lo[b]) lo[b] = v;
      if (v > hi[b]) hi[b] = v;
    }
  let nearMin = Infinity;
  let nearMax = -Infinity;
  for (let i = 0; i < lo.length; i++) {
    nearMin = Math.min(nearMin, lo[i]);
    nearMax = Math.max(nearMax, hi[i]);
  }
  let farMin = Infinity;
  let farMax = -Infinity;
  for (let i = 0; i < far.length; i++) {
    const v = far[i];
    if (v < farMin) farMin = v;
    if (v > farMax) farMax = v;
  }
  return { n: nb, lo, hi, bounds: { nearMin, nearMax, farMin, farMax } };
}

/** The tree's and the props' geometry for a world in its look, with the buffers to transfer. */
export function worldParts(world: World, look: Look): { parts: WorldParts; transfer: Transferable[] } {
  const t0 = performance.now();
  const sunV = new THREE.Vector3(...look.sunDir).normalize();
  const sun: Vec3 = [sunV.x, sunV.y, sunV.z];
  const occ = treeOccluders(world.tree);
  const tree = treeData(world.tree, occ, sun, createRng(world.seed).fork("scene").fork("leaves"));
  const props = propsData(world, occ, look, sun);
  const blocks = heightBlocks(world.near.h, world.far.h);
  const transfer: Transferable[] = [blocks.lo.buffer, blocks.hi.buffer, tree.center.buffer, tree.clumpC.buffer, tree.extra.buffer];
  geoBuffers(tree.wood, transfer);
  for (const s of props.stones) geoBuffers(s.geo, transfer);
  for (const b of props.built) geoBuffers(b.geo, transfer);
  geoBuffers(props.pack, transfer);
  for (const w of props.walls)
    for (const s of [w.whole, ...w.cells.map((c) => c.set)]) transfer.push(s.matrices.buffer, s.facet.buffer, s.foot.buffer, s.vis.buffer);
  return { parts: { tree, props, blocks, ms: performance.now() - t0 }, transfer };
}
