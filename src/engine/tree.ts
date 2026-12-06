import * as THREE from "three/webgpu";
import type { Clump, Segment, TreeModel, Vec3 } from "../world/types";
import type { Rng } from "../world/rng";
import { T, type N, type Shared, makeSurface } from "./paint";
import { visibilityCPU, type Capsule, type Occluders } from "./shadow";

// The one huge tree: a short thick trunk that forks into a few limbs, branches out to
// about twenty-five leaf clumps filling a broad dome, and a few thousand painted leaf-dab
// cards. Each card's normal is bent outward from its clump (and a little from the whole
// canopy), so the stepped light turns every clump into one soft painted mass.

export type { Clump, Segment, TreeModel };

const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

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
      const c = curve ? curve.getPoint((k + t) / K).toArray() as Vec3 : lerp3(s.a, s.b, t);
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
      const off = u.clone().multiplyScalar(bx * env).addScaledVector(v, by * env);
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
  // Within a few metres one broad plate filled the view and the bark went smooth, so a
  // finer set of fissures (plates about a hand across) comes in near the eye.
  const nearBark = T.smoothstep(5, 1.8, T.length(T.positionWorld.sub(T.cameraPosition)));
  const fine = T.float(1)
    .sub(T.smoothstep(0.03, 0.11, T.abs(T.mx_noise_float(T.vec3(bc.x.mul(6.5), bc.y.mul(6.5), bc.z.mul(1.2).add(11.7))))))
    .mul(nearBark);
  const finePlates = T.mx_noise_float(T.vec3(bc.x.mul(5), bc.y.mul(5), bc.z.mul(1.6).add(2.9))).mul(nearBark);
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
  const relief = T.mix(T.float(1).sub(fissure.mul(0.5)).sub(fine.mul(0.38)).add(plates.mul(0.16)).add(finePlates.mul(0.14)).add(stroke.mul(0.3)), T.float(1).add(stroke.mul(0.7)), deep);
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
    detail: nearBark.mul(0.5),
    // The limb's terminator follows the bark's strokes and plates, so a limb reads as
    // painted wood rather than a lit cylinder.
    edgeBreak: stroke.mul(0.35).add(plates.mul(0.12)).mul(T.float(1).sub(deep)),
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
