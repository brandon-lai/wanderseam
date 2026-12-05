import * as THREE from "three/webgpu";
import { T, type N, type Shared } from "./paint";
import type { Rgb } from "./recipe";

// The painterly post chain (PRD p.13, step 5), run on the scene's own render target:
//
//   tensor    structure tensor from Sobel derivatives, in sqrt space
//   blurH/V   Gaussian smoothing of the tensor, sigma 2 px
//   kuwahara  anisotropic Kuwahara filter with polynomial sector weights (Kyprianidis,
//             Kang & Döllner 2009; Kyprianidis, Semmo, Kang & Döllner 2010). The kernel
//             is stretched along the local edge direction, and its radius is scaled by
//             brush strength.
//   brush     brush strokes stamped along the same directions, and paint relief lit from
//             the upper left, both scaled by brush strength
//   composite to the canvas: the recipe's grade, canvas weave (paper grain toward
//             gouache), a light vignette tinted toward the shadow colour, a lifted floor
//             so nothing reaches black, dither and the sRGB transfer
//
// Brush strength runs from 0 (gouache: small kernel, flat matte colour, paper grain) to 1
// (impasto: large kernel, visible strokes and relief, canvas weave).

const GRID = 4; // Kuwahara taps on a (2·GRID+1)² grid inside the unit disc
const ZERO_CROSS = 0.58;
const ZETA = 0.33;
const REF_HEIGHT = 900; // brush sizes are defined at this frame height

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
        w[k] *= g;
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

function target(samples = 0, depth = false) {
  return new THREE.RenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    samples,
    depthBuffer: depth,
    magFilter: THREE.LinearFilter,
    minFilter: THREE.LinearFilter,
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

export type PostDeps = { weave: THREE.Texture; strokes: THREE.Texture };

export function createPost(s: Shared, deps: PostDeps, opts: { brush: number }) {
  const { recipe } = s;
  const sceneRT = target(4, true);
  const tensorRT = target();
  const blurRT = target();
  const paintRT = target();
  const brushRT = target();

  const u = {
    texel: T.uniform(new THREE.Vector2(1, 1)),
    size: T.uniform(new THREE.Vector2(1, 1)),
    outSize: T.uniform(new THREE.Vector2(1, 1)),
    brush: T.uniform(opts.brush),
    radius: T.uniform(7),
    q: T.uniform(10),
    hardness: T.uniform(8),
    alpha: T.uniform(1),
    /** Brush stroke contrast at brush 1. */
    strokes: T.uniform(0.16),
    /** Paint relief at brush 1. */
    relief: T.uniform(1.2),
    /** Light direction for the relief, in uv space (v grows downward on screen). */
    lightUv: T.uniform(new THREE.Vector2(-0.7071, -0.7071)),
  };

  // 1. Structure tensor.
  const sceneTex = T.texture(sceneRT.texture);
  const tensorNode = T.Fn(() => {
    const uv = T.uv();
    const L = (dx: number, dy: number) =>
      T.sqrt(T.clamp(sceneTex.sample(uv.add(T.vec2(dx, dy).mul(u.texel))).rgb, 0, 1)).toVar();
    const a = L(-1, -1);
    const b = L(0, -1);
    const c = L(1, -1);
    const d = L(-1, 0);
    const f = L(1, 0);
    const g = L(-1, 1);
    const h = L(0, 1);
    const k = L(1, 1);
    const fx = c.add(f.mul(2)).add(k).sub(a).sub(d.mul(2)).sub(g).mul(0.25);
    const fy = g.add(h.mul(2)).add(k).sub(a).sub(b.mul(2)).sub(c).mul(0.25);
    return T.vec4(T.dot(fx, fx), T.dot(fx, fy), T.dot(fy, fy), 1);
  })();

  // 2. Gaussian blur of the tensor, sigma 2 px, separable.
  const gw = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((x) => Math.exp(-(x * x) / 8));
  const gs = gw.reduce((a, b) => a + b, 0);
  const blur = (src: THREE.Texture, dir: [number, number]) =>
    T.Fn(() => {
      const uv = T.uv();
      const tex = T.texture(src);
      let acc: N = T.vec4(0);
      for (let x = -4; x <= 4; x++)
        acc = acc.add(tex.sample(uv.add(T.vec2(dir[0] * x, dir[1] * x).mul(u.texel))).mul(gw[x + 4] / gs));
      return acc;
    })();

  // 3. Anisotropic Kuwahara, in sqrt space.
  const { taps, sums } = kuwaharaTaps();
  const smoothTensor = T.texture(tensorRT.texture);
  const kuwaharaNode = T.Fn(() => {
    const uv = T.uv();
    const { t, A } = orientation(smoothTensor.sample(uv));
    const a = u.radius.mul(T.clamp(u.alpha.add(A).div(u.alpha), 0.1, 2));
    const b = u.radius.mul(T.clamp(u.alpha.div(u.alpha.add(A)), 0.1, 2));
    const stepA = t.mul(a.div(GRID)).mul(u.texel).toVar();
    const stepB = T.vec2(t.y.negate(), t.x).mul(b.div(GRID)).mul(u.texel).toVar();
    const M = Array.from({ length: 8 }, () => T.vec3(0).toVar());
    const S = Array.from({ length: 8 }, () => T.vec3(0).toVar());
    for (const tap of taps) {
      const off = stepA.mul(tap.i).add(stepB.mul(tap.j));
      const c = T.sqrt(T.clamp(sceneTex.sample(uv.add(off)).rgb, 0, 1)).toVar();
      const c2 = c.mul(c).toVar();
      for (let k = 0; k < 8; k++) {
        const w = tap.w[k];
        if (w < 1e-6) continue;
        M[k].addAssign(c.mul(w));
        S[k].addAssign(c2.mul(w));
      }
    }
    let num: N = T.vec3(0);
    let den: N = T.float(0);
    for (let k = 0; k < 8; k++) {
      const m = M[k].div(sums[k]);
      const v = T.abs(S[k].div(sums[k]).sub(m.mul(m)));
      const s2 = v.x.add(v.y).add(v.z);
      const wk = T.float(1).div(T.float(1).add(T.pow(u.hardness.mul(1000).mul(s2), u.q.mul(0.5))));
      num = num.add(m.mul(wk));
      den = den.add(wk);
    }
    return T.vec4(num.div(den), A);
  })();

  // 4. Brush strokes and paint relief. Strokes are stamped per cell of a grid fixed to
  // the frame: each cell reads the stroke direction at its centre (the edge tangent where
  // the image has structure, a slow swirl where it is flat, as in a painted sky) and lays
  // a stroke texture turned to it; the four nearest cells blend, so directions change
  // smoothly with no swirl of their own.
  const paintTex = T.texture(paintRT.texture);
  const brushNode = T.Fn(() => {
    const uv = T.uv();
    const toRef = T.float(REF_HEIGHT).div(u.size.y);
    const refPx = uv.mul(u.size).mul(toRef);
    const cellSize = 22;
    const cellF = refPx.div(cellSize).sub(0.5);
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
      const centre = cell.add(0.5).mul(cellSize);
      const { t, A } = orientation(smoothTensor.sample(centre.div(toRef).div(u.size)));
      const h1 = T.fract(T.sin(T.dot(cell, T.vec2(12.9898, 78.233))).mul(43758.5453));
      const h2 = T.fract(T.sin(T.dot(cell, T.vec2(39.3468, 11.135))).mul(24634.6345));
      const swirl = T.mx_noise_float(T.vec3(cell.mul(0.11), 1.7)).mul(2.4).add(0.35);
      const fb = T.vec2(T.cos(swirl), T.sin(swirl));
      const fbAligned = T.select(T.dot(fb, t).lessThan(0), fb.negate(), fb);
      const dir = T.normalize(T.mix(fbAligned, t, T.smoothstep(0.04, 0.25, A)).add(T.vec2(h1.sub(0.5).mul(0.25), 0)));
      const rel = refPx.sub(centre);
      const along = T.dot(rel, dir);
      const across = T.dot(rel, T.vec2(dir.y.negate(), dir.x));
      const sUv = T.vec2(along, across).div(300).add(T.vec2(h1, h2));
      const val = T.texture(deps.strokes, sUv).r;
      const wx = cx === 0 ? T.float(1).sub(wts.x) : wts.x;
      const wy = cy === 0 ? T.float(1).sub(wts.y) : wts.y;
      streak = streak.add(val.mul(wx).mul(wy));
    }
    streak = streak.sub(0.5);
    const p = paintTex.sample(uv).rgb;
    const lum = (c: N) => T.dot(c, T.vec3(0.299, 0.587, 0.114));
    const hx = lum(paintTex.sample(uv.add(T.vec2(u.texel.x, 0))).rgb).sub(lum(paintTex.sample(uv.sub(T.vec2(u.texel.x, 0))).rgb));
    const hy = lum(paintTex.sample(uv.add(T.vec2(0, u.texel.y))).rgb).sub(lum(paintTex.sample(uv.sub(T.vec2(0, u.texel.y))).rgb));
    const b = u.brush;
    const streakAmt = T.mix(T.float(0.3), T.float(1), b).mul(u.strokes);
    let col: N = p.mul(T.float(1).add(streak.mul(streakAmt)));
    // Relief: a ridge rises where the paint brightens, so its light-facing side catches
    // the light; the stroke texture adds its own ridges.
    const ridge = T.dot(T.vec2(hx, hy), u.lightUv.negate()).add(streak.mul(0.04));
    const shade = T.clamp(ridge.mul(u.relief).mul(b), -0.14, 0.14);
    col = T.max(col.mul(T.float(1).add(shade)), T.vec3(0));
    return T.vec4(col.mul(col), 1);
  })();

  // 5. Composite to the canvas.
  const brushTex = T.texture(brushRT.texture);
  const g = recipe.grade;
  const shadowTint = srgb(recipe.shadow);
  const floor = srgb(g.lift).mul(0.7);
  const compositeNode = T.Fn(() => {
    const uv = T.uv();
    let col: N = brushTex.sample(uv).rgb;
    const l = T.dot(col, T.vec3(0.2126, 0.7152, 0.0722));
    col = T.max(T.mix(T.vec3(l), col, g.saturation), T.vec3(0));
    col = T.sRGBTransferOETF(T.clamp(col, 0, 1));
    col = col.sub(0.5).mul(g.contrast).add(0.5);
    // Canvas weave toward impasto, paper grain toward gouache, both fixed to the frame.
    const refPx = uv.mul(u.outSize).mul(REF_HEIGHT).div(u.outSize.y);
    const weave = T.texture(deps.weave, refPx.div(320)).r.sub(0.5);
    const paper = T.mx_noise_float(T.vec3(refPx.mul(0.45), 0)).mul(0.6).add(T.mx_noise_float(T.vec3(refPx.mul(1.3), 3)).mul(0.4));
    const grain = T.mix(paper.mul(0.03), weave.mul(0.09), u.brush);
    col = col.mul(T.float(1).add(grain));
    // Vignette, tinted toward the shadow colour.
    const c = uv.sub(0.5).mul(T.vec2(u.outSize.x.div(u.outSize.y), 1));
    const vig = T.smoothstep(0.42, 1.2, T.length(c)).mul(T.mix(T.float(0.12), T.float(0.16), u.brush));
    col = T.mix(col, col.mul(shadowTint), vig);
    // Nothing reaches black: the floor is the recipe's darkest hue.
    col = floor.add(T.vec3(1).sub(floor).mul(T.clamp(col, 0, 1)));
    const n = T.fract(T.sin(T.dot(T.floor(uv.mul(u.outSize)), T.vec2(12.9898, 78.233))).mul(43758.5453));
    return T.vec4(col.add(n.sub(0.5).div(255)), 1);
  })();

  const passes = {
    tensor: quad("post:tensor", tensorNode),
    blurH: quad("post:blurH", blur(tensorRT.texture, [1, 0])),
    blurV: quad("post:blurV", blur(blurRT.texture, [0, 1])),
    kuwahara: quad("post:kuwahara", kuwaharaNode),
    brush: quad("post:brush", brushNode),
    composite: quad("post:composite", compositeNode),
  };

  let rtHeight = 1;
  const updateRadius = () => {
    const b = u.brush.value as number;
    u.radius.value = (2.5 + (7 - 2.5) * b) * (rtHeight / REF_HEIGHT);
    u.q.value = 8 + 2 * b;
  };
  const setBrush = (b: number) => {
    u.brush.value = b;
    updateRadius();
  };

  const setSize = (w: number, h: number, outW: number, outH: number) => {
    for (const r of [sceneRT, tensorRT, blurRT, paintRT, brushRT]) r.setSize(w, h);
    u.texel.value.set(1 / w, 1 / h);
    u.size.value.set(w, h);
    u.outSize.value.set(outW, outH);
    rtHeight = h;
    updateRadius();
  };
  setBrush(opts.brush);

  type Pass = keyof typeof passes;
  const order: [Pass, THREE.RenderTarget | null][] = [
    ["tensor", tensorRT],
    ["blurH", blurRT],
    ["blurV", tensorRT],
    ["kuwahara", paintRT],
    ["brush", brushRT],
    ["composite", null],
  ];
  /** Runs the chain; `around` wraps each pass (used by the WebGL2 timing fallback). */
  const render = (renderer: THREE.WebGPURenderer, around?: (name: string, run: () => void) => void) => {
    for (const [name, rt] of order) {
      const run = () => {
        renderer.setRenderTarget(rt);
        passes[name].render(renderer);
      };
      if (around) around(`post:${name}`, run);
      else run();
    }
  };

  return { sceneRT, setSize, setBrush, render, uniforms: u };
}
