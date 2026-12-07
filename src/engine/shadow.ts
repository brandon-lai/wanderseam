import * as THREE from "three/webgpu";
import type { Vec3 } from "../world/types";
import { T, type N } from "./paint";
import type { Occluders } from "./bake";

// The tree's still shadow without shadow maps. Its occluders are analytic: canopy clumps are
// soft spheres with dappled density and the wood is capsules. The ground within
// SHADOW_EXTENT of the trunk gets a one-time GPU bake; leaf cards and wood vertices get the
// same test on the CPU (bake.ts, in the generator's worker). Everything else (rocks, props,
// the walker) casts through the moving shadow map in sunshadow.ts.

export const SHADOW_EXTENT = 80; // ± metres
export const SHADOW_RES = 1024;
// The occluders and their CPU test live with the rest of a world's CPU build (bake.ts).
export { visibilityCPU, type Capsule, type Occluders, type Sphere } from "./bake";

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The bake's occluder budget: the generator's tree has at most 28 clumps and 44 limbs thick
 *  enough to count (world/tree.ts). */
export const MAX_SPHERES = 32;
export const MAX_CAPSULES = 48;

/** One world's baked ground shadow: a square SHADOW_EXTENT either way of its centre (the
 *  tree's trunk). */
export type BakedShadow = {
  texture: THREE.Texture;
  center: [number, number];
  dispose: () => void;
};

/**
 * The ground shadow as the shared materials read it: a texture slot and its centre, bound
 * to each world's bake before that world draws (bind()), so every world shares one compile.
 */
export type GroundShadow = {
  /** uv in the texture for a world xz. */
  uv: (xz: N) => N;
  /** Visibility at a world xz: the bake inside its square, full sun outside. */
  vis: (xz: N) => N;
  bind: (b: BakedShadow) => void;
};

export function groundShadowNodes(first: BakedShadow): GroundShadow {
  const slot = T.uniformTexture(first.texture);
  const center = T.uniform(new THREE.Vector2(first.center[0], first.center[1]));
  const uv = (xz: N) =>
    xz
      .sub(center)
      .add(SHADOW_EXTENT)
      .div(2 * SHADOW_EXTENT);
  const inside = (xz: N) => {
    const d = T.abs(xz.sub(center));
    return T.step(T.max(d.x, d.y), SHADOW_EXTENT - 1);
  };
  return {
    uv,
    vis: (xz: N) => T.mix(T.float(1), T.texture(slot, uv(xz)).r, inside(xz)),
    bind: (b) => {
      slot.value = b.texture;
      center.value.set(b.center[0], b.center[1]);
    },
  };
}

/**
 * The baked still shadows at a point above the ground (the walker under the tree): the
 * ground value where the point's own sun ray lands, since that ray passes through the
 * point on its way up to the canopy. sunDir is the shared (unit) sun uniform.
 */
export function stillVisAt(gs: GroundShadow, sunDir: N, groundAt: (xz: N) => N) {
  return (p: N): N => {
    const t = T.max(p.y.sub(groundAt(p.xz)), 0).div(sunDir.y);
    return gs.vis(p.xz.sub(T.vec2(sunDir.x, sunDir.z).mul(t)));
  };
}

/**
 * The ground bake, built once for the session: for each texel, the ground point under it is
 * tested against every occluder from four directions spread over a small sun disc, for a
 * soft painted penumbra. The occluders, the sun and the square's centre are uniforms, so
 * every world bakes with the one compiled pipeline. heightAt reads the bound world's maps.
 */
export function createShadowBaker(renderer: THREE.WebGPURenderer, heightAt: (xz: N) => N) {
  const center = T.uniform(new THREE.Vector2());
  const dirs = [0, 1, 2, 3].map(() => T.uniform(new THREE.Vector3(0, 1, 0)));
  const v4 = (n: number) => Array.from({ length: n }, () => new THREE.Vector4());
  // Spheres: centre and r²; then r²·0.55, density and dapple. Capsules: a and r·0.6; then
  // b − a and r·1.25; and |b − a|². Precomputed here as the unrolled bake had them as
  // constants, so the numbers reach the shader the same.
  const sphA = T.uniformArray(v4(MAX_SPHERES), "vec4");
  const sphB = T.uniformArray(v4(MAX_SPHERES), "vec4");
  const capA = T.uniformArray(v4(MAX_CAPSULES), "vec4");
  const capB = T.uniformArray(v4(MAX_CAPSULES), "vec4");
  const capC = T.uniformArray(new Array<number>(MAX_CAPSULES).fill(0), "float");
  const nS = T.uniform(0, "int");
  const nC = T.uniform(0, "int");

  const visibility = T.Fn(([p, L]: [N, N]) => {
    const vis = T.float(1).toVar();
    T.Loop({ start: T.int(0), end: nS, type: "int", condition: "<" }, ({ i }: { i: N }) => {
      const a = sphA.element(i);
      const b = sphB.element(i);
      const oc = a.xyz.sub(p);
      const tca = T.dot(oc, L);
      const d2 = T.dot(oc, oc).sub(tca.mul(tca));
      const chord = T.sqrt(T.max(a.w.sub(d2), 0)).mul(2);
      const q = p.add(L.mul(tca));
      const n = T.mx_noise_float(q.mul(0.55)).mul(0.5).add(0.5);
      const dens = b.y.mul(
        T.float(1)
          .sub(b.z)
          .add(n.mul(b.z.mul(2))),
      );
      const edge = T.float(1).sub(T.smoothstep(b.x, a.w, d2));
      const block = T.float(1)
        .sub(T.exp(dens.mul(chord).negate()))
        .mul(edge)
        .mul(T.step(0, tca));
      vis.mulAssign(T.float(1).sub(block));
    });
    T.Loop({ start: T.int(0), end: nC, type: "int", condition: "<" }, ({ i }: { i: N }) => {
      const A = capA.element(i);
      const B = capB.element(i);
      const a = A.xyz;
      const ab = B.xyz;
      const ap = p.sub(a);
      const abL = T.dot(ab, L);
      const apL = T.dot(ap, L);
      const apab = T.dot(ap, ab);
      const den = T.max(capC.element(i).sub(abL.mul(abL)), 1e-6);
      const sP = T.clamp(apab.sub(apL.mul(abL)).div(den), 0, 1);
      const q = a.add(ab.mul(sP));
      const t = T.max(T.dot(q.sub(p), L), 0);
      const d = T.length(p.add(L.mul(t)).sub(q));
      vis.mulAssign(T.smoothstep(A.w, B.w, d));
    });
    return vis;
  });

  const xz = T.screenUV
    .mul(2 * SHADOW_EXTENT)
    .sub(SHADOW_EXTENT)
    .add(center);
  const p = T.vec3(xz.x, heightAt(xz).add(0.02), xz.y);
  let sum: N = T.float(0);
  for (const d of dirs) sum = sum.add(visibility(p, d));
  const material = new THREE.MeshBasicNodeMaterial();
  material.fragmentNode = T.vec4(T.vec3(sum.mul(0.25)), 1);
  material.depthTest = false;
  material.depthWrite = false;
  material.name = "ground-shadow-bake";
  const quad = new THREE.QuadMesh(material);

  /** Bakes one world's ground shadow (its maps bound). */
  const bake = (occ: Occluders, sunDir: THREE.Vector3, at: [number, number]): BakedShadow => {
    if (occ.spheres.length > MAX_SPHERES || occ.capsules.length > MAX_CAPSULES) throw new Error("ground shadow: too many occluders");
    const rt = new THREE.RenderTarget(SHADOW_RES, SHADOW_RES, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    rt.texture.name = "ground-shadow";
    center.value.set(at[0], at[1]);
    const L = sunDir.clone().normalize();
    // Tangent frame around the sun direction for the disc samples.
    const tA = new THREE.Vector3().crossVectors(L, new THREE.Vector3(0, 1, 0)).normalize();
    const tB = new THREE.Vector3().crossVectors(tA, L).normalize();
    const spread = 0.022; // radians: a little wider than the real sun, for painted softness
    [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ].forEach(([a, b], i) =>
      dirs[i].value
        .copy(L)
        .addScaledVector(tA, a * spread)
        .addScaledVector(tB, b * spread)
        .normalize(),
    );
    occ.spheres.forEach((s, i) => {
      const r2 = s.r * s.r;
      (sphA.array[i] as THREE.Vector4).set(s.c[0], s.c[1], s.c[2], r2);
      (sphB.array[i] as THREE.Vector4).set(r2 * 0.55, s.density, s.dapple, 0);
    });
    occ.capsules.forEach((c, i) => {
      const ab = sub(c.b, c.a);
      (capA.array[i] as THREE.Vector4).set(c.a[0], c.a[1], c.a[2], c.r * 0.6);
      (capB.array[i] as THREE.Vector4).set(ab[0], ab[1], ab[2], c.r * 1.25);
      (capC.array as number[])[i] = dot(ab, ab);
    });
    nS.value = occ.spheres.length;
    nC.value = occ.capsules.length;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(rt);
    quad.render(renderer);
    renderer.setRenderTarget(prev);
    return { texture: rt.texture, center: at, dispose: () => rt.dispose() };
  };
  return { bake, material };
}
