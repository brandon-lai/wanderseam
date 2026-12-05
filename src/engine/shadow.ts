import * as THREE from "three/webgpu";
import type { Vec3 } from "../world/types";
import { T, type N } from "./paint";

// The tree's still shadow without shadow maps. Its occluders are analytic: canopy clumps are
// soft spheres with dappled density and the wood is capsules. The ground within
// SHADOW_EXTENT of the trunk gets a one-time GPU bake; leaf cards and wood vertices get the
// same test on the CPU. Everything else (rocks, props, the walker) casts through the moving
// shadow map in sunshadow.ts.

export const SHADOW_EXTENT = 80; // ± metres
export const SHADOW_RES = 1024;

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
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v),
    l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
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

/** GPU version of the same test, unrolled per occluder. */
function visibilityNode(occ: Occluders, p: N, L: N): N {
  let vis: N = T.float(1);
  for (const s of occ.spheres) {
    const c = T.vec3(...s.c);
    const oc = c.sub(p);
    const tca = T.dot(oc, L);
    const d2 = T.dot(oc, oc).sub(tca.mul(tca));
    const r2 = s.r * s.r;
    const chord = T.sqrt(T.max(T.float(r2).sub(d2), 0)).mul(2);
    const q = p.add(L.mul(tca));
    const n = s.dapple > 0 ? T.mx_noise_float(q.mul(0.55)).mul(0.5).add(0.5) : T.float(0.5);
    const dens = T.float(s.density).mul(T.float(1 - s.dapple).add(n.mul(2 * s.dapple)));
    const edge = T.float(1).sub(T.smoothstep(r2 * 0.55, r2, d2));
    const block = T.float(1).sub(T.exp(dens.mul(chord).negate())).mul(edge).mul(T.step(0, tca));
    vis = vis.mul(T.float(1).sub(block));
  }
  for (const c of occ.capsules) {
    const a = T.vec3(...c.a);
    const ab = T.vec3(c.b[0] - c.a[0], c.b[1] - c.a[1], c.b[2] - c.a[2]);
    const ap = p.sub(a);
    const abL = T.dot(ab, L);
    const abab = dot(sub(c.b, c.a), sub(c.b, c.a));
    const apL = T.dot(ap, L);
    const apab = T.dot(ap, ab);
    const den = T.max(T.float(abab).sub(abL.mul(abL)), 1e-6);
    const sP = T.clamp(apab.sub(apL.mul(abL)).div(den), 0, 1);
    const q = a.add(ab.mul(sP));
    const t = T.max(T.dot(q.sub(p), L), 0);
    const d = T.length(p.add(L.mul(t)).sub(q));
    vis = vis.mul(T.smoothstep(c.r * 0.6, c.r * 1.25, d));
  }
  return vis;
}

/** The baked shadow: a square SHADOW_EXTENT either way of its centre (the tree's trunk). */
export type GroundShadow = {
  texture: THREE.Texture;
  center: [number, number];
  /** uv in the texture for a world xz. */
  uv: (xz: N) => N;
  /** Visibility at a world xz: the bake inside its square, full sun outside. */
  vis: (xz: N) => N;
};

function frame(center: [number, number]) {
  const c = T.vec2(center[0], center[1]);
  const uv = (xz: N) => xz.sub(c).add(SHADOW_EXTENT).div(2 * SHADOW_EXTENT);
  const inside = (xz: N) => {
    const d = T.abs(xz.sub(c));
    return T.step(T.max(d.x, d.y), SHADOW_EXTENT - 1);
  };
  return { uv, inside };
}

/**
 * The baked still shadows at a point above the ground (the walker under the tree): the
 * ground value where the point's own sun ray lands, since that ray passes through the
 * point on its way up to the canopy.
 */
export function stillVisAt(gs: GroundShadow, sunDir: THREE.Vector3, groundAt: (xz: N) => N) {
  const L = sunDir.clone().normalize();
  return (p: N): N => {
    const t = T.max(p.y.sub(groundAt(p.xz)), 0).div(L.y);
    return gs.vis(p.xz.sub(T.vec2(L.x, L.z).mul(t)));
  };
}

/**
 * Bake ground visibility into a texture: for each texel, the ground point under it is
 * tested against every occluder from four directions spread over a small sun disc, for a
 * soft painted penumbra.
 */
export function bakeGroundShadow(
  renderer: THREE.WebGPURenderer,
  occ: Occluders,
  sunDir: THREE.Vector3,
  heightAt: (xz: N) => N,
  center: [number, number],
): GroundShadow {
  const rt = new THREE.RenderTarget(SHADOW_RES, SHADOW_RES, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  rt.texture.name = "ground-shadow";
  const xz = T.screenUV.mul(2 * SHADOW_EXTENT).sub(SHADOW_EXTENT).add(T.vec2(center[0], center[1]));
  const h = heightAt(xz);
  const p = T.vec3(xz.x, h.add(0.02), xz.y);
  const L = sunDir.clone().normalize();
  // Tangent frame around the sun direction for the disc samples.
  const tA = new THREE.Vector3().crossVectors(L, new THREE.Vector3(0, 1, 0)).normalize();
  const tB = new THREE.Vector3().crossVectors(tA, L).normalize();
  const spread = 0.022; // radians: a little wider than the real sun, for painted softness
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ].map(([a, b]) => L.clone().addScaledVector(tA, a * spread).addScaledVector(tB, b * spread).normalize());
  let sum: N = T.float(0);
  for (const d of dirs) sum = sum.add(visibilityNode(occ, p, T.vec3(d.x, d.y, d.z)));
  const material = new THREE.MeshBasicNodeMaterial();
  material.fragmentNode = T.vec4(T.vec3(sum.mul(0.25)), 1);
  material.depthTest = false;
  material.depthWrite = false;
  const quad = new THREE.QuadMesh(material);
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  quad.render(renderer);
  renderer.setRenderTarget(prev);
  material.dispose();
  const f = frame(center);
  const texture = rt.texture;
  return {
    texture,
    center,
    uv: f.uv,
    vis: (xz: N) => T.mix(T.float(1), T.texture(texture, f.uv(xz)).r, f.inside(xz)),
  };
}
