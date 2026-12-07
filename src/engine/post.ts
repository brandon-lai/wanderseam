import * as THREE from "three/webgpu";
import { T, type N, type Shared } from "./paint";
import type { Rgb } from "./recipe";

// The painterly post chain (PRD p.13, step 5), run on the scene's own render target:
//
//   prep      2×2 downsample into sqrt space (a cheap perceptual space); the filter
//             works at half the scene resolution, where its smallest kernel still spans
//             more than a texel, and its cost falls fourfold
//   tensor    structure tensor from Sobel derivatives
//   blurH/V   Gaussian smoothing of the tensor, sigma 2 texels
//   kuwahara  anisotropic Kuwahara filter with polynomial sector weights (Kyprianidis,
//             Kang & Döllner 2009; Kyprianidis, Semmo, Kang & Döllner 2010). The kernel
//             is stretched along the local edge direction, and its radius is scaled by
//             brush strength.
//   cells     one stroke direction per brush cell: the edge tangent where the image has
//             structure, a slow swirl where it is flat (as in a painted sky)
//   brush     to the canvas, at scene resolution: strokes stamped along those directions
//             and paint relief lit from the upper left, both scaled by brush strength; then
//             the recipe's grade, a light vignette tinted toward the shadow colour, the sRGB
//             transfer, a lifted floor so nothing reaches black, canvas weave (paper grain
//             toward gouache) and dither
//
// The canvas's drawing buffer is the scene resolution too (see SCENE_PIXEL_CAP in main.ts),
// and on a high-DPR screen the browser scales the finished painting up. A separate pass
// at full device resolution cost 0.34 ms at 2880×1800 on an M3 Pro and added nothing but
// finer grain.
//
// Brush strength runs from 0 (gouache: small kernel, flat matte colour, paper grain) to 1
// (impasto: large kernel, visible strokes and relief, canvas weave).

// Kuwahara taps on a (2·GRID+1)² grid inside the unit disc. GRID 3 (29 taps, spaced about
// 1.1 filter texels at brush 1, with bilinear filtering between) costs 0.20 ms at 720×450 on
// an M3 Pro; GRID 4 (49 taps) cost 0.60 ms.
const GRID = 3;
const ZERO_CROSS = 0.58;
const ZETA = 0.33;
const REF_HEIGHT = 900; // brush sizes are defined at this frame height
const FILTER_SCALE = 0.5; // the filter's resolution relative to the scene's
const CELL = 22; // brush cell size in reference pixels

type Tap = { i: number; j: number; w: number[] };

/** Polynomial sector weights × Gaussian for each tap. They never change, so they're constants. */
function kuwaharaTaps(): { taps: Tap[]; sums: number[] } {
  const taps: Tap[] = [];
  const sums = new Array(8).fill(0);
  const sinZ = Math.sin(ZERO_CROSS);
  const eta = (ZETA + Math.cos(ZERO_CROSS)) / (sinZ * sinZ);
  const sq = (x: number) => x * x;
  for (let j = -GRID; j <= GRID; j++)
    for (let i = -GRID; i <= GRID; i++) {
      if (i * i + j * j > GRID * GRID) continue;
      const vx = (0.5 * i) / GRID;
      const vy = (0.5 * j) / GRID;
      const w = new Array(8).fill(0);
      let vxx = ZETA - eta * vx * vx;
      let vyy = ZETA - eta * vy * vy;
      w[0] = sq(Math.max(0, vy + vxx));
      w[2] = sq(Math.max(0, -vx + vyy));
      w[4] = sq(Math.max(0, -vy + vxx));
      w[6] = sq(Math.max(0, vx + vyy));
      const rx = (Math.SQRT2 / 2) * (vx - vy);
      const ry = (Math.SQRT2 / 2) * (vx + vy);
      vxx = ZETA - eta * rx * rx;
      vyy = ZETA - eta * ry * ry;
      w[1] = sq(Math.max(0, ry + vxx));
      w[3] = sq(Math.max(0, -rx + vyy));
      w[5] = sq(Math.max(0, -ry + vxx));
      w[7] = sq(Math.max(0, rx + vyy));
      const sum = w.reduce((a, b) => a + b, 0);
      const g = Math.exp(-3.125 * (vx * vx + vy * vy)) / sum;
      for (let k = 0; k < 8; k++) {
        w[k] = w[k] / sum < 1e-3 ? 0 : w[k] * g;
        sums[k] += w[k];
      }
      taps.push({ i, j, w });
    }
  return { taps, sums };
}

const oetf = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const srgb = (c: Rgb) => T.vec3(oetf(c[0]), oetf(c[1]), oetf(c[2]));

function quad(name: string, node: N): THREE.QuadMesh {
  const m = new THREE.MeshBasicNodeMaterial();
  m.fragmentNode = node;
  m.depthTest = false;
  m.depthWrite = false;
  m.name = name;
  const q = new THREE.QuadMesh(m);
  q.name = name;
  return q;
}

function target(opts: { samples?: number; depth?: boolean; nearest?: boolean; count?: number } = {}) {
  const filter = opts.nearest ? THREE.NearestFilter : THREE.LinearFilter;
  return new THREE.RenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    samples: opts.samples ?? 0,
    count: opts.count ?? 1,
    depthBuffer: !!opts.depth,
    magFilter: filter,
    minFilter: filter,
    generateMipmaps: false,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
}

/** Edge-tangent direction and anisotropy from a smoothed structure tensor (E, F, G). */
function orientation(ten: N) {
  const E = ten.x;
  const F = ten.y;
  const G = ten.z;
  const root = T.sqrt(E.sub(G).mul(E.sub(G)).add(F.mul(F).mul(4)));
  const l1 = E.add(G).add(root).mul(0.5);
  const l2 = E.add(G).sub(root).mul(0.5);
  const tv = T.vec2(l1.sub(E), F.negate());
  const tl = T.length(tv);
  const t = T.select(tl.greaterThan(1e-7), tv.div(tl), T.vec2(0, 1));
  const A = T.select(l1.add(l2).greaterThan(1e-7), l1.sub(l2).div(l1.add(l2)), T.float(0));
  return { t, A };
}

export type PostDeps = { weave: THREE.Texture; strokes: THREE.Texture; noise: THREE.Texture };

export type PostOpts = {
  brush: number;
  /** Another chain's MRT, for a chain drawing the same kind of scene (the portal's): the
   *  render contexts three keys on it are then shared, and so are the render objects a world
   *  makes while seen through a rift, which it draws with once crossed into. */
  mrt?: ReturnType<typeof T.mrt>;
};

export function createPost(s: Shared, deps: PostDeps, opts: PostOpts) {
  const { recipe } = s;
  // The scene draws three attachments: its colour; a detail mask that the small things the
  // brush must not smear (flowers, grass tips, the figure) write through their material's
  // mrtNode; and the portal mask, 1 where an open rift's hole shows the next world (marks.ts,
  // createHole). Everything else writes 0 through the pass-wide MRT below.
  const sceneRT = target({ samples: 4, depth: true, count: 3 });
  sceneRT.textures[0].name = "output";
  const detailTexture = sceneRT.textures[1];
  detailTexture.name = "detail";
  detailTexture.type = THREE.UnsignedByteType;
  detailTexture.format = THREE.RedFormat;
  const portalMask = sceneRT.textures[2];
  portalMask.name = "portal";
  portalMask.type = THREE.UnsignedByteType;
  portalMask.format = THREE.RedFormat;
  const mrt = opts.mrt ?? T.mrt({ output: T.output, detail: T.float(0), portal: T.float(0) });
  const halfRT = target();
  const tensorRT = target();
  const blurRT = target();
  const paintRT = target();
  const cellRT = target({ nearest: true });

  const u = {
    size: T.uniform(new THREE.Vector2(1, 1)),
    halfTexel: T.uniform(new THREE.Vector2(1, 1)),
    cells: T.uniform(new THREE.Vector2(1, 1)),
    brush: T.uniform(opts.brush),
    /** Kuwahara radius in filter texels. */
    radius: T.uniform(3.5),
    q: T.uniform(10),
    hardness: T.uniform(8),
    alpha: T.uniform(1),
    /** Brush stroke contrast at brush 1. */
    strokes: T.uniform(0.16),
    /** Paint relief at brush 1. */
    relief: T.uniform(1.2),
    /** Light direction for the relief, in uv space (v grows downward on screen). */
    lightUv: T.uniform(new THREE.Vector2(-0.7071, -0.7071)),
    /** The test tint (hook only): multiplies this chain's colour before its grade, so a
     *  tinted next world shows that each world keeps its own grade. */
    tint: T.uniform(new THREE.Vector3(1, 1, 1)),
    /** Planted (&cross=mirror): the far world's painting shown mirrored left to right. */
    portalFlip: T.uniform(0),
    /** 1 while another chain's finished frame shows through this one's portal mask. */
    portalOn: T.uniform(0),
    /** 1 while the whole view lies through the rift (the camera just in front of the
     *  opening): the mask counts as set everywhere. */
    portalAll: T.uniform(0),
  };
  // The finished frame of the world through the rift (another chain's output), drawn where
  // the portal mask is set. Its texture is set by setPortal().
  const portalTex = T.texture(new THREE.Texture());

  // 0. Downsample into sqrt space. The sample sits on the corner shared by four scene
  // texels, so bilinear filtering returns their mean.
  const sceneTex = T.texture(sceneRT.texture);
  const detailTex = T.texture(detailTexture);
  const prepNode = T.Fn(() => {
    const uv = T.uv();
    return T.vec4(T.sqrt(T.clamp(sceneTex.sample(uv).rgb, 0, 1)), detailTex.sample(uv).r);
  })();

  // 1. Structure tensor.
  const halfTex = T.texture(halfRT.texture);
  const tensorNode = T.Fn(() => {
    const uv = T.uv();
    const L4 = (dx: number, dy: number) => halfTex.sample(uv.add(T.vec2(dx, dy).mul(u.halfTexel))).toVar();
    const A4 = L4(-1, -1);
    const B4 = L4(0, -1);
    const C4 = L4(1, -1);
    const D4 = L4(-1, 0);
    const F4 = L4(1, 0);
    const G4 = L4(-1, 1);
    const H4 = L4(0, 1);
    const K4 = L4(1, 1);
    const [a, b, c, d, f, g, h, k] = [A4, B4, C4, D4, F4, G4, H4, K4].map((v) => v.rgb);
    const fx = c.add(f.mul(2)).add(k).sub(a).sub(d.mul(2)).sub(g).mul(0.25);
    const fy = g.add(h.mul(2)).add(k).sub(a).sub(b.mul(2)).sub(c).mul(0.25);
    // The free fourth channel carries the detail mask's 3x3 maximum; the tensor blur then
    // spreads it, so the brush narrows in the neighbourhood of a flower too, and the
    // flower's colour isn't dragged out into the grass around it.
    const near = T.max(
      T.max(T.max(A4.a, C4.a), T.max(G4.a, K4.a)),
      T.max(T.max(B4.a, H4.a), T.max(D4.a, T.max(F4.a, halfTex.sample(uv).a))),
    );
    return T.vec4(T.dot(fx, fx), T.dot(fx, fy), T.dot(fy, fy), near);
  })();

  // 2. Gaussian blur of the tensor, sigma 2 texels, separable.
  const gw = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((x) => Math.exp(-(x * x) / 8));
  const gs = gw.reduce((a, b) => a + b, 0);
  const blur = (src: THREE.Texture, dir: [number, number]) =>
    T.Fn(() => {
      const uv = T.uv();
      const tex = T.texture(src);
      let acc: N = T.vec4(0);
      for (let x = -4; x <= 4; x++)
        acc = acc.add(tex.sample(uv.add(T.vec2(dir[0] * x, dir[1] * x).mul(u.halfTexel))).mul(gw[x + 4] / gs));
      return acc;
    })();

  // 3. Anisotropic Kuwahara. Each sector keeps the weighted sum of colours and of their
  // squared length; their difference is the sector's summed channel variance.
  const { taps, sums } = kuwaharaTaps();
  const smoothTensor = T.texture(tensorRT.texture);
  const kuwaharaNode = T.Fn(() => {
    const uv = T.uv();
    const ten = smoothTensor.sample(uv);
    const { t, A } = orientation(ten);
    const detail = T.max(halfTex.sample(uv).a, T.clamp(ten.w.mul(1.6), 0, 1));
    const radius = u.radius.mul(T.float(1).sub(detail.mul(0.55)));
    const a = radius.mul(T.clamp(u.alpha.add(A).div(u.alpha), 0.1, 2));
    const b = radius.mul(T.clamp(u.alpha.div(u.alpha.add(A)), 0.1, 2));
    const stepA = t.mul(a.div(GRID)).mul(u.halfTexel).toVar();
    const stepB = T.vec2(t.y.negate(), t.x).mul(b.div(GRID)).mul(u.halfTexel).toVar();
    const M = Array.from({ length: 8 }, () => T.vec3(0).toVar());
    const S = Array.from({ length: 8 }, () => T.float(0).toVar());
    for (const tap of taps) {
      const off = stepA.mul(tap.i).add(stepB.mul(tap.j));
      const c = halfTex.sample(uv.add(off)).rgb.toVar();
      const d = T.dot(c, c).toVar();
      for (let k = 0; k < 8; k++) {
        const w = tap.w[k];
        if (w === 0) continue;
        M[k].addAssign(c.mul(w));
        S[k].addAssign(d.mul(w));
      }
    }
    let num: N = T.vec3(0);
    let den: N = T.float(0);
    for (let k = 0; k < 8; k++) {
      const m = M[k].div(sums[k]);
      const v = T.max(S[k].div(sums[k]).sub(T.dot(m, m)), 0);
      const wk = T.float(1).div(T.float(1).add(T.pow(u.hardness.mul(1000).mul(v), u.q.mul(0.5))));
      num = num.add(m.mul(wk));
      den = den.add(wk);
    }
    return T.vec4(num.div(den), A);
  })();

  // 4. One stroke direction per brush cell. Texel (x, y) holds cell (x − 1, y − 1), so the
  // cells one step outside the frame exist too.
  const cellNode = T.Fn(() => {
    const cell = T.floor(T.uv().mul(u.cells)).sub(1);
    const centre = cell.add(0.5).mul(CELL);
    const refSize = T.vec2(u.size.x.mul(REF_HEIGHT).div(u.size.y), REF_HEIGHT);
    const { t, A } = orientation(smoothTensor.sample(T.clamp(centre.div(refSize), 0, 1)));
    const h1 = T.fract(T.sin(T.dot(cell, T.vec2(12.9898, 78.233))).mul(43758.5453));
    const h2 = T.fract(T.sin(T.dot(cell, T.vec2(39.3468, 11.135))).mul(24634.6345));
    const swirl = T.mx_noise_float(T.vec3(cell.mul(0.11), 1.7)).mul(2.4).add(0.35);
    const fb = T.vec2(T.cos(swirl), T.sin(swirl));
    const fbAligned = T.select(T.dot(fb, t).lessThan(0), fb.negate(), fb);
    const dir = T.normalize(T.mix(fbAligned, t, T.smoothstep(0.04, 0.25, A)).add(T.vec2(h1.sub(0.5).mul(0.25), 0)));
    return T.vec4(dir, h1, h2);
  })();

  // 5. Strokes, relief and grade, at scene resolution.
  const paintTex = T.texture(paintRT.texture);
  const cellTex = T.texture(cellRT.texture);
  const g = recipe.grade;
  const shadowTint = srgb(recipe.shadow);
  const floor = srgb(recipe.shadow).mul(g.floor);
  const brushNode = T.Fn(() => {
    const uv = T.uv();
    const toRef = T.float(REF_HEIGHT).div(u.size.y);
    const refPx = uv.mul(u.size).mul(toRef);
    const cellF = refPx.div(CELL).sub(0.5);
    const base = T.floor(cellF);
    const fr = cellF.sub(base);
    const wts = fr.mul(fr).mul(T.float(3).sub(fr.mul(2)));
    let streak: N = T.float(0);
    for (const [cx, cy] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      const cell = base.add(T.vec2(cx, cy));
      const data = cellTex.sample(cell.add(1.5).div(u.cells));
      const dir = data.xy;
      const rel = refPx.sub(cell.add(0.5).mul(CELL));
      const along = T.dot(rel, dir);
      const across = T.dot(rel, T.vec2(dir.y.negate(), dir.x));
      const val = T.texture(deps.strokes, T.vec2(along, across).div(300).add(data.zw)).r;
      const wx = cx === 0 ? T.float(1).sub(wts.x) : wts.x;
      const wy = cy === 0 ? T.float(1).sub(wts.y) : wts.y;
      streak = streak.add(val.mul(wx).mul(wy));
    }
    streak = streak.sub(0.5);
    // Detail comes back through at full resolution, so a flower is a crisp dab of paint
    // laid over the smeared meadow, not a blob.
    const b = u.brush;
    const sharp = T.sqrt(T.clamp(sceneTex.sample(uv).rgb, 0, 1));
    const pc = paintTex.sample(uv).rgb;
    const pxp = paintTex.sample(uv.add(T.vec2(u.halfTexel.x, 0))).rgb;
    const pxm = paintTex.sample(uv.sub(T.vec2(u.halfTexel.x, 0))).rgb;
    const pyp = paintTex.sample(uv.add(T.vec2(0, u.halfTexel.y))).rgb;
    const pym = paintTex.sample(uv.sub(T.vec2(0, u.halfTexel.y))).rgb;
    // A light brush has a small kernel whose hard sector choices step by one filter texel
    // (two pixels at DPR 1), so toward brush 0 the paint is softened by the same four
    // taps the relief reads anyway.
    const soft = pc.mul(2).add(pxp).add(pxm).add(pyp).add(pym).div(6);
    const paint = T.mix(pc, soft, T.float(1).sub(b).mul(0.7));
    const p = T.mix(paint, sharp, detailTex.sample(uv).r.mul(T.mix(0.35, 0.6, b)));
    const lum = (c: N) => T.dot(c, T.vec3(0.299, 0.587, 0.114));
    const hx = lum(pxp).sub(lum(pxm));
    const hy = lum(pyp).sub(lum(pym));
    const streakAmt = T.mix(T.float(0.3), T.float(1), b).mul(u.strokes);
    let col: N = p.mul(T.float(1).add(streak.mul(streakAmt)));
    // Relief: a ridge rises where the paint brightens, so its light-facing side catches
    // the light; the stroke texture adds its own ridges.
    const ridge = T.dot(T.vec2(hx, hy), u.lightUv.negate()).add(streak.mul(0.04));
    const shade = T.clamp(ridge.mul(u.relief).mul(b), -0.14, 0.14);
    col = T.max(col.mul(T.float(1).add(shade)), T.vec3(0));
    col = col.mul(col).mul(u.tint); // back to linear
    // Grade.
    const l = T.dot(col, T.vec3(0.2126, 0.7152, 0.0722));
    col = T.max(T.mix(T.vec3(l), col, g.saturation), T.vec3(0));
    col = T.sRGBTransferOETF(T.clamp(col, 0, 1));
    col = col.sub(0.5).mul(g.contrast).add(0.5);
    // Vignette, tinted toward the shadow colour.
    const c = uv.sub(0.5).mul(T.vec2(u.size.x.div(u.size.y), 1));
    const vig = T.smoothstep(0.42, 1.2, T.length(c)).mul(T.mix(T.float(0.12), T.float(0.16), u.brush));
    col = T.mix(col, col.mul(shadowTint), vig);
    // Nothing reaches black: the floor is the recipe's darkest hue.
    col = floor.add(T.vec3(1).sub(floor).mul(T.clamp(col, 0, 1)));
    // Canvas weave, or paper grain toward gouache, fixed to the frame; then dither. A
    // single tiled weave read as a uniform screen grid, so the threads wobble, two weaves
    // at different pitch and angle trade places across the canvas, the tooth comes and
    // goes in broad patches, and thick paint (a ridge, a strong stroke) fills it.
    const n1 = T.texture(deps.noise, refPx.div(1500));
    const n2 = T.texture(deps.noise, refPx.div(760).add(0.37));
    const lf = n1.r.sub(0.5).mul(2);
    const lf2 = n1.g.sub(0.5).mul(2);
    const warp = n2.ba.sub(0.5).mul(0.04);
    const wA = T.texture(deps.weave, refPx.div(320).add(warp));
    const rot = T.vec2(refPx.x.mul(0.993).sub(refPx.y.mul(0.122)), refPx.x.mul(0.122).add(refPx.y.mul(0.993)));
    const wB = T.texture(deps.weave, rot.div(291).add(warp.yx).add(0.37));
    const grainTex = T.mix(wA, wB, T.smoothstep(-0.25, 0.25, lf));
    const tooth = T.mix(0.35, 1.3, T.smoothstep(-0.4, 0.4, lf2))
      .mul(T.float(1).sub(T.smoothstep(0.012, 0.06, T.abs(shade)).mul(0.7)))
      .mul(T.float(1).sub(T.smoothstep(0.12, 0.32, T.abs(streak.mul(streakAmt))).mul(0.5)));
    // The tooth shows where paint is thin, as on a real canvas: most in the flat, light
    // washes (sky, distance) and least in the busy, dark strokes of the near meadow, so the
    // grain is not one even layer over the frame.
    const busy = T.smoothstep(0.015, 0.09, T.abs(hx).add(T.abs(hy)));
    const thin = T.mix(0.55, 1.2, T.smoothstep(0.15, 0.75, lum(paint))).mul(T.float(1).sub(busy.mul(0.45)));
    const grain = T.mix(grainTex.g.sub(0.5).mul(0.05), grainTex.r.sub(0.5).mul(0.085).mul(tooth), b).mul(thin);
    const n = T.fract(T.sin(T.dot(T.floor(uv.mul(u.size)), T.vec2(12.9898, 78.233))).mul(43758.5453));
    const here = col.mul(T.float(1).add(grain)).add(n.sub(0.5).div(255));
    // Through an open rift, the next world's own finished painting: never blended with
    // this one's grade, only covered at the hole's antialiased rim (the lip paints over it).
    const mask = T.max(T.texture(portalMask).sample(uv).r, u.portalAll).mul(u.portalOn);
    const puv = T.select(u.portalFlip.greaterThan(0), T.vec2(T.float(1).sub(uv.x), uv.y), uv);
    return T.vec4(T.select(mask.greaterThan(0), T.mix(here, portalTex.sample(puv).rgb, mask), here), 1);
  })();

  const passes = {
    prep: quad("post:prep", prepNode),
    tensor: quad("post:tensor", tensorNode),
    blurH: quad("post:blurH", blur(tensorRT.texture, [1, 0])),
    blurV: quad("post:blurV", blur(blurRT.texture, [0, 1])),
    kuwahara: quad("post:kuwahara", kuwaharaNode),
    cells: quad("post:cells", cellNode),
    brush: quad("post:brush", brushNode),
  };

  let filterHeight = 1;
  const updateRadius = () => {
    const b = u.brush.value as number;
    // Never below 1.6 filter texels: under that the sectors are a texel or two wide and the
    // filter only aliases edges (brush 0 at DPR 1 was 1.25).
    u.radius.value = Math.max(1.6, (2.5 + (7 - 2.5) * b) * (filterHeight / REF_HEIGHT));
    u.q.value = 8 + 2 * b;
  };
  const setBrush = (b: number) => {
    u.brush.value = b;
    updateRadius();
  };

  const setSize = (w: number, h: number) => {
    sceneRT.setSize(w, h);
    const hw = Math.max(1, Math.ceil(w * FILTER_SCALE));
    const hh = Math.max(1, Math.ceil(h * FILTER_SCALE));
    for (const r of [halfRT, tensorRT, blurRT, paintRT]) r.setSize(hw, hh);
    const cols = Math.ceil((REF_HEIGHT * w) / h / CELL) + 3;
    const rows = Math.ceil(REF_HEIGHT / CELL) + 3;
    cellRT.setSize(cols, rows);
    u.cells.value.set(cols, rows);
    u.size.value.set(w, h);
    u.halfTexel.value.set(1 / hw, 1 / hh);
    filterHeight = hh;
    updateRadius();
  };
  setBrush(opts.brush);

  type Pass = keyof typeof passes;
  const order: [Pass, THREE.RenderTarget | null][] = [
    ["prep", halfRT],
    ["tensor", tensorRT],
    ["blurH", blurRT],
    ["blurV", tensorRT],
    ["kuwahara", paintRT],
    ["cells", cellRT],
    ["brush", null],
  ];
  // Where the finished frame goes: the canvas, or a render target when a frame is grabbed.
  let output: THREE.RenderTarget | null = null;
  /** The chain as labelled steps, so a timer can wrap or serialise them. */
  const steps = (renderer: THREE.WebGPURenderer): [string, () => void][] =>
    order.map(([name, rt]) => [
      `post:${name}`,
      () => {
        renderer.setRenderTarget(name === "brush" ? output : rt);
        passes[name].render(renderer);
      },
    ]);
  const setOutput = (rt: THREE.RenderTarget | null) => {
    output = rt;
  };
  /** Shows another chain's finished frame through the portal mask, or nothing (null). */
  const setPortal = (tex: THREE.Texture | null) => {
    if (tex) portalTex.value = tex;
    u.portalOn.value = tex ? 1 : 0;
  };

  return { sceneRT, mrt, setSize, setBrush, setOutput, setPortal, steps, uniforms: u };
}
