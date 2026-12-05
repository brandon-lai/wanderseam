import * as THREE from "three/webgpu";
import type { Layout, Vec3 } from "./layout";
import type { Rng } from "../world/rng";
import { T, type N, type Shared, makeSurface } from "./paint";
import { visibilityCPU, type Capsule, type Occluders, type Sphere } from "./shadow";

// The one huge tree: a short thick trunk that forks into a few limbs, branches out to
// about twenty-five leaf clumps filling a broad dome, and a few thousand painted leaf-dab
// cards. Each card's normal is bent outward from its clump (and a little from the whole
// canopy), so the stepped light turns every clump into one soft painted mass.

export type Segment = { a: Vec3; b: Vec3; ra: number; rb: number };
export type Clump = Sphere & { cards: number };

export type TreeModel = {
  base: Vec3;
  canopyCenter: Vec3;
  canopyRadii: Vec3;
  clumps: Clump[];
  wood: Segment[];
};

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function buildTreeModel(layout: Layout, rng: Rng): TreeModel {
  const B = layout.tree.base;
  const C: Vec3 = add(B, [0, 13, 0]);
  const R: Vec3 = [12.5, 7.5, 12.5];
  const clumps: Clump[] = [];

  const tryPlace = (s0: number, s1: number, rMin: number, rMax: number, yMin: number, tries: number, want: number) => {
    let placed = 0;
    for (let t = 0; t < tries && placed < want; t++) {
      const az = rng.next() * Math.PI * 2;
      const el = Math.asin(rng.range(yMin, 1));
      const d: Vec3 = [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)];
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
  for (const c of clumps) c.cards = Math.round(150 * Math.pow(c.r / 3.5, 2));

  // Wood. The trunk leans and bends a little; the fork is low and wide, like an old oak.
  const wood: Segment[] = [];
  const F: Vec3 = add(B, [0.35, 5.0, -0.2]);
  const trunkMid: Vec3 = add(B, [-0.15, 2.6, 0.12]);
  wood.push({ a: add(B, [0, -0.8, 0]), b: trunkMid, ra: 1.15, rb: 0.92 });
  wood.push({ a: trunkMid, b: F, ra: 0.92, rb: 0.78 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const dir: Vec3 = [Math.cos(a), 0, Math.sin(a)];
    wood.push({
      a: add(B, add(scale(dir, 0.5), [0, 0.7, 0])),
      b: add(B, add(scale(dir, rng.range(2.0, 2.8)), [0, -0.35, 0])),
      ra: 0.5,
      rb: 0.12,
    });
  }
  const limbEnds: Vec3[] = [];
  const nLimbs = 4;
  const az0 = rng.next() * Math.PI * 2;
  for (let i = 0; i < nLimbs; i++) {
    const az = az0 + (i / nLimbs) * Math.PI * 2 + rng.range(-0.35, 0.35);
    const reach = rng.range(5.5, 7.5);
    const end: Vec3 = add(F, [Math.cos(az) * reach, rng.range(4.5, 6.5), Math.sin(az) * reach]);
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

export function treeOccluders(model: TreeModel): Occluders {
  const capsules: Capsule[] = model.wood
    .filter((w) => w.ra > 0.2)
    .map((w) => ({ a: w.a, b: w.b, r: (w.ra + w.rb) / 2 }));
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

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Tapered tubes for the trunk, roots, limbs and branches, with CPU sun visibility and
 * canopy depth per vertex. Each tube bends a little along its length and its section is
 * lobed, never a perfect cylinder; the bends and lobes vanish at both ends, so tubes still
 * meet the knuckles at their joints. `barkc` holds each point's place on the unbent tube
 * (x and y around it, z along it, in metres), so bark fissures run along every limb. */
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
  for (const s of model.wood) {
    const axis = new THREE.Vector3(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]);
    const len = axis.length();
    axis.normalize();
    const helper = Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(axis, helper).normalize();
    const v = new THREE.Vector3().crossVectors(axis, u).normalize();
    const base = pos.length / 3;
    const rings = Math.max(3, Math.ceil(len / 0.6) + 1);
    const bendDir = rng.next() * Math.PI * 2;
    const bend = len * rng.range(0.015, 0.04);
    const bx = Math.cos(bendDir) * bend;
    const by = Math.sin(bendDir) * bend;
    const lobeAmp = s.ra > 0.7 ? 0.09 : 0.05;
    const ph1 = rng.next() * 6.283;
    const ph2 = rng.next() * 6.283;
    for (let k = 0; k < rings; k++) {
      const t = k / (rings - 1);
      const r = s.ra + (s.rb - s.ra) * t;
      const env = Math.sin(Math.PI * t);
      const c = lerp3(s.a, s.b, t);
      const off = u.clone().multiplyScalar(bx * env).addScaledVector(v, by * env);
      for (let i = 0; i <= radial; i++) {
        const a = (i / radial) * Math.PI * 2;
        const n = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
        const lobe = 1 + lobeAmp * env * (0.6 * Math.sin(3 * a + ph1) + 0.4 * Math.sin(5 * a + ph2));
        const p: Vec3 = [c[0] + off.x + n.x * r * lobe, c[1] + off.y + n.y * r * lobe, c[2] + off.z + n.z * r * lobe];
        pos.push(...p);
        nrm.push(n.x, n.y, n.z);
        uvs.push((t * len) / 3, i / radial);
        barkc.push(Math.cos(a) * r, Math.sin(a) * r, t * len);
        vis.push(visibilityCPU(occ, [p[0] + n.x * 0.05, p[1] + n.y * 0.05, p[2] + n.z * 0.05], sunDir));
        deep.push(canopyDepth(model, p));
      }
      seams.push([base + k * (radial + 1), base + k * (radial + 1) + radial]);
    }
    // Counter-clockwise seen from outside: ring i runs anticlockwise about the axis.
    for (let k = 0; k < rings - 1; k++) {
      for (let i = 0; i < radial; i++) {
        const a = base + k * (radial + 1) + i;
        const b = a + radial + 1;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  // A knuckle at every joint, so two tubes meeting at an angle never leave a notch.
  const joints = new Map<string, { p: Vec3; r: number }>();
  const key = (p: Vec3) => p.map((x) => x.toFixed(3)).join(",");
  for (const s of model.wood) {
    for (const e of model.wood) {
      if (e !== s && key(e.b) === key(s.a)) {
        const j = joints.get(key(s.a));
        const r = Math.max(e.rb, s.ra);
        if (!j || j.r < r) joints.set(key(s.a), { p: s.a, r });
      }
    }
  }
  const rows = 8;
  for (const { p: c, r } of joints.values()) {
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
        barkc.push(n[0] * r, n[2] * r, n[1] * r);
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

export type TreeDeps = {
  leafAtlas: THREE.Texture;
  strokes: THREE.Texture;
  weave: THREE.Texture;
  /** Sun visibility from the moving shadow map at a solid surface point (sunshadow.ts). */
  sunAt?: (p: N, n: N) => N;
};

export function createTree(model: TreeModel, occ: Occluders, s: Shared, rng: Rng, deps: TreeDeps) {
  const { recipe } = s;
  const sun: Vec3 = [s.sunDir.x, s.sunDir.y, s.sunDir.z];
  const c3 = (rgb: number[]) => T.vec3(rgb[0], rgb[1], rgb[2]);
  const group = new THREE.Group();
  group.name = "tree";

  // Wood
  const woodGeo = woodGeometry(model, occ, sun, rng.fork("wood"));
  const bc = T.attribute("barkc", "vec3");
  // Bark: long fissures running along each limb between broad plates, wide enough to
  // survive the brush (about 0.2 m across on the trunk), plus a stroke texture laid along
  // the limb for the paint itself.
  const fissure = T.float(1).sub(T.smoothstep(0.06, 0.22, T.abs(T.mx_noise_float(T.vec3(bc.x.mul(1.8), bc.y.mul(1.8), bc.z.mul(0.3))))));
  const plates = T.mx_noise_float(T.vec3(bc.x.mul(1.1), bc.y.mul(1.1), bc.z.mul(0.25).add(5.3)));
  // The trunk stands in the canopy's shade, where the stepped light alone would paint it
  // one flat brown: turn it, darker on the side away from the sun and lighter where the
  // sunlit meadow bounces into it, so it reads round.
  const nW = T.normalize(T.normalWorld);
  const turn = T.dot(nW, T.normalize(T.vec3(s.sunDir.x, 0, s.sunDir.z))).mul(0.5).add(0.5);
  const wuv = T.uv();
  const stroke = T.texture(deps.strokes, T.vec2(wuv.x.mul(0.5), wuv.y.mul(3.2))).r.sub(0.5);
  // Branches buried among the leaves sit in the canopy's own dusk, so they read as dark
  // gaps rather than as warm flecks competing with the one warm accent.
  const deep = T.attribute("deep", "float");
  // The bark's relief and turn belong to the limbs in the open; the buried branches keep
  // the canopy's coloured dusk, never a grey near-black.
  const relief = T.mix(T.float(1).sub(fissure.mul(0.5)).add(plates.mul(0.16)).add(stroke.mul(0.3)), T.float(1).add(stroke.mul(0.7)), deep);
  const wk = relief.mul(T.mix(1, 0.5, deep));
  // Lichen: a cool grey-green on the plates of the shaded side.
  const lichen = T.smoothstep(0.3, 0.55, plates).mul(0.16);
  // Sun flecks through the canopy: soft blobs about a hand across where light gets
  // through the leaves onto the shaded trunk and limbs (only where the bark faces the sun).
  const fleck = T.smoothstep(0.63, 0.69, T.texture(deps.weave, T.vec2(wuv.x.mul(0.75), wuv.y.mul(1.7)).add(0.41)).g).mul(
    T.float(1).sub(deep),
  );
  const woodMat = makeSurface(s, {
    name: "wood",
    lit: T.mix(c3(recipe.wood), c3(recipe.leaf[2]), deep.mul(0.5)).mul(wk),
    shade: T.mix(T.mix(c3(recipe.woodShade), c3(recipe.stone).mul(T.vec3(1.1, 0.62, 0.6)), lichen), c3(recipe.leaf[1]), deep.mul(0.6))
      .mul(wk)
      .mul(T.mix(T.mix(0.7, 1.15, turn), T.float(1), deep)),
    base: c3(recipe.wood),
    n: T.normalize(T.normalWorld),
    vis: T.max(T.attribute("vis", "float"), fleck.mul(0.85)).mul(deps.sunAt ? deps.sunAt(T.positionWorld, T.normalize(T.normalWorld)) : 1),
    wrap: 0.25,
  });
  const wood = new THREE.Mesh(woodGeo, woodMat);
  wood.name = "wood";
  group.add(wood);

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
  const quad = new THREE.PlaneGeometry(1, 1);
  const iCenter = new THREE.InstancedBufferAttribute(center, 4);
  const iClump = new THREE.InstancedBufferAttribute(clumpC, 4);
  const iExtra = new THREE.InstancedBufferAttribute(extra, 4);
  const aC = T.instancedBufferAttribute(iCenter);
  const aK = T.instancedBufferAttribute(iClump);
  const aE = T.instancedBufferAttribute(iExtra);

  const corner = T.attribute("position", "vec3").xy;
  const rot = aK.w;
  const cr = T.cos(rot);
  const sr = T.sin(rot);
  const rc = T.vec2(corner.x.mul(cr).sub(corner.y.mul(sr)), corner.x.mul(sr).add(corner.y.mul(cr)));
  const world = aC.xyz.add(s.u.camRight.mul(rc.x.mul(aC.w))).add(s.u.camUp.mul(rc.y.mul(aC.w)));
  const variant = aE.w;
  const cell = T.vec2(T.mod(variant, 2), T.floor(variant.div(2)));
  const auv = T.uv().add(cell).mul(0.5);
  const tex = T.texture(deps.leafAtlas, auv);
  const pw = T.positionWorld;
  const clumpCenter = T.varying(aK.xyz);
  const bent = T.normalize(T.mix(pw.sub(clumpCenter), pw.sub(T.vec3(...C)), 0.35));
  const tone = T.varying(aE.z).mul(0.6).add(tex.r.mul(0.4));
  const swell = T.float(0.82).add(tex.g.mul(0.3));
  const lit = T.mix(c3(recipe.leafLight), c3(recipe.grassLit[1]), tone).mul(swell);
  const shade = T.mix(c3(recipe.leaf[0]), c3(recipe.leaf[1]), tone).mul(swell);
  const leafMat = makeSurface(s, {
    name: "leaves",
    position: world,
    lit,
    shade,
    base: T.mix(c3(recipe.leaf[0]), c3(recipe.grassLit[1]), T.varying(aE.z)),
    n: bent,
    plainNormal: true,
    vis: T.varying(aE.x),
    ao: T.varying(aE.y),
    translucency: T.float(0.35),
    opacity: tex.a,
    side: THREE.DoubleSide,
  });
  const leaves = new THREE.Mesh(quad, leafMat);
  (leaves as unknown as { count: number }).count = k;
  leaves.frustumCulled = false;
  leaves.name = "leaves";
  group.add(leaves);

  return { group, wood, leaves, cards: k };
}

export type { N };
