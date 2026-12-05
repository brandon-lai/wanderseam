import * as THREE from "three/webgpu";
import { createRng, type Rng } from "../world/rng";
import { exp as dexp } from "../world/dmath";

// Procedural brush textures, drawn with canvas 2D from the seeded generator. Nothing here
// is sampled or traced from any image: every stroke, dab and thread is generated.
// Channels carry data, not final colour; shaders map them through the recipe palette.

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: false })!;
  return [c, ctx];
}

function toTexture(c: HTMLCanvasElement, opts: { repeat?: boolean; mips?: boolean } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = opts.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.generateMipmaps = opts.mips !== false;
  t.minFilter = opts.mips === false ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** A tapered, curved stroke from root to tip, filled with a root-to-tip gradient in G. */
function blade(
  ctx: CanvasRenderingContext2D,
  root: [number, number],
  tip: [number, number],
  bend: number,
  width: number,
  tone: number,
) {
  const [x0, y0] = root;
  const [x1, y1] = tip;
  const mx = (x0 + x1) / 2 + bend;
  const my = (y0 + y1) / 2;
  const steps = 14;
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const c = t * t;
    const px = a * x0 + b * mx + c * x1;
    const py = a * y0 + b * my + c * y1;
    const dx = 2 * (1 - t) * (mx - x0) + 2 * t * (x1 - mx);
    const dy = 2 * (1 - t) * (my - y0) + 2 * t * (y1 - my);
    const l = Math.hypot(dx, dy) || 1;
    const nx = -dy / l;
    const ny = dx / l;
    // Brush taper: full at the root, a rounded swell low down, a fine point at the tip.
    const w = (width / 2) * Math.pow(1 - t, 0.85) * (0.75 + 0.5 * Math.sin(Math.PI * Math.min(1, t * 1.6)));
    left.push([px + nx * w, py + ny * w]);
    right.push([px - nx * w, py - ny * w]);
  }
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  const r = Math.round(tone * 255);
  g.addColorStop(0, `rgb(${r},0,0)`);
  g.addColorStop(1, `rgb(${r},255,0)`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(left[0][0], left[0][1]);
  for (const p of left) ctx.lineTo(p[0], p[1]);
  for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
  ctx.closePath();
  ctx.fill();
}

/**
 * Grass tufts: a 2×2 atlas of tall-grass clumps. R = blade tone, G = position along the
 * blade (root 0, tip 1), A = coverage.
 */
export function grassAtlas(seed: number): THREE.Texture {
  const rng = createRng(seed);
  const S = 512;
  const [c, ctx] = canvas(S * 2, S * 2);
  for (let cell = 0; cell < 4; cell++) {
    const ox = (cell % 2) * S;
    const oy = Math.floor(cell / 2) * S;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, S, S);
    ctx.clip();
    const blades = 11 + rng.int(0, 7);
    for (let i = 0; i < blades; i++) {
      const spread = (rng.next() - 0.5) * 0.5;
      const rootX = ox + S * (0.5 + spread * 0.55);
      const rootY = oy + S * 1.02;
      const h = S * rng.range(0.55, 0.97);
      const lean = (spread * 0.9 + (rng.next() - 0.5) * 0.35) * h;
      const tip: [number, number] = [rootX + lean, rootY - h];
      blade(ctx, [rootX, rootY], tip, (rng.next() - 0.5) * 0.18 * h + lean * 0.25, S * rng.range(0.05, 0.085), rng.range(0.25, 1));
    }
    ctx.restore();
  }
  return toTexture(c);
}

/** A pointed leaf dab, filled with a radial swell in G (thick paint in the middle). */
function dab(ctx: CanvasRenderingContext2D, x: number, y: number, len: number, wid: number, ang: number, tone: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  const r = Math.round(tone * 255);
  const g = ctx.createRadialGradient(-len * 0.15, -wid * 0.25, 0, 0, 0, len * 0.55);
  g.addColorStop(0, `rgb(${r},255,0)`);
  g.addColorStop(1, `rgb(${r},70,0)`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(-len / 2, 0);
  ctx.bezierCurveTo(-len * 0.2, -wid * 0.75, len * 0.25, -wid * 0.6, len / 2, 0);
  ctx.bezierCurveTo(len * 0.25, wid * 0.6, -len * 0.2, wid * 0.75, -len / 2, 0);
  ctx.fill();
  ctx.restore();
}

/**
 * Leaf masses: a 2×2 atlas of dab clusters with ragged edges. R = dab tone, G = paint
 * swell (dab middle bright), A = coverage.
 */
export function leafAtlas(seed: number): THREE.Texture {
  const rng = createRng(seed);
  const S = 512;
  const [c, ctx] = canvas(S * 2, S * 2);
  for (let cell = 0; cell < 4; cell++) {
    const ox = (cell % 2) * S + S / 2;
    const oy = Math.floor(cell / 2) * S + S / 2;
    const n = 26 + rng.int(0, 14);
    for (let i = 0; i < n; i++) {
      const a = rng.next() * Math.PI * 2;
      const rr = Math.pow(rng.next(), 0.7) * S * 0.33;
      const x = ox + Math.cos(a) * rr;
      const y = oy + Math.sin(a) * rr * 0.92;
      const len = S * rng.range(0.13, 0.24);
      dab(ctx, x, y, len, len * rng.range(0.42, 0.6), a + rng.range(-0.6, 0.6), rng.range(0.3, 1));
    }
  }
  return toTexture(c);
}

/**
 * Wildflower dabs: a 2×2 atlas. R = 1 on petals, 0.35 at the eye; A = coverage.
 * 0: five-petal flower, 1: a spray of three small dabs, 2: open daisy ring, 3: a round dab.
 */
export function flowerAtlas(seed: number): THREE.Texture {
  const rng = createRng(seed);
  const S = 256;
  const [c, ctx] = canvas(S * 2, S * 2);
  const petal = (x: number, y: number, len: number, wid: number, ang: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.ellipse(len / 2, 0, len / 2, wid / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  for (let cell = 0; cell < 4; cell++) {
    const ox = (cell % 2) * S + S / 2;
    const oy = Math.floor(cell / 2) * S + S / 2;
    ctx.fillStyle = "rgb(255,0,0)";
    if (cell === 0 || cell === 2) {
      const k = cell === 0 ? 5 : 9;
      const len = cell === 0 ? S * 0.36 : S * 0.38;
      const wid = cell === 0 ? S * 0.26 : S * 0.12;
      const a0 = rng.next() * Math.PI;
      for (let i = 0; i < k; i++) petal(ox, oy, len * rng.range(0.85, 1.1), wid, a0 + (i / k) * Math.PI * 2 + rng.range(-0.12, 0.12));
      ctx.fillStyle = "rgb(90,0,0)";
      ctx.beginPath();
      ctx.arc(ox, oy, S * 0.09, 0, Math.PI * 2);
      ctx.fill();
    } else if (cell === 1) {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + rng.next();
        ctx.beginPath();
        ctx.arc(ox + Math.cos(a) * S * 0.2, oy + Math.sin(a) * S * 0.2, S * rng.range(0.13, 0.17), 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.beginPath();
      ctx.ellipse(ox, oy, S * 0.3, S * 0.26, rng.next(), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return toTexture(c);
}

/**
 * Ground strokes, tileable: short loaded strokes laid along +u. R = stroke value,
 * G = stroke relief. Rotated per cell in the shader so strokes follow the slope.
 */
export function groundStrokes(seed: number): THREE.Texture {
  const rng: Rng = createRng(seed);
  const S = 512;
  const [c, ctx] = canvas(S, S);
  ctx.fillStyle = "rgb(128,128,0)";
  ctx.fillRect(0, 0, S, S);
  const n = 1400;
  for (let i = 0; i < n; i++) {
    const x = rng.next() * S;
    const y = rng.next() * S;
    const len = rng.range(18, 60);
    const wid = rng.range(3, 8);
    const v = Math.round(rng.range(60, 200));
    const relief = Math.round(rng.range(90, 255));
    for (const dx of [-S, 0, S]) {
      for (const dy of [-S, 0, S]) {
        const px = x + dx;
        const py = y + dy;
        if (px + len < 0 || px - len > S || py + wid < 0 || py - wid > S) continue;
        const g = ctx.createLinearGradient(px - len / 2, py, px + len / 2, py);
        g.addColorStop(0, `rgba(${v},${relief},0,0)`);
        g.addColorStop(0.15, `rgba(${v},${relief},0,0.9)`);
        g.addColorStop(0.8, `rgba(${v},${relief},0,0.75)`);
        g.addColorStop(1, `rgba(${v},${relief},0,0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(px, py, len / 2, wid / 2, rng.range(-0.08, 0.08), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  return toTexture(c, { repeat: true });
}

/**
 * Canvas weave, tileable: over-under threads with uneven thickness. R = thread relief
 * (0.5 mean), sampled at screen resolution in the composite.
 */
/** Tileable value noise: a random lattice with the given period, smoothly interpolated. */
function periodicNoise(rng: Rng, size: number, period: number): Float32Array {
  const lat = Array.from({ length: period * period }, () => rng.next());
  const out = new Float32Array(size * size);
  const cell = size / period;
  const ease = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    const gy = y / cell;
    const y0 = Math.floor(gy);
    const ty = ease(gy - y0);
    const r0 = (y0 % period) * period;
    const r1 = ((y0 + 1) % period) * period;
    for (let x = 0; x < size; x++) {
      const gx = x / cell;
      const x0 = Math.floor(gx);
      const tx = ease(gx - x0);
      const c0 = x0 % period;
      const c1 = (x0 + 1) % period;
      const a = lat[r0 + c0] + (lat[r0 + c1] - lat[r0 + c0]) * tx;
      const b = lat[r1 + c0] + (lat[r1 + c1] - lat[r1 + c0]) * tx;
      out[y * size + x] = a + (b - a) * ty;
    }
  }
  return out;
}

/** Cold-press paper: soft bumps a few texels across over a fine tooth, in 0..1, tileable. */
function paperGrain(rng: Rng, size: number): Float32Array {
  const octaves: [number, number][] = [
    [16, 0.45],
    [32, 0.3],
    [64, 0.17],
    [128, 0.08],
  ];
  const out = new Float32Array(size * size);
  for (const [period, amp] of octaves) {
    const n = periodicNoise(rng, size, period);
    for (let i = 0; i < out.length; i++) out[i] += (n[i] - 0.5) * amp;
  }
  // Bumps catch light on their crowns: a soft curve keeps the crowns broad.
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(1, 0.5 + out[i] * 1.6));
  return out;
}

export function canvasWeave(seed: number): THREE.Texture {
  const rng = createRng(seed);
  const S = 256;
  const threads = 64; // 4 px per thread at 1:1
  const [c, ctx] = canvas(S, S);
  const img = ctx.createImageData(S, S);
  const warp = Array.from({ length: threads }, () => rng.range(0.75, 1.25));
  const weft = Array.from({ length: threads }, () => rng.range(0.75, 1.25));
  const slub = Array.from({ length: threads * 8 }, () => rng.range(0.85, 1.15));
  const p = S / threads;
  const paper = paperGrain(rng, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const tx = Math.floor(x / p);
      const ty = Math.floor(y / p);
      const fx = (x % p) / p - 0.5;
      const fy = (y % p) / p - 0.5;
      const over = (tx + ty) % 2 === 0;
      // Height of the thread on top at this point: a rounded profile across the thread.
      const across = over ? fy : fx;
      const along = over ? fx : fy;
      const thick = over ? warp[ty] : weft[tx];
      const prof = Math.cos(Math.min(1, Math.abs(across) * 2 * (1.15 - 0.2 * thick)) * Math.PI * 0.5);
      const bump = 0.85 + 0.15 * Math.cos(along * Math.PI);
      const s = slub[(over ? ty * 8 + Math.floor((x / S) * 8) : tx * 8 + Math.floor((y / S) * 8)) % slub.length];
      const h = Math.max(0, Math.min(1, prof * bump * s * 0.85 + 0.1 * rng.next()));
      const i = (y * S + x) * 4;
      img.data[i] = Math.round(h * 255);
      img.data[i + 1] = Math.round(paper[y * S + x] * 255);
      img.data[i + 2] = 0;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(c, { repeat: true });
}

/**
 * Four independent soft value-noise fields in RGBA, tileable, eight cells across: the
 * post chain's low-frequency variation, one texture fetch instead of several noise calls.
 */
export function lowNoise(seed: number): THREE.DataTexture {
  const rng = createRng(seed);
  const S = 128;
  const ch = [0, 1, 2, 3].map(() => periodicNoise(rng, S, 8));
  const data = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) for (let k = 0; k < 4; k++) data[i * 4 + k] = Math.round(ch[k][i] * 255);
  const texture = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export const BLUE_N = 64;

/**
 * Void-and-cluster ranks (Ulichney 1993) on a BLUE_N² torus: every rank once, ordered so
 * that the first k cells, for any k, are as evenly spread as cells can be. Built from a
 * fixed seed with + − × ÷ and dmath's exp only, so every device gets the same matrix.
 */
export function blueNoiseRanks(n = BLUE_N, seed = 0xb10e): Uint16Array {
  const N = n * n;
  const SIGMA = 1.5;
  const R = 6;
  const W = 2 * R + 1;
  const kernel = new Float64Array(W * W);
  for (let dy = -R; dy <= R; dy++)
    for (let dx = -R; dx <= R; dx++) kernel[(dy + R) * W + dx + R] = dexp(-(dx * dx + dy * dy) / (2 * SIGMA * SIGMA));
  const on = new Uint8Array(N);
  const energy = new Float64Array(N);
  const splat = (i: number, sign: number) => {
    const x = i % n;
    const y = (i - x) / n;
    for (let dy = -R; dy <= R; dy++) {
      const row = ((y + dy + n) % n) * n;
      for (let dx = -R; dx <= R; dx++) energy[row + ((x + dx + n) % n)] += sign * kernel[(dy + R) * W + dx + R];
    }
  };
  const tightest = () => {
    let best = -1;
    for (let i = 0; i < N; i++) if (on[i] && (best < 0 || energy[i] > energy[best])) best = i;
    return best;
  };
  const largestVoid = () => {
    let best = -1;
    for (let i = 0; i < N; i++) if (!on[i] && (best < 0 || energy[i] < energy[best])) best = i;
    return best;
  };
  // A random start with a tenth of the cells on, relaxed until moving the tightest cluster
  // into the largest void would put it straight back.
  const rng = createRng(seed);
  const start = Math.floor(N / 10);
  for (let placed = 0; placed < start; ) {
    const i = Math.floor(rng.next() * N);
    if (on[i]) continue;
    on[i] = 1;
    splat(i, 1);
    placed++;
  }
  for (let guard = 0; guard < N; guard++) {
    const c = tightest();
    on[c] = 0;
    splat(c, -1);
    const v = largestVoid();
    on[v] = 1;
    splat(v, 1);
    if (v === c) break;
  }
  const ranks = new Uint16Array(N);
  const startOn = on.slice();
  const startEnergy = energy.slice();
  // The start's own cells take the ranks below it, tightest first from the top...
  for (let r = start - 1; r >= 0; r--) {
    const c = tightest();
    on[c] = 0;
    splat(c, -1);
    ranks[c] = r;
  }
  // ...and every other cell fills the largest void left, in order.
  on.set(startOn);
  energy.set(startEnergy);
  for (let r = start; r < N; r++) {
    const v = largestVoid();
    on[v] = 1;
    splat(v, 1);
    ranks[v] = r;
  }
  return ranks;
}

/**
 * The blue-noise thresholds grass and flowers are thinned by: rank / N in R, nearest and
 * repeating, so cell (i, j) reads its threshold at ((i, j) + 0.5) / BLUE_N. A cell is kept
 * when its threshold is below the flora density there, so a thin stretch of meadow gets
 * evenly scattered flowers instead of white noise's clumps and gaps.
 */
export function blueNoise(): THREE.DataTexture {
  const ranks = blueNoiseRanks();
  const N = BLUE_N * BLUE_N;
  const data = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    const v = Math.floor((ranks[i] * 256) / N);
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, BLUE_N, BLUE_N, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

export type CloudShadowField = {
  texture: THREE.DataTexture;
  /** The texture's own value at uv (bilinear, repeating), for placing shadows on the CPU. */
  sample: (u: number, v: number) => number;
};

/** Where cloudLight (paint.ts) puts the middle of a cloud shadow's edge, in field units. */
export const CLOUD_THRESHOLD = 0.61;

/**
 * Cloud shadows on the land: a soft, tileable field of large blobs in R, 0..1. The CPU
 * copy is the quantised texture itself, so CPU lookups match what the GPU samples. The
 * field is shifted so that `cover` of it (the recipe's share of ground under cloud shadow)
 * lies above CLOUD_THRESHOLD.
 */
export function cloudShadowField(seed: number, cover: number): CloudShadowField {
  const rng = createRng(seed);
  const S = 256;
  const octaves: [number, number][] = [
    [4, 0.6],
    [8, 0.28],
    [16, 0.12],
  ];
  const f = new Float32Array(S * S);
  for (const [period, amp] of octaves) {
    const n = periodicNoise(rng, S, period);
    for (let i = 0; i < f.length; i++) f[i] += (n[i] - 0.5) * amp;
  }
  const sorted = Float32Array.from(f).sort();
  const at1 = sorted[Math.min(f.length - 1, Math.max(0, Math.round((1 - cover) * f.length)))];
  const q = new Uint8Array(S * S);
  const data = new Uint8Array(S * S * 4);
  for (let i = 0; i < f.length; i++) {
    q[i] = Math.round(Math.max(0, Math.min(1, CLOUD_THRESHOLD + (f[i] - at1) * 2.2)) * 255);
    data[i * 4] = q[i];
    data[i * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const at = (x: number, y: number) => q[(((y % S) + S) % S) * S + (((x % S) + S) % S)] / 255;
  const sample = (u: number, v: number) => {
    const x = u * S - 0.5;
    const y = v * S - 0.5;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const tx = x - x0;
    const ty = y - y0;
    const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
    const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
    return a + (b - a) * ty;
  };
  return { texture, sample };
}
