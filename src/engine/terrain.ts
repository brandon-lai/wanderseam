import * as THREE from "three/webgpu";
import type { Layout, Vec3 } from "./layout";
import { T, type N, type Shared, makeSurface, rot2 } from "./paint";

// The ground: a polar grid centred on the tree out to 5 km, with radial spacing growing
// with distance so the horizon keeps its shape at a fixed vertex budget. Heights come
// from the layout on the CPU. A 512² height texture around the tree gives the grass and
// flowers their ground height in the vertex stage.

export const HEIGHT_EXTENT = 256; // ± metres covered by the height texture
export const HEIGHT_RES = 512;

export type HeightField = {
  texture: THREE.DataTexture;
  /** world xz → height-texture uv */
  uvOf: (p: N) => N;
  /** The same bilinear height on the CPU, in metres. */
  sample: (x: number, z: number) => number;
};

export function createHeightField(layout: Layout): HeightField {
  const n = HEIGHT_RES;
  const cell = (2 * HEIGHT_EXTENT) / (n - 1);
  const h = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    const z = -HEIGHT_EXTENT + j * cell;
    for (let i = 0; i < n; i++) h[j * n + i] = layout.height(-HEIGHT_EXTENT + i * cell, z);
  }
  const data = new Uint16Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const hl = h[j * n + Math.max(0, i - 1)];
      const hr = h[j * n + Math.min(n - 1, i + 1)];
      const hd = h[Math.max(0, j - 1) * n + i];
      const hu = h[Math.min(n - 1, j + 1) * n + i];
      const nx = -(hr - hl);
      const nz = -(hu - hd);
      const ny = 2 * cell;
      const l = Math.hypot(nx, ny, nz);
      const x = -HEIGHT_EXTENT + i * cell;
      const z = -HEIGHT_EXTENT + j * cell;
      data[k * 4] = THREE.DataUtils.toHalfFloat(h[k]);
      data[k * 4 + 1] = THREE.DataUtils.toHalfFloat(nx / l);
      data[k * 4 + 2] = THREE.DataUtils.toHalfFloat(nz / l);
      data[k * 4 + 3] = THREE.DataUtils.toHalfFloat(layout.meadowTone(x, z));
    }
  }
  const texture = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  // Texel centres sit on the sample points.
  const uvOf = (p: N) =>
    p.add(HEIGHT_EXTENT).div(2 * HEIGHT_EXTENT).mul((n - 1) / n).add(0.5 / n);
  const sample = (x: number, z: number) => {
    const fx = Math.min(n - 1, Math.max(0, (x + HEIGHT_EXTENT) / cell));
    const fz = Math.min(n - 1, Math.max(0, (z + HEIGHT_EXTENT) / cell));
    const i = Math.min(n - 2, Math.floor(fx));
    const j = Math.min(n - 2, Math.floor(fz));
    const u = fx - i;
    const v = fz - j;
    const a = h[j * n + i];
    const b = h[j * n + i + 1];
    const c = h[(j + 1) * n + i];
    const d = h[(j + 1) * n + i + 1];
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  };
  return { texture, uvOf, sample };
}

/** Polar terrain geometry with per-vertex height, normal and meadow tone. */
function polarGeometry(layout: Layout): THREE.BufferGeometry {
  const radii: number[] = [0];
  let r = 0;
  while (r < 5200) {
    r += Math.max(1.1, 0.021 * r);
    radii.push(r);
  }
  const segs = 384;
  const positions: number[] = [];
  const normals: number[] = [];
  const tones: number[] = [];
  const woods: number[] = [];
  const index: number[] = [];
  // centre vertex
  const push = (x: number, z: number) => {
    const y = layout.height(x, z);
    const nn: Vec3 = layout.normal(x, z);
    positions.push(x, y, z);
    normals.push(nn[0], nn[1], nn[2]);
    tones.push(layout.meadowTone(x, z));
    woods.push(layout.woods(x, z));
  };
  push(0, 0);
  for (let ring = 1; ring < radii.length; ring++) {
    const rr = radii[ring];
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      push(Math.cos(a) * rr, Math.sin(a) * rr);
    }
  }
  for (let s = 0; s < segs; s++) {
    index.push(0, 1 + ((s + 1) % segs), 1 + s);
  }
  for (let ring = 1; ring < radii.length - 1; ring++) {
    const a0 = 1 + (ring - 1) * segs;
    const b0 = 1 + ring * segs;
    for (let s = 0; s < segs; s++) {
      const s1 = (s + 1) % segs;
      index.push(a0 + s, a0 + s1, b0 + s);
      index.push(a0 + s1, b0 + s1, b0 + s);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute("tone", new THREE.Float32BufferAttribute(tones, 1));
  g.setAttribute("woods", new THREE.Float32BufferAttribute(woods, 1));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

export type TerrainDeps = {
  strokes: THREE.Texture;
  shadowTex: THREE.Texture;
  shadowUv: (p: N) => N;
  /** Sun visibility on the ground from the moving shadow map (sunshadow.ts). */
  sunGround?: (xz: N) => N;
};

export function createTerrain(layout: Layout, s: Shared, deps: TerrainDeps) {
  const geometry = polarGeometry(layout);
  const { recipe } = s;
  const pos = T.positionWorld;
  const nrm = T.normalize(T.attribute("normal", "vec3"));
  const tone = T.attribute("tone", "float");

  // Triplanar brush strokes. Each axis projection lays its strokes along the fall line as
  // it appears in that plane, as a painter lays ground strokes downhill, and the three are
  // blended by the sharpened normal, so steep faces get strokes running down them instead
  // of a top-down texture stretched into smears. On flats the top projection's strokes run
  // across the view instead, since a flat has no fall line.
  const strokesAlong = (coords: N, dir: N, salt: number) => {
    const ang = T.atan(dir.y, dir.x).negate();
    const a = T.texture(deps.strokes, rot2(coords.div(2.6).add(salt), ang)).r;
    const b = T.texture(deps.strokes, rot2(coords.div(7.5).add(salt + 0.37), ang.add(0.25))).r;
    return a.mul(0.6).add(b.mul(0.4));
  };
  const slope = T.vec2(nrm.x, nrm.z);
  const slopeLen = T.length(slope);
  const view = T.normalize(pos.sub(T.cameraPosition).xz);
  const across = T.vec2(view.y.negate(), view.x);
  const flow = T.normalize(T.mix(across, slope.div(T.max(slopeLen, 1e-4)), T.smoothstep(0.04, 0.18, slopeLen)));
  // The downhill tangent, n(n·up) − up. Its vertical part is kept below zero so the side
  // planes' stroke direction stays defined on flats, where their weight is nil anyway.
  const fall = nrm.mul(nrm.y).sub(T.vec3(0, 1, 0));
  const fallY = T.min(fall.y, -1e-3);
  const w4 = T.pow(T.abs(nrm), T.vec3(4));
  const w = w4.div(w4.x.add(w4.y).add(w4.z));
  const stroke = strokesAlong(pos.xz, flow, 0)
    .mul(w.y)
    .add(strokesAlong(pos.zy, T.vec2(fall.z, fallY), 0.41).mul(w.x))
    .add(strokesAlong(pos.xy, T.vec2(fall.x, fallY), 0.83).mul(w.z))
    .sub(0.5);

  const c = (rgb: number[]) => T.vec3(rgb[0], rgb[1], rgb[2]);
  const lit = T.mix(T.mix(c(recipe.grassDeep[0]), c(recipe.grassLit[1]), tone), c(recipe.grassLit[0]), T.smoothstep(0.6, 1, tone));
  const shade = T.mix(c(recipe.grassDeep[1]), c(recipe.grassDeep[0]), tone);
  // Ground under the distant woods darkens to their leaf colour, broken up by large dabs
  // so copse edges read as painted rather than traced.
  const dab = T.texture(deps.strokes, pos.xz.div(90)).g.sub(0.5);
  const woods = T.smoothstep(0.2, 0.6, T.attribute("woods", "float").add(dab.mul(0.5)));
  const litF = T.mix(lit, c(recipe.leaf[0]), woods.mul(0.8));
  const shadeF = T.mix(shade, c(recipe.leaf[1]), woods.mul(0.8));
  const k = T.float(1).add(stroke.mul(0.5));

  const vis = T.texture(deps.shadowTex, deps.shadowUv(pos.xz)).r;
  const inShadowArea = T.step(T.max(T.abs(pos.x), T.abs(pos.z)), 79);
  const visF = T.mix(T.float(1), vis, inShadowArea).mul(deps.sunGround ? deps.sunGround(pos.xz) : 1);

  const material = makeSurface(s, {
    name: "terrain",
    lit: litF.mul(k),
    shade: shadeF.mul(k),
    base: litF,
    n: nrm,
    vis: visF,
    castEdge: true,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.name = "terrain";
  return { mesh, material, geometry };
}
