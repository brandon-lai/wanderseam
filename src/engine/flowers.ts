import * as THREE from "three/webgpu";
import type { Layout } from "./layout";
import type { Rng } from "../rng";
import { T, type N, type Shared, makeSurface } from "./paint";
import type { HeightField } from "./terrain";

// Wildflowers at the PRD's scale: hundreds of thousands of painted dabs in drifts across
// the meadow, culled on the GPU every frame. On WebGPU a compute pass tests each flower
// against the view frustum, thins distant ones by a stable per-flower rank (and grows the
// survivors, up to 1.8 times, so a drift keeps some painted weight), drops sub-pixel
// ones, and appends the rest to a list drawn with one indirect draw. WebGL2 has no
// compute or indirect draws, so there the same keep rule runs in the vertex stage and
// culled flowers collapse to nothing before rasterisation.

export const FLOWER_EXTENT = 150;
export const FLOWER_DEFAULT = 320_000;

export type FlowerDeps = {
  atlas: THREE.Texture;
  height: HeightField;
  shadowTex: THREE.Texture;
  shadowUv: (xz: N) => N;
};

type FlowerData = { a: Float32Array; b: Float32Array; count: number };

function scatter(layout: Layout, rng: Rng, target: number): FlowerData {
  // Density on a 1 m grid, then bilinear lookups while scattering.
  const E = FLOWER_EXTENT;
  const n = 2 * E + 1;
  const grid = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) grid[j * n + i] = layout.flowerDensity(i - E, j - E);
  const dens = (x: number, z: number) => {
    const fx = x + E;
    const fz = z + E;
    const i = Math.min(n - 2, Math.max(0, Math.floor(fx)));
    const j = Math.min(n - 2, Math.max(0, Math.floor(fz)));
    const u = fx - i;
    const v = fz - j;
    const a = grid[j * n + i];
    const b = grid[j * n + i + 1];
    const c = grid[(j + 1) * n + i];
    const d = grid[(j + 1) * n + i + 1];
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  };
  const a = new Float32Array(target * 4);
  const b = new Float32Array(target * 4);
  const tree = layout.tree.base;
  const boulder = layout.boulder;
  let count = 0;
  let guard = 0;
  while (count < target && guard < target * 12) {
    guard++;
    const x = rng.range(-E, E);
    const z = rng.range(-E, E);
    const p = dens(x, z);
    if (rng.next() >= p * p) continue;
    if (Math.hypot(x - tree[0], z - tree[2]) < 2.2) continue;
    if (Math.hypot(x - boulder.center[0], z - boulder.center[2]) < boulder.radius * 1.05) continue;
    const kind = rng.next();
    // Mostly cream-white, then pale ochre-yellow, a little cobalt and pale ultramarine.
    const color = kind < 0.56 ? 0 : kind < 0.7 ? 1 : kind < 0.9 ? 3 : 4;
    const variant = color === 1 || color === 4 ? (rng.next() < 0.5 ? 1 : 3) : rng.next() < 0.75 ? 0 : 2;
    // Heads ride at the top of the tall grass, so the drifts read from eye height.
    a.set([x, z, rng.next(), rng.range(0.03, 0.055)], count * 4);
    b.set([color, variant, rng.next() * 6.283, rng.range(0.45, 0.95)], count * 4);
    count++;
  }
  return { a: a.subarray(0, count * 4), b: b.subarray(0, count * 4), count };
}

export function createFlowers(layout: Layout, rng: Rng, s: Shared, deps: FlowerDeps, opts: { webgpu: boolean; count: number }) {
  const { recipe, u } = s;
  const data = scatter(layout, rng, opts.count);
  const count = data.count;

  const uniforms = {
    viewProj: T.uniform(new THREE.Matrix4()),
    camPos: T.uniform(new THREE.Vector3()),
    near: T.uniform(10), // metres within which every flower is drawn
    pmin: T.uniform(0.035),
    pixelScale: u.pixelScale,
  };

  // The keep rule, shared by the compute cull and the WebGL2 vertex path.
  const keepRule = (xz: N, y: N, rank: N, size: N) => {
    const d = T.length(T.vec3(xz.x, y, xz.y).sub(uniforms.camPos));
    const p = T.clamp(uniforms.near.div(T.max(d, 0.001)).pow(2), uniforms.pmin, 1);
    const grow = T.min(T.inverseSqrt(p), 1.8);
    const px = size.mul(grow).mul(uniforms.pixelScale).div(T.max(d, 0.001));
    const keep = rank.lessThan(p).and(px.greaterThan(0.35));
    return { keep, grow };
  };

  const geometry = new THREE.BufferGeometry();
  // Two triangles, corners in ±0.5.
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3),
  );
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));

  let fa: N;
  let fb: N;
  let vertexKeep: N = T.float(1);
  let vertexGrow: N = T.float(1);
  let computeNodes: N[] = [];

  if (opts.webgpu) {
    const aAttr = new THREE.StorageBufferAttribute(data.a, 4);
    const bAttr = new THREE.StorageBufferAttribute(data.b, 4);
    const visAttr = new THREE.StorageBufferAttribute(new Uint32Array(count), 1);
    const counterAttr = new THREE.StorageBufferAttribute(new Uint32Array(1), 1);
    const argsAttr = new THREE.IndirectStorageBufferAttribute(new Uint32Array([6, 0, 0, 0]), 4);
    const aRead = T.storage(aAttr, "vec4", count).toReadOnly();
    const bRead = T.storage(bAttr, "vec4", count).toReadOnly();
    const visible = T.storage(visAttr, "uint", count);
    const visibleRead = T.storage(visAttr, "uint", count).toReadOnly();
    const counter = T.storage(counterAttr, "uint", 1).toAtomic();
    const args = T.storage(argsAttr, "uint", 4);
    const hf = deps.height;

    const cull = T.Fn(() => {
      const i = T.instanceIndex;
      const fA = aRead.element(i);
      const fB = bRead.element(i);
      const xz = fA.xy;
      const y = T.textureLevel(hf.texture, hf.uvOf(xz), 0).r.add(fB.w);
      const clip = uniforms.viewProj.mul(T.vec4(xz.x, y, xz.y, 1));
      const m = clip.w.mul(1.08).add(0.5);
      const inFrustum = clip.w
        .greaterThan(0.2)
        .and(T.abs(clip.x).lessThan(m))
        .and(T.abs(clip.y).lessThan(m));
      const { keep } = keepRule(xz, y, fA.z, fA.w);
      T.If(inFrustum.and(keep), () => {
        const slot = T.atomicAdd(counter.element(0), T.uint(1));
        visible.element(slot).assign(i);
      });
    })().compute(count, [64]);

    const finalize = T.Fn(() => {
      args.element(0).assign(T.uint(6));
      args.element(1).assign(T.atomicLoad(counter.element(0)));
      args.element(2).assign(T.uint(0));
      args.element(3).assign(T.uint(0));
      T.atomicStore(counter.element(0), T.uint(0));
    })().compute(1, [1]);
    computeNodes = [cull, finalize];

    geometry.setIndirect(argsAttr);
    const id = visibleRead.element(T.instanceIndex);
    fa = aRead.element(id);
    fb = bRead.element(id);
  } else {
    const aAttr = new THREE.InstancedBufferAttribute(data.a, 4);
    const bAttr = new THREE.InstancedBufferAttribute(data.b, 4);
    fa = T.instancedBufferAttribute(aAttr);
    fb = T.instancedBufferAttribute(bAttr);
  }

  const xz = fa.xy;
  const ground = T.texture(deps.height.texture, deps.height.uvOf(xz)).r;
  const sway = T.sin(u.time.mul(1.3).add(xz.x.mul(0.21).add(xz.y.mul(0.13))))
    .mul(0.06)
    .mul(u.wind);
  const head = T.vec3(xz.x.add(sway.mul(fb.w)), ground.add(fb.w), xz.y.add(sway.mul(fb.w).mul(0.4)));
  if (!opts.webgpu) {
    const k = keepRule(xz, head.y, fa.z, fa.w);
    vertexKeep = T.select(k.keep, T.float(1), T.float(0));
    vertexGrow = k.grow;
  } else {
    vertexGrow = keepRule(xz, head.y, fa.z, fa.w).grow;
  }
  const corner = T.attribute("position", "vec3").xy;
  // A dab stays brush-sized however close it comes: at most about 2% of the frame's
  // height, so a flower by the lens never turns into a sticker.
  const dist = T.length(head.sub(T.cameraPosition));
  const size = T.min(fa.w.mul(vertexGrow), dist.mul(0.011)).mul(vertexKeep).mul(2);
  // Face the camera, tipped a little toward the sky as flowers turn up to the light.
  const upTilt = T.normalize(u.camUp.add(T.vec3(0, 0.6, 0)));
  const world = head.add(u.camRight.mul(corner.x.mul(size))).add(upTilt.mul(corner.y.mul(size)));

  const shadowP = xz.sub(T.vec2(u.sunDir.x, u.sunDir.z).mul(fb.w.div(u.sunDir.y)));
  const inside = T.step(T.max(T.abs(shadowP.x), T.abs(shadowP.y)), 79);
  const vVis = T.varying(T.mix(T.float(1), T.texture(deps.shadowTex, deps.shadowUv(shadowP)).r, inside));
  const vColor = T.varying(fb.x);
  const vVariant = T.varying(fb.y);
  const cellUv = T.vec2(T.mod(vVariant, 2), T.floor(vVariant.div(2)));
  const tex = T.texture(deps.atlas, T.uv().add(cellUv).mul(0.5));
  const c3 = (rgb: number[]) => T.vec3(rgb[0], rgb[1], rgb[2]);
  const pal = recipe.flowers;
  const base = T.select(
    vColor.lessThan(0.5),
    c3(pal[0]),
    T.select(vColor.lessThan(1.5), c3(pal[1]), T.select(vColor.lessThan(3.5), c3(pal[3]), c3(pal[4]))),
  );
  const eye = c3(recipe.grassLit[0]).mul(0.9);
  // Distant drifts melt into the meadow as a tint instead of reading as separate dabs.
  const far = T.varying(T.smoothstep(15, 80, dist).mul(0.85));
  const albedo = T.mix(T.mix(eye, base.mul(0.85), T.smoothstep(0.4, 0.8, tex.r)), c3(recipe.grassLit[0]), far);
  const material = makeSurface(s, {
    name: "flowers",
    position: world,
    lit: albedo,
    shade: albedo.mul(0.9),
    n: T.normalize(T.vec3(0, 1, 0).add(u.camForward.negate().mul(0.4))),
    plainNormal: true,
    vis: vVis,
    opacity: tex.a,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  if (!opts.webgpu) (mesh as unknown as { count: number }).count = count;
  mesh.frustumCulled = false;
  mesh.name = "flowers";

  const update = (camera: THREE.PerspectiveCamera) => {
    uniforms.viewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    uniforms.camPos.value.copy(camera.position);
  };
  return { mesh, material, computeNodes, update, count };
}
