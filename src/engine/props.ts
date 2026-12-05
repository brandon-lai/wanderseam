import * as THREE from "three/webgpu";
import type { Layout, Vec3 } from "./layout";
import type { Rng } from "../rng";
import type { Rgb } from "./recipe";
import { T, type Shared, makeSurface } from "./paint";
import { visibilityCPU, type Occluders } from "./shadow";

// The set dressing: the boulder beside the tree, one small figure seen from behind on the
// way to it, and a vermilion parasol at the tree's foot, the scene's one warm accent. All
// modelled here in code. The figure is a prop with no controller.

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

function placed(geo: THREE.BufferGeometry, m: THREE.Matrix4): THREE.BufferGeometry {
  return geo.applyMatrix4(m);
}

/** A tapered limb between two points. */
function limb(a: Vec3, b: Vec3, ra: number, rb: number, seg = 8): THREE.BufferGeometry {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const len = A.distanceTo(B);
  const g = new THREE.CylinderGeometry(rb, ra, len, seg, 1, false);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  const m = new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
  return placed(g, m);
}

function ellipsoid(c: Vec3, r: Vec3, w = 12, h = 8): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, w, h);
  return placed(g, new THREE.Matrix4().compose(new THREE.Vector3(...c), new THREE.Quaternion(), new THREE.Vector3(...r)));
}

/** Per-vertex sun visibility from the scene's occluders, baked once. */
function bakeVis(geo: THREE.BufferGeometry, occ: Occluders, sun: Vec3, skipOwn = 0.05) {
  const p = geo.attributes.position;
  const n = geo.attributes.normal;
  const vis = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const q: Vec3 = [p.getX(i) + n.getX(i) * skipOwn, p.getY(i) + n.getY(i) * skipOwn, p.getZ(i) + n.getZ(i) * skipOwn];
    vis[i] = visibilityCPU(occ, q, sun);
  }
  geo.setAttribute("vis", new THREE.BufferAttribute(vis, 1));
}

export function propOccluders(layout: Layout): Occluders {
  const b = layout.boulder;
  const f = layout.figure;
  const pa = layout.parasol;
  const top = parasolTop(layout);
  const spheres = [{ c: [b.center[0], b.center[1] - 0.2, b.center[2]] as Vec3, r: b.radius * 0.82, density: 6, dapple: 0 }];
  // Parasol canopy as a ring of soft spheres; a disc would be exact but this is a
  // shadow under a 2 m parasol seen from 20 m and more.
  const ring = 6;
  spheres.push({ c: top, r: 0.42, density: 5, dapple: 0 });
  for (let i = 0; i < ring; i++) {
    const a = (i / ring) * Math.PI * 2;
    spheres.push({ c: [top[0] + Math.cos(a) * 0.62, top[1] - 0.08, top[2] + Math.sin(a) * 0.62], r: 0.4, density: 5, dapple: 0 });
  }
  const fb = f.base;
  const capsules = [
    { a: [fb[0], fb[1] + 0.05, fb[2]] as Vec3, b: [fb[0], fb[1] + 1.45, fb[2]] as Vec3, r: 0.17 },
    { a: [fb[0], fb[1] + 1.5, fb[2]] as Vec3, b: [fb[0], fb[1] + 1.72, fb[2]] as Vec3, r: 0.13 },
    { a: pa.base, b: top, r: 0.03 },
  ];
  return { spheres, capsules };
}

function parasolTop(layout: Layout): Vec3 {
  const pa = layout.parasol;
  const [tx, tz] = pa.tilt;
  return [pa.base[0] + tx * pa.height, pa.base[1] + pa.height, pa.base[2] + tz * pa.height];
}

export type PropDeps = { strokes: THREE.Texture };

/** treeOcc: only the tree's occluders, so no prop shadows itself. */
export function createProps(layout: Layout, treeOcc: Occluders, s: Shared, rng: Rng, deps: PropDeps) {
  const { recipe } = s;
  const sun: Vec3 = [s.sunDir.x, s.sunDir.y, s.sunDir.z];
  const c3 = (rgb: number[]) => T.vec3(rgb[0], rgb[1], rgb[2]);
  const group = new THREE.Group();
  group.name = "props";

  // Boulder: a sphere cut by a dozen random planes into weathered facets, then softened
  // with a few long waves, squashed and sunk into the ground.
  {
    const b = layout.boulder;
    const geo = new THREE.IcosahedronGeometry(1, 12);
    const planes: { n: THREE.Vector3; d: number }[] = [];
    for (let i = 0; i < 13; i++) {
      const z = rng.range(-0.6, 1);
      const a = rng.next() * Math.PI * 2;
      const q = Math.sqrt(1 - z * z);
      planes.push({ n: new THREE.Vector3(q * Math.cos(a), z, q * Math.sin(a)), d: rng.range(0.72, 0.9) });
    }
    const waves = Array.from({ length: 6 }, () => ({
      k: new THREE.Vector3(rng.normal(), rng.normal(), rng.normal()).multiplyScalar(1.6),
      ph: rng.next() * 6.283,
      a: rng.range(0.015, 0.035),
    }));
    const p = geo.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).normalize();
      let r = 1;
      for (const pl of planes) {
        const c = v.dot(pl.n);
        if (c * r > pl.d) r = pl.d / c;
      }
      for (const w of waves) r += w.a * Math.sin(v.dot(w.k) + w.ph);
      v.multiplyScalar(r);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(...b.center),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng.next() * 6.283),
      new THREE.Vector3(b.radius * 1.12, b.radius * 0.62, b.radius * 0.9),
    );
    geo.applyMatrix4(m);
    geo.computeVertexNormals();
    // Occlusion toward the ground where the rock meets the grass.
    const ao = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) - (b.center[1] - b.radius * 0.62);
      ao[i] = Math.min(1, Math.max(0.25, y / (b.radius * 0.7)));
    }
    geo.setAttribute("ao", new THREE.BufferAttribute(ao, 1));
    bakeVis(geo, treeOcc, sun);

    const pw = T.positionWorld;
    const nw = T.normalize(T.normalWorld);
    const w = T.abs(nw);
    const wsum = w.x.add(w.y).add(w.z);
    const tri = T.texture(deps.strokes, pw.zy.div(1.3))
      .r.mul(w.x)
      .add(T.texture(deps.strokes, pw.xz.div(1.3).add(0.31)).r.mul(w.y))
      .add(T.texture(deps.strokes, pw.xy.div(1.3).add(0.67)).r.mul(w.z))
      .div(wsum)
      .sub(0.5);
    const k = T.float(1).add(tri.mul(0.55));
    const moss = T.smoothstep(0.55, 0.9, nw.y).mul(T.smoothstep(0.45, 0.6, T.texture(deps.strokes, pw.xz.div(3.1)).g));
    const lit = T.mix(c3(recipe.stone), c3(recipe.grassLit[1]), moss.mul(0.55)).mul(k);
    const shade = T.mix(c3(recipe.stone).mul(0.82), c3(recipe.grassDeep[2]), moss.mul(0.5)).mul(k);
    const mat = makeSurface(s, {
      name: "boulder",
      lit,
      shade,
      base: c3(recipe.stone),
      n: nw,
      vis: T.attribute("vis", "float"),
      ao: T.attribute("ao", "float"),
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = "boulder";
    group.add(mesh);
  }

  // The figure and the parasol share one vertex-coloured material.
  const parts: Part[] = [];
  {
    const f = layout.figure;
    const H = f.height / 1.74;
    const fig: Part[] = [];
    const add = (geo: THREE.BufferGeometry, color: Rgb) => fig.push({ geo, color });
    // Legs, weight a little on the right, trousers to the ankle.
    add(limb([0.095, 0.08, 0.02], [0.1, 0.86, 0], 0.058, 0.082), recipe.trousers);
    add(limb([-0.11, 0.08, -0.05], [-0.095, 0.86, 0], 0.058, 0.082), recipe.trousers);
    add(ellipsoid([0.095, 0.045, 0.06], [0.055, 0.045, 0.12]), recipe.hair);
    add(ellipsoid([-0.11, 0.045, 0.01], [0.055, 0.045, 0.12]), recipe.hair);
    add(ellipsoid([0, 0.9, 0], [0.18, 0.12, 0.12]), recipe.trousers);
    // Shirt: a lathe torso, slightly flattened front to back, hanging loose at the hip.
    const prof = [
      [0.0, 0.82],
      [0.185, 0.82],
      [0.18, 0.95],
      [0.17, 1.08],
      [0.19, 1.25],
      [0.205, 1.38],
      [0.15, 1.45],
      [0.06, 1.49],
      [0.0, 1.5],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const torso = new THREE.LatheGeometry(prof, 14);
    torso.applyMatrix4(new THREE.Matrix4().makeScale(1, 1, 0.68));
    torso.computeVertexNormals();
    add(torso, recipe.shirt);
    // Arms: shirt sleeves rolled to the elbow, then forearms and hands.
    add(limb([0.21, 1.4, 0], [0.25, 1.12, -0.02], 0.062, 0.055), recipe.shirt);
    add(limb([-0.21, 1.4, 0], [-0.25, 1.12, 0.01], 0.062, 0.055), recipe.shirt);
    add(limb([0.25, 1.12, -0.02], [0.27, 0.86, 0.04], 0.045, 0.036), recipe.skin);
    add(limb([-0.25, 1.12, 0.01], [-0.265, 0.86, 0.05], 0.045, 0.036), recipe.skin);
    add(ellipsoid([0.272, 0.81, 0.05], [0.035, 0.05, 0.03]), recipe.skin);
    add(ellipsoid([-0.267, 0.81, 0.06], [0.035, 0.05, 0.03]), recipe.skin);
    add(limb([0, 1.47, 0], [0, 1.56, 0.01], 0.05, 0.045), recipe.skin);
    add(ellipsoid([0, 1.61, 0.01], [0.092, 0.11, 0.1]), recipe.skin);
    add(ellipsoid([0, 1.62, -0.012], [0.095, 0.1, 0.095]), recipe.hair);
    // Straw hat: a wide brim and a low crown with a band.
    add(new THREE.CylinderGeometry(0.215, 0.225, 0.016, 18).translate(0, 1.69, 0), recipe.straw);
    add(new THREE.CylinderGeometry(0.095, 0.105, 0.1, 14).translate(0, 1.745, 0), recipe.straw);
    add(new THREE.CylinderGeometry(0.106, 0.106, 0.022, 14).translate(0, 1.705, 0), recipe.trousers);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(f.base[0], f.base[1] - 0.04, f.base[2]),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), f.facing),
      new THREE.Vector3(H, H, H),
    );
    for (const p of fig) {
      p.geo.applyMatrix4(m);
      parts.push(p);
    }
  }
  {
    const pa = layout.parasol;
    const top = parasolTop(layout);
    const axis = new THREE.Vector3(top[0] - pa.base[0], top[1] - pa.base[1], top[2] - pa.base[2]).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
    // Canopy: eight panels sagging between ribs, a shallow cone.
    const seg = 32;
    const rings = 5;
    const positions: number[] = [];
    const index: number[] = [];
    for (let j = 0; j <= rings; j++) {
      const t = j / rings;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const rib = Math.abs(Math.cos((a * 8) / 2));
        const r = pa.radius * t * (0.94 + 0.06 * rib);
        const y = 0.34 * (1 - t) - 0.05 * t * t * (1 - rib);
        positions.push(Math.cos(a) * r, y, Math.sin(a) * r);
      }
    }
    for (let j = 0; j < rings; j++)
      for (let i = 0; i < seg; i++) {
        const a = j * (seg + 1) + i;
        const b = a + seg + 1;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    const canopy = new THREE.BufferGeometry();
    canopy.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    canopy.setIndex(index);
    canopy.computeVertexNormals();
    canopy.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...top).sub(axis.clone().multiplyScalar(0.3)), q, new THREE.Vector3(1, 1, 1)));
    parts.push({ geo: canopy, color: recipe.accent });
    parts.push({ geo: limb(pa.base, [top[0] + axis.x * 0.08, top[1] + axis.y * 0.08, top[2] + axis.z * 0.08], 0.02, 0.016, 6), color: recipe.straw });
  }
  const geo = merge(parts);
  bakeVis(geo, treeOcc, sun);
  const col = T.attribute("color", "vec3");
  const mat = makeSurface(s, {
    name: "figure-parasol",
    lit: col,
    shade: col,
    n: T.normalize(T.normalWorld),
    vis: T.attribute("vis", "float"),
    translucency: T.float(0.25),
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "figure-parasol";
  group.add(mesh);
  return { group };
}
