import * as THREE from "three/webgpu";
import type { Layout } from "./layout";
import type { Rng } from "../world/rng";
import { T, type N, type Shared, makeSurface } from "./paint";
import type { HeightField } from "./terrain";

// Wildflowers at the PRD's scale: hundreds of thousands of painted dabs in drifts across
// the meadow, culled on the GPU every frame. On WebGPU a compute pass tests each flower
// against the view frustum, thins distant ones by a stable per-flower rank (and grows the
// survivors, up to 1.8 times, so a drift keeps some painted weight), drops sub-pixel
// ones, and appends the rest to a list drawn with one indirect draw.
//
// WebGL2 has no compute or indirect draws, so there the same keep rule runs in the
// vertex stage and culled flowers collapse to nothing before rasterisation. To keep that
// vertex work small, the flowers are split into a grid of chunks, each sorted by rank.
// The rule's keep probability only falls with distance, so the chunk's nearest point
// bounds it, and every flower in a chunk that can pass sits in a prefix of the chunk.
// Each frame draws that prefix of each chunk in view, and the vertex stage applies the
// exact rule to it, so the image is the same as drawing every flower.

export const FLOWER_EXTENT = 150;
export const FLOWER_DEFAULT = 320_000;
const CHUNKS = 10; // per side, WebGL2 only

export type FlowerDeps = {
  atlas: THREE.Texture;
  /** Soft tileable noise (textures.lowNoise): which colour each patch of meadow favours. */
  noise: THREE.Texture;
  height: HeightField;
  shadowTex: THREE.Texture;
  shadowUv: (xz: N) => N;
  /** Sun visibility on the ground from the moving shadow map (sunshadow.ts). */
  sunGround?: (xz: N) => N;
};

type FlowerData = { a: Float32Array; b: Float32Array; count: number };
type Chunk = { mesh: THREE.Mesh; ranks: Float32Array; near: THREE.Box3 };

/** Splits the flowers into CHUNKS² meshes sharing one material, each in rank order. */
function chunkFlowers(data: FlowerData, height: HeightField, base: THREE.BufferGeometry, material: THREE.Material): Chunk[] {
  const E = FLOWER_EXTENT;
  const cell = (2 * E) / CHUNKS;
  const n = data.count;
  const chunkOf = (i: number) => {
    const cx = Math.min(CHUNKS - 1, Math.max(0, Math.floor((data.a[i * 4] + E) / cell)));
    const cz = Math.min(CHUNKS - 1, Math.max(0, Math.floor((data.a[i * 4 + 1] + E) / cell)));
    return cz * CHUNKS + cx;
  };
  // Ranks are in [0, 1), so chunk * 2 + rank orders by chunk, then by rank.
  const key = new Float64Array(n);
  for (let i = 0; i < n; i++) key[i] = chunkOf(i) * 2 + data.a[i * 4 + 2];
  const order = new Uint32Array(n).map((_, i) => i).sort((p, q) => key[p] - key[q]);
  const a = new Float32Array(n * 4);
  const b = new Float32Array(n * 4);
  for (let j = 0; j < n; j++) {
    a.set(data.a.subarray(order[j] * 4, order[j] * 4 + 4), j * 4);
    b.set(data.b.subarray(order[j] * 4, order[j] * 4 + 4), j * 4);
  }
  const chunks: Chunk[] = [];
  for (let start = 0; start < n; ) {
    const c = Math.floor(key[order[start]] / 2);
    let end = start;
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    while (end < n && Math.floor(key[order[end]] / 2) === c) {
      const x = a[end * 4];
      const z = a[end * 4 + 1];
      box.expandByPoint(p.set(x, height.sample(x, z) + b[end * 4 + 3], z));
      end++;
    }
    const ranks = new Float32Array(end - start);
    for (let j = start; j < end; j++) ranks[j - start] = a[j * 4 + 2];
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", base.getAttribute("position"));
    g.setAttribute("uv", base.getAttribute("uv"));
    g.setAttribute("flowerA", new THREE.InstancedBufferAttribute(a.subarray(start * 4, end * 4), 4));
    g.setAttribute("flowerB", new THREE.InstancedBufferAttribute(b.subarray(start * 4, end * 4), 4));
    // Room for the card, the sway and the height texture's half-float rounding.
    g.boundingBox = box.clone().expandByScalar(1);
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(g, material);
    mesh.name = `flowers:${c}`;
    chunks.push({ mesh, ranks, near: box.expandByScalar(0.25) });
    start = end;
  }
  return chunks;
}

/** How many of the sorted values are below x. */
function countBelow(sorted: Float32Array, x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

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
    // Colour, value and shape are chosen in the vertex stage from these three randoms
    // and the meadow's drift field. Heads ride at the top of the tall grass, so the drifts
    // read from eye height.
    a.set([x, z, rng.next(), rng.range(0.03, 0.055)], count * 4);
    b.set([rng.next(), rng.next(), rng.next(), rng.range(0.45, 0.95)], count * 4);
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
    fa = T.attribute("flowerA", "vec4");
    fb = T.attribute("flowerB", "vec4");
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
  const vVis = T.varying(
    T.mix(T.float(1), T.texture(deps.shadowTex, deps.shadowUv(shadowP)).r, inside).mul(deps.sunGround ? deps.sunGround(shadowP) : 1),
  );
  // Drifts: each patch of meadow, about ten metres across, favours one colour (cream
  // daisies, pale ochre, or one of the blues) and three flowers in five follow it; the
  // rest keep the meadow's overall mix. Either way the meadow is mostly cream-white, then
  // pale ochre-yellow, a little cobalt and pale ultramarine. The thresholds are the
  // noise's 55% and 75% quantiles, so patches keep those shares.
  const drift = T.texture(deps.noise, xz.div(96));
  const patch = T.select(
    drift.g.lessThan(0.532),
    T.float(0),
    T.select(drift.g.lessThan(0.663), T.float(3), T.select(drift.b.lessThan(0.5), T.float(1), T.float(4))),
  );
  const k = fb.x.sub(0.6).div(0.4);
  const mixed = T.select(k.lessThan(0.56), T.float(0), T.select(k.lessThan(0.7), T.float(1), T.select(k.lessThan(0.9), T.float(3), T.float(4))));
  const colorId = T.select(fb.x.lessThan(0.6), patch, mixed);
  const blue = colorId.equal(1).or(colorId.equal(4));
  const variantId = T.select(blue, T.select(fb.z.lessThan(0.5), T.float(1), T.float(3)), T.select(fb.z.lessThan(0.75), T.float(0), T.float(2)));
  const c3 = (rgb: number[]) => T.vec3(rgb[0], rgb[1], rgb[2]);
  const pal = recipe.flowers;
  const pick = T.select(
    colorId.lessThan(0.5),
    c3(pal[0]),
    T.select(colorId.lessThan(1.5), c3(pal[1]), T.select(colorId.lessThan(3.5), c3(pal[3]), c3(pal[4]))),
  );
  // Each head's value varies by up to a tenth either way, as no two dabs mix the same.
  const vBase = T.varying(pick.mul(T.float(0.9).add(fb.y.mul(0.2))));
  const vVariant = T.varying(variantId);
  const cellUv = T.vec2(T.mod(vVariant, 2), T.floor(vVariant.div(2)));
  const tex = T.texture(deps.atlas, T.uv().add(cellUv).mul(0.5));
  const base = vBase;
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
    castEdge: true,
    opacity: tex.a,
    side: THREE.DoubleSide,
    // Near dabs keep their shape through the brush; from the middle distance on they melt
    // into the meadow as before, or the band toward the horizon turns to speckle.
    detail: T.varying(T.float(1).sub(T.smoothstep(9, 40, dist))),
  });

  let mesh: THREE.Object3D;
  let chunks: Chunk[] = [];
  if (opts.webgpu) {
    mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
  } else {
    chunks = chunkFlowers(data, deps.height, geometry, material);
    mesh = new THREE.Group().add(...chunks.map((c) => c.mesh));
  }
  mesh.name = "flowers";

  const update = (camera: THREE.PerspectiveCamera) => {
    uniforms.viewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    uniforms.camPos.value.copy(camera.position);
    for (const c of chunks) {
      // The keep probability at the chunk's nearest point bounds every flower in it.
      const d = Math.max(c.near.distanceToPoint(camera.position), 0.001);
      const p = Math.min(1, Math.max(uniforms.pmin.value, (uniforms.near.value / d) ** 2));
      const k = countBelow(c.ranks, p);
      (c.mesh as unknown as { count: number }).count = k;
      c.mesh.visible = k > 0;
    }
  };
  return { mesh, material, computeNodes, update, count };
}
