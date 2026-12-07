import * as THREE from "three/webgpu";
import { T, type N, type Shared, makeSurface, rot2 } from "./paint";
import type { GroundShadow } from "./shadow";
import type { WorldMaps } from "./terrain";
import { BLUE_N } from "./textures";
import { NEAR } from "../world/types";
import { HEIGHT_BLOCK, type HeightBlocks } from "./bake";

// Wildflowers at the PRD's scale, scattered by the generator's density map and culled on
// the GPU. The world holds millions: up to eleven heads a square metre in the drifts,
// across a square kilometre. Each frame only the candidates in camera-centred rings are
// considered. Ring k has cells of C0·2^k metres on a G×G grid; each cell can hold one
// flower, at a jittered point that is a pure function of its world cell, so nothing swims.
// A candidate survives when its random beats the flora map's density there (squared, so
// drifts gather), times a falloff that thins flowers as (R_NEAR/d)² beyond R_NEAR metres
// and grows the survivors up to 1.8 times, so a distant drift keeps its painted weight.
// The cell size doubling per ring does most of that thinning; the falloff makes it
// continuous across ring boundaries, where neighbouring rings cross-fade exactly.
//
// On WebGPU a compute pass runs the rule, tests the frustum and pixel size, and appends
// the survivors to a list drawn with one indirect draw. WebGL2 has no compute, so there
// the CPU culls chunks of 16×16 cells (by the frustum, their ring's distances and the
// largest flower's pixel size), the vertex stage runs the rule on the chunks kept, and
// culled flowers collapse before rasterisation.

const G = 128;
const RINGS = 5;
const C0 = 0.3;
const R_NEAR = 10;
export const FLOWER_CANDIDATES = G * G * RINGS;
const SIZE = [0.03, 0.055];
const GROW = 1.8;
const MIN_PX = 0.35;
// WebGL2's CPU cull: chunks of K×K cells, each bounded in height by the near grid's min/max
// blocks (bake.ts heightBlocks, made in the worker).
const K = 16;
const CHUNKS = (G / K) * (G / K) * RINGS;

export type FlowerDeps = {
  atlas: THREE.Texture;
  /** Soft tileable noise (textures.lowNoise): which colour each patch of meadow favours. */
  noise: THREE.Texture;
  maps: WorldMaps;
  groundShadow: GroundShadow;
  /** Sun visibility on the ground from the moving shadow map (sunshadow.ts). */
  sunGround?: (xz: N) => N;
  /** The tree's xz: no flowers among its roots. A vec2 uniform, set to each world's tree before it draws. */
  tree: N;
  /** Blue-noise thresholds (textures.blueNoise): which cells keep a flower. */
  blue: THREE.Texture;
  /** The planted hole (?hole=x,z,r): no flowers inside it. */
  hole?: [number, number, number] | null;
};

/** A uint seed from an integer cell and a salt, then PCG-hashed to [0, 1). */
function rand(cell: N, salt: number): N {
  const sx = T.uint(T.int(cell.x).add(40000));
  const sy = T.uint(T.int(cell.y).add(40000));
  return T.hash(sx.mul(T.uint(92821)).bitXor(sy.mul(T.uint(68917))).add(T.uint(salt)));
}

export function createFlowers(s: Shared, deps: FlowerDeps, opts: { webgpu: boolean }) {
  const { recipe, u } = s;
  const count = FLOWER_CANDIDATES;
  const per = G * G;

  const uniforms = {
    viewProj: T.uniform(new THREE.Matrix4()),
    camPos: T.uniform(new THREE.Vector3()),
    pixelScale: u.pixelScale,
  };

  /** Everything about candidate i, the same in the compute cull and the vertex stage. */
  const candidate = (index: N) => {
    const fid = T.float(index);
    const ring = T.floor(fid.div(per));
    const local = fid.sub(ring.mul(per));
    const gi = T.mod(local, G);
    const gj = T.floor(local.div(G));
    const cellSize = T.float(C0).mul(T.exp2(ring));
    const cam = uniforms.camPos.xz;
    const cell = T.floor(cam.div(cellSize)).add(T.vec2(gi, gj)).sub(G / 2);
    const key = cell.add(T.vec2(ring.mul(7).add(3), 0));
    const xz = cell.add(T.vec2(rand(key, 211), rand(key, 223))).mul(cellSize);
    // A blue-noise threshold, not a white-noise one: at any density the flowers kept are
    // spread evenly, the way a painter scatters them, with no clumps or bald gaps.
    const pick = T.textureLevel(deps.blue, key.add(0.5).div(BLUE_N), 0).r.mul(255 / 256).add(0.5 / 256);
    const size = T.mix(SIZE[0], SIZE[1], rand(key, 229));
    const b = T.vec4(rand(key, 233), rand(key, 239), rand(key, 241), T.mix(0.45, 0.95, rand(key, 251)));
    const y = deps.maps.nearHeight(xz).add(b.w);
    const d = T.length(T.vec3(xz.x, y, xz.y).sub(uniforms.camPos));
    // Ring k owns distances (G/4 − 1)·c_k to (G/2 − 2)·c_k, cross-fading with its
    // neighbours over the last fifth, where the two fades sum to one.
    const outer = cellSize.mul(G / 2 - 2);
    const inner = cellSize.mul(G / 4 - 1);
    const fadeOut = T.float(1).sub(T.smoothstep(outer.mul(0.78), outer, d));
    const fadeIn = T.select(ring.lessThan(0.5), T.float(1), T.smoothstep(inner.mul(0.78), inner, d));
    const f = T.textureLevel(deps.maps.flora, deps.maps.floraUv(xz), 0).r;
    const falloff = T.min(T.float(1), T.float(R_NEAR).mul(T.exp2(ring)).div(T.max(d, 0.001)).pow(2));
    const roots = T.step(2.2, T.length(xz.sub(deps.tree))).mul(
      deps.hole ? T.step(deps.hole[2], T.length(xz.sub(T.vec2(deps.hole[0], deps.hole[1])))) : 1,
    );
    const p = f.mul(f).mul(falloff).mul(fadeOut).mul(fadeIn).mul(roots);
    const grow = T.clamp(d.div(R_NEAR), 1, GROW);
    const px = size.mul(grow).mul(uniforms.pixelScale).div(T.max(d, 0.001));
    const keep = pick.lessThan(p).and(px.greaterThan(MIN_PX));
    return { xz, y, size, b, grow, keep };
  };

  const geometry = new THREE.BufferGeometry();
  if (opts.webgpu) {
    // Two triangles, corners in ±0.5 (non-indexed: the indirect draw's arguments are a
    // vertex count).
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3),
    );
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
  } else {
    // The same two triangles from four corners, so the vertex stage runs the rule four
    // times a flower instead of six.
    geometry.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
  }

  const chunkBase = T.uniformArray(new Array<number>(CHUNKS).fill(0), "uint");
  let id: N;
  let vertexKeep: N = T.float(1);
  let computeNodes: N[] = [];

  if (opts.webgpu) {
    const visAttr = new THREE.StorageBufferAttribute(new Uint32Array(count), 1);
    const counterAttr = new THREE.StorageBufferAttribute(new Uint32Array(1), 1);
    const argsAttr = new THREE.IndirectStorageBufferAttribute(new Uint32Array([6, 0, 0, 0]), 4);
    const visible = T.storage(visAttr, "uint", count);
    const visibleRead = T.storage(visAttr, "uint", count).toReadOnly();
    const counter = T.storage(counterAttr, "uint", 1).toAtomic();
    const args = T.storage(argsAttr, "uint", 4);

    const cull = T.Fn(() => {
      const i = T.instanceIndex;
      const c = candidate(i);
      const clip = uniforms.viewProj.mul(T.vec4(c.xz.x, c.y, c.xz.y, 1));
      const m = clip.w.mul(1.08).add(0.5);
      const inFrustum = clip.w
        .greaterThan(0.2)
        .and(T.abs(clip.x).lessThan(m))
        .and(T.abs(clip.y).lessThan(m));
      T.If(inFrustum.and(c.keep), () => {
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
    id = visibleRead.element(T.instanceIndex);
  } else {
    // Instance i is cell i % K² of the (i / K²)-th chunk kept; chunkBase holds each kept
    // chunk's first candidate index.
    const local = T.instanceIndex.mod(K * K);
    id = chunkBase
      .element(T.instanceIndex.div(K * K))
      .add(local.div(K).mul(G))
      .add(local.mod(K));
  }

  const cand = candidate(id);
  if (!opts.webgpu) vertexKeep = T.select(cand.keep, T.float(1), T.float(0));
  const vertexGrow = cand.grow;
  const fa = T.vec4(cand.xz, 0, cand.size);
  const fb = cand.b;
  const xz = fa.xy;
  const ground = cand.y.sub(fb.w);
  // On WebGL2 every candidate is drawn and the rejected ones collapse to a point.
  const sway = T.sin(u.time.mul(1.3).add(xz.x.mul(0.21).add(xz.y.mul(0.13))))
    .mul(0.06)
    .mul(u.wind);
  const head = T.vec3(xz.x.add(sway.mul(fb.w)), ground.add(fb.w), xz.y.add(sway.mul(fb.w).mul(0.4)));
  // Each head turned, mirrored and squashed its own way, so the four sprite variants don't
  // read as stamped repeats.
  const spin = T.fract(fb.y.mul(91.7).add(fb.z.mul(37.3))).sub(0.5).mul(1.1);
  const flip = T.select(T.fract(fb.x.mul(53.1)).lessThan(0.5), T.float(-1), T.float(1));
  const squash = T.mix(0.82, 1.08, T.fract(fb.w.mul(71.9)));
  const corner = rot2(T.attribute("position", "vec3").xy.mul(T.vec2(flip, squash)), spin);
  // A dab stays brush-sized however close it comes: at most about 4% of the frame's
  // height, so a flower by the lens never turns into a sticker. (At 2% the flowers at
  // the walker's feet read small, shrunk below their own size within 2.5 m.)
  const dist = T.length(head.sub(T.cameraPosition));
  const size = T.min(fa.w.mul(vertexGrow), dist.mul(0.019)).mul(vertexKeep).mul(2);
  // Face the camera, tipped a little toward the sky as flowers turn up to the light.
  const upTilt = T.normalize(u.camUp.add(T.vec3(0, 0.6, 0)));
  const world = head.add(u.camRight.mul(corner.x.mul(size))).add(upTilt.mul(corner.y.mul(size)));

  const shadowP = xz.sub(T.vec2(u.sunDir.x, u.sunDir.z).mul(fb.w.div(u.sunDir.y)));
  const vVis = T.varying(deps.groundShadow.vis(shadowP).mul(deps.sunGround ? deps.sunGround(shadowP) : 1));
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

  const frustum = new THREE.Frustum();
  const box = new THREE.Box3();
  const bases = chunkBase.array as number[];

  /**
   * One world's flowers: a mesh of the shared geometry and material, culled for a camera
   * by update() right before that world draws (the cull's buffers are shared). blocks are
   * the world's near-grid height blocks, for WebGL2's chunk cull.
   */
  const view = (blocks: HeightBlocks) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    if (!opts.webgpu) (mesh as unknown as { count: number }).count = 0;
    mesh.name = "flowers";
    const heightBounds = nearHeightBounds(blocks);
    let kept = 0;
    /** WebGL2: pick the chunks worth drawing, as the compute cull picks flowers. */
    const cullChunks = (camera: THREE.PerspectiveCamera) => {
      frustum.setFromProjectionMatrix(uniforms.viewProj.value, camera.coordinateSystem);
      const cam = camera.position;
      const pxReach = (SIZE[1] * GROW * uniforms.pixelScale.value) / MIN_PX;
      kept = 0;
      for (let ring = 0; ring < RINGS; ring++) {
        const cs = C0 * 2 ** ring;
        const outer = cs * (G / 2 - 2);
        const inner = ring === 0 ? 0 : cs * (G / 4 - 1) * 0.78;
        const cx = Math.floor(cam.x / cs) - G / 2;
        const cz = Math.floor(cam.z / cs) - G / 2;
        for (let bj = 0; bj < G / K; bj++)
          for (let bi = 0; bi < G / K; bi++) {
            const x0 = (cx + bi * K) * cs;
            const z0 = (cz + bj * K) * cs;
            const [y0, y1] = heightBounds(x0, z0, x0 + K * cs, z0 + K * cs);
            // The flower heads stand 0.45 to 0.95 m up, a dab at most 0.1 m across.
            box.min.set(x0 - 0.5, y0, z0 - 0.5);
            box.max.set(x0 + K * cs + 0.5, y1 + 1.5, z0 + K * cs + 0.5);
            const near = box.distanceToPoint(cam);
            if (near >= outer || near >= pxReach) continue;
            const far = Math.hypot(Math.max(cam.x - box.min.x, box.max.x - cam.x), Math.max(cam.y - box.min.y, box.max.y - cam.y), Math.max(cam.z - box.min.z, box.max.z - cam.z));
            if (far < inner) continue;
            if (!frustum.intersectsBox(box)) continue;
            bases[kept++] = ring * per + bj * K * G + bi * K;
          }
      }
      (mesh as unknown as { count: number }).count = kept * K * K;
    };

    const update = (camera: THREE.PerspectiveCamera) => {
      uniforms.viewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      uniforms.camPos.value.copy(camera.position);
      if (!opts.webgpu) cullChunks(camera);
    };
    return { mesh, update, chunks: () => kept };
  };
  return { material, geometry, computeNodes, count, view };
}

/** Min and max ground height over any xz rectangle, from blocks of the near grid's samples. */
function nearHeightBounds({ n: nb, lo, hi }: HeightBlocks) {
  // Sample i sits at i·step − half; a block's samples bound the ground up to the next
  // block's first sample, so the range reaches one block further on each side.
  const block = (v: number) => Math.min(nb - 1, Math.max(0, Math.floor((v + NEAR.half) / NEAR.step / HEIGHT_BLOCK)));
  return (x0: number, z0: number, x1: number, z1: number): [number, number] => {
    let a = Infinity;
    let b = -Infinity;
    for (let j = block(z0) - 1; j <= block(z1) + 1; j++)
      for (let i = block(x0) - 1; i <= block(x1) + 1; i++) {
        if (i < 0 || j < 0 || i >= nb || j >= nb) continue;
        a = Math.min(a, lo[j * nb + i]);
        b = Math.max(b, hi[j * nb + i]);
      }
    return a <= b ? [a, b] : [0, 0];
  };
}
