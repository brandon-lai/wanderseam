// The thread fabric a cut tears open: the "tearable cloth" of the PRD. A patch of the world
// 4 m square, standing upright in front of the figure, becomes a grid of 40 × 40 points
// joined by threads (distance constraints), simulated with Verlet integration at a fixed
// 60 Hz. The blade removes the threads it crosses; the two sides then sag and curl apart
// into the opening's shape over about 0.8 s, the cut threads hang loose and sway, and a
// few more around the cut fray and snap. Healing re-knits it from both ends to the middle,
// like a zip, over about 1.5 s; a rift sealed by a new cut snaps shut all along it at once.
//
// Pure arithmetic, no three.js: coordinates are the cut plane's, in metres, u to the right
// and v up (v = 0 at the ground under the plane's centre), w out of the plane toward the
// player. The knife (src/play/knife.ts) places the plane in the world and draws it.
//
// How the shape stays a lens (or a doorway) and still moves like cloth: every point has a
// target, its rest position pushed away from the cut by the opening's half-width there,
// fading with distance from the cut. Each point is pulled to its target by a spring, soft
// near the cut (the edges sway and lag) and stiff further out, and the threads between
// points keep their lengths as the targets move. So the opening has the designed shape,
// and the cloth's inertia, sag and sway are real.

export const GRID = 24;
export const PATCH = 4;
export const SPACING = PATCH / (GRID - 1);
export const STEP = 1 / 60;
/** The tear: the sides open over this long. */
export const TEAR_S = 0.8;
/** The lattice spreads out from the blade over this long. */
export const REVEAL_S = 0.3;
/** The zip that heals a rift, from both ends to the middle. */
export const HEAL_S = 1.5;
/** After the zip, the lattice fades back into paint over this long. */
const FADE_S = 0.6;
/** A rift sealed by a new cut closes all along its length at once, mostly in the first
 *  half of SEAL_S (an ease-out), so it is out of the way of the new one. Its lattice
 *  fades from SEAL_FADE_AT over SEAL_FADE_S, as (1 - x)^12: a quarter left after 0.13 s,
 *  under a twentieth after 0.3 s, nothing to see after about 0.5 s; the patch goes at
 *  1.2 s. */
export const SEAL_S = 0.15;
const SEAL_FADE_AT = 0;
const SEAL_FADE_S = 1.2;
/** Once the spread has reached the patch, the lattice draws back to a fringe around the
 *  opening over this long (an ease-out from SETTLE_AT). */
const SETTLE_AT = 0.25;
const SETTLE_S = 0.65;
/** As it fades after healing, the lattice draws in from this far from the cut. */
const SEAM_R = 1.3;
/** While healing, every point is pulled to its target at least this hard (Hz), so the
 *  threads close with the zip instead of lagging it as an empty ring. */
const HEAL_HZ = 3.5;
const SEAL_HZ = 9;

/** Samples along the cut's curve. */
const K = 64;
/** The push away from the cut falls off over this distance (> the widest half-width, so
 *  the push never folds the fabric over itself). */
const FALLOFF = 0.8;
/** Thread rest lengths are this much of the distance between targets: a little tension. */
const TENSION = 0.985;
/** Spring frequencies (Hz) pulling points to their targets: at the cut, and far from it. */
const SOFT_HZ = 1.3;
const STIFF_HZ = 7;
const DAMP = 0.985;
const STRAND_DAMP = 0.965;
const GRAVITY = 9.81;
/** The edges curl toward the player by this share of the half-width, and (windows) sag. */
const CURL = 0.32;
const SAG = 0.14;
/** Share of the threads beside the cut that fray and snap during the tear. */
const FRAY = 0.2;

export type V2 = [number, number];

export type Shape = {
  kind: "window" | "door";
  /** A quadratic Bézier from a through control c to b (plane metres). */
  a: V2;
  c: V2;
  b: V2;
  /** Where along the curve (0 to 1 of its length) the opening starts: a doorway's curve
   *  starts under the ground, and is open full width down to it. */
  x0: number;
  /** The opening's widest half-width, metres. */
  half: number;
};

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const smoother = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10));
/** Ease out with a small overshoot: the sides spring a little past their rest and settle. */
const easeOutBack = (t: number) => {
  if (t >= 1) return 1;
  const c1 = 1.1;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
};

/** A seeded random in [0, 1). */
function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The opening's half-width at x (0 to 1 along the curve), as a share of the widest. */
export function profile(shape: Shape, x: number) {
  if (shape.kind === "window") return Math.pow(Math.max(0, 4 * x * (1 - x)), 0.75);
  const t = (x - shape.x0) / (1 - shape.x0);
  if (t <= 0) return 1;
  if (t >= 1) return 0;
  // Full width at the ground, narrowing to a soft point at the top: a tent's door.
  return Math.pow(1 - Math.pow(t, 2.2), 0.55);
}

/** The curve sampled K+1 times, with the arc length at each sample. */
export function sampleCurve(shape: Shape) {
  const pts = new Float64Array((K + 1) * 2);
  const len = new Float64Array(K + 1);
  const { a, b, c } = shape;
  for (let i = 0; i <= K; i++) {
    const t = i / K;
    const m = 1 - t;
    pts[i * 2] = m * m * a[0] + 2 * m * t * c[0] + t * t * b[0];
    pts[i * 2 + 1] = m * m * a[1] + 2 * m * t * c[1] + t * t * b[1];
    if (i > 0) len[i] = len[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
  }
  return { pts, len, total: len[K] };
}

export type Fabric = ReturnType<typeof createFabric>;

/**
 * A torn patch. u0, v0: the patch's lower-left corner on the plane. seed: the fray's.
 * reduced: no sway and no overshoot (prefers-reduced-motion).
 */
export function createFabric(shape: Shape, u0: number, v0: number, opts: { seed: number; reduced: boolean }) {
  const n = GRID * GRID;
  const rand = mulberry(opts.seed);
  const curve = sampleCurve(shape);
  const total = curve.total;

  // Rest positions and each point's relation to the cut.
  const rest = new Float32Array(n * 2);
  /** Arc position of the nearest point on the cut, 0 to 1. */
  const sx = new Float32Array(n);
  /** Distance to the cut, metres. */
  const dist = new Float32Array(n);
  /** Unit direction from the nearest point on the cut out to the point (its side). */
  const nrm = new Float32Array(n * 2);
  /** Offset from the nearest point on the cut, at rest. */
  const off = new Float32Array(n * 2);
  /** Which side of the cut, -1 or 1. */
  const side = new Int8Array(n);
  const pinned = new Uint8Array(n);
  /** Spring stiffness (ω², 1/s²) and how much the point sways. */
  const k2 = new Float32Array(n);
  const sway = new Float32Array(n);
  /** Fade toward the patch's border, 0 to 1. */
  const rim = new Float32Array(n);
  /** Per point, fixed for the cut: the profile's width there, the push's falloff, the
   *  curl's and the sag's. */
  const prof = new Float32Array(n);
  const fPush = new Float32Array(n);
  const fCurl = new Float32Array(n);
  const fSag = new Float32Array(n);

  const closest = (pu: number, pv: number) => {
    let best = Infinity;
    let bx = 0;
    let bu = 0;
    let bv = 0;
    let tu = 0;
    let tv = 1;
    for (let i = 0; i < K; i++) {
      const au = curve.pts[i * 2];
      const av = curve.pts[i * 2 + 1];
      const du = curve.pts[i * 2 + 2] - au;
      const dv = curve.pts[i * 2 + 3] - av;
      const l2 = du * du + dv * dv || 1e-12;
      const t = Math.max(0, Math.min(1, ((pu - au) * du + (pv - av) * dv) / l2));
      const qu = au + du * t;
      const qv = av + dv * t;
      const d2 = (pu - qu) ** 2 + (pv - qv) ** 2;
      if (d2 < best) {
        best = d2;
        bx = (curve.len[i] + (curve.len[i + 1] - curve.len[i]) * t) / total;
        bu = qu;
        bv = qv;
        tu = du;
        tv = dv;
      }
    }
    return { x: bx, d: Math.sqrt(best), qu: bu, qv: bv, cross: tu * (pv - bv) - tv * (pu - bu), tu, tv };
  };

  for (let r = 0; r < GRID; r++) {
    for (let c = 0; c < GRID; c++) {
      const i = r * GRID + c;
      const pu = u0 + c * SPACING;
      const pv = v0 + r * SPACING;
      rest[i * 2] = pu;
      rest[i * 2 + 1] = pv;
      const q = closest(pu, pv);
      sx[i] = q.x;
      dist[i] = q.d;
      side[i] = q.cross >= 0 ? 1 : -1;
      off[i * 2] = pu - q.qu;
      off[i * 2 + 1] = pv - q.qv;
      if (q.d > 1e-6) {
        nrm[i * 2] = (pu - q.qu) / q.d;
        nrm[i * 2 + 1] = (pv - q.qv) / q.d;
      } else {
        // On the cut: push along the curve's normal.
        const l = Math.hypot(q.tu, q.tv) || 1;
        nrm[i * 2] = q.tv / l;
        nrm[i * 2 + 1] = -q.tu / l;
      }
      const edge = r === 0 || c === 0 || r === GRID - 1 || c === GRID - 1;
      pinned[i] = edge ? 1 : 0;
      const hz = SOFT_HZ + (STIFF_HZ - SOFT_HZ) * smooth(0.05, 1.1, q.d);
      k2[i] = (2 * Math.PI * hz) ** 2;
      sway[i] = opts.reduced ? 0 : 1 - smooth(0.1, 1.2, q.d);
      const border = Math.min(c, r, GRID - 1 - c, GRID - 1 - r) * SPACING;
      rim[i] = smooth(0, 0.5, border);
      prof[i] = shape.half * profile(shape, q.x);
      fPush[i] = Math.exp(-q.d / FALLOFF);
      fCurl[i] = CURL * Math.exp(-q.d / 0.25);
      fSag[i] = shape.kind === "window" ? SAG * Math.exp(-q.d / 0.5) : 0;
    }
  }

  // Threads: across (i, i+1) and up (i, i+GRID).
  const cons: number[] = [];
  for (let r = 0; r < GRID; r++) {
    for (let c = 0; c < GRID; c++) {
      const i = r * GRID + c;
      if (c < GRID - 1) cons.push(i, i + 1);
      if (r < GRID - 1) cons.push(i, i + GRID);
    }
  }
  const m = cons.length / 2;
  const ca = Uint16Array.from(cons.filter((_, k) => k % 2 === 0));
  const cb = Uint16Array.from(cons.filter((_, k) => k % 2 === 1));
  const alive = new Uint8Array(m).fill(1);
  const restLen = new Float32Array(m);
  /** Where along the cut each thread was cut or frayed (0 to 1), or -1. */
  const cutAt = new Float32Array(m).fill(-1);

  // Which threads the blade crosses: the two ends on either side of the cut, and the
  // segment between them meeting the curve.
  const segHit = (pu: number, pv: number, qu: number, qv: number) => {
    for (let i = 0; i < K; i++) {
      const au = curve.pts[i * 2];
      const av = curve.pts[i * 2 + 1];
      const bu = curve.pts[i * 2 + 2];
      const bv = curve.pts[i * 2 + 3];
      const d = (qu - pu) * (bv - av) - (qv - pv) * (bu - au);
      if (Math.abs(d) < 1e-12) continue;
      const t = ((au - pu) * (bv - av) - (av - pv) * (bu - au)) / d;
      const s = ((au - pu) * (qv - pv) - (av - pv) * (qu - pu)) / d;
      if (t >= 0 && t <= 1 && s >= 0 && s <= 1) return { t, x: (curve.len[i] + (curve.len[i + 1] - curve.len[i]) * s) / total };
    }
    return null;
  };

  // Which threads the blade cuts, and where along the cut.
  const cutList: number[] = [];
  const cutT: number[] = [];
  for (let k = 0; k < m; k++) {
    const i = ca[k];
    const j = cb[k];
    if (side[i] === side[j] || Math.min(dist[i], dist[j]) > SPACING * 1.5) continue;
    const h = segHit(rest[i * 2], rest[i * 2 + 1], rest[j * 2], rest[j * 2 + 1]);
    if (!h) continue;
    alive[k] = 0;
    cutList.push(k);
    cutT.push(h.t);
    cutAt[k] = h.x;
  }
  // The fray: threads alongside the cut that snap during the tear, a few at a time.
  const fray: { k: number; at: number }[] = [];
  for (let k = 0; k < m; k++) {
    if (!alive[k]) continue;
    const i = ca[k];
    const j = cb[k];
    const dd = Math.max(dist[i], dist[j]);
    if (dd > SPACING * 2.2 || sx[i] <= 0.02 || sx[i] >= 0.98) continue;
    if (rand() < FRAY * (1 - dd / (SPACING * 2.6))) fray.push({ k, at: 0.08 + 0.5 * rand() });
  }

  // Loose threads: each cut or snapped thread leaves two strands, one hanging from each
  // end, a weight on a string. Room for all of them is made now.
  const sCap = 2 * (cutList.length + fray.length);
  const sRoot = new Uint16Array(sCap);
  const sLen = new Float32Array(sCap);
  const sThread = new Int32Array(sCap);
  const spos = new Float32Array(sCap * 3);
  const sprev = new Float32Array(sCap * 3);
  const salive = new Uint8Array(sCap);
  let sCount = 0;
  /** Two strands from thread k, cut at tt (0 to 1 from its first end), starting at the cut. */
  const addStrands = (k: number, tt: number, from: Float32Array, stride: number) => {
    const i = ca[k];
    const j = cb[k];
    const at = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      const pi = a < stride ? from[i * stride + a] : 0;
      const pj = a < stride ? from[j * stride + a] : 0;
      at[a] = pi + (pj - pi) * tt;
    }
    // Frayed ends are a little shorter: the snapped fibres pull back.
    for (const [root, len] of [
      [i, SPACING * tt],
      [j, SPACING * (1 - tt)],
    ]) {
      const s = sCount++;
      sRoot[s] = root;
      sLen[s] = len * (0.55 + 0.45 * rand());
      sThread[s] = k;
      for (let a = 0; a < 3; a++) spos[s * 3 + a] = sprev[s * 3 + a] = at[a];
      salive[s] = 1;
    }
  };
  cutList.forEach((k, q) => addStrands(k, cutT[q], rest, 2));

  // The hole: the points on either side of the cut threads, in order along the cut.
  const chain = (want: number) => {
    const seen = new Set<number>();
    const out: number[] = [];
    for (const k of cutList) {
      for (const p of [ca[k], cb[k]]) if (side[p] === want && !seen.has(p)) {
        seen.add(p);
        out.push(p);
      }
    }
    return out.sort((p, q) => sx[p] - sx[q]);
  };
  const chainA = chain(-1);
  const chainB = chain(1);
  // Triangles between the two chains, stitched in order along the cut, with the curve's
  // two ends as the lens's tips. Vertices: chainA, chainB, then the start and end tips.
  const holeIndex: number[] = [];
  {
    const nA = chainA.length;
    const nB = chainB.length;
    const tip0 = nA + nB;
    const tip1 = tip0 + 1;
    if (nA && nB) {
      holeIndex.push(tip0, 0, nA);
      let ia = 0;
      let ib = 0;
      while (ia < nA - 1 || ib < nB - 1) {
        const nextA = ia < nA - 1 ? sx[chainA[ia + 1]] : Infinity;
        const nextB = ib < nB - 1 ? sx[chainB[ib + 1]] : Infinity;
        if (nextA <= nextB) {
          holeIndex.push(ia, ia + 1, nA + ib);
          ia++;
        } else {
          holeIndex.push(ia, nA + ib + 1, nA + ib);
          ib++;
        }
      }
      holeIndex.push(nA - 1, tip1, nA + nB - 1);
    }
  }

  // State.
  const pos = new Float32Array(n * 3);
  const prev = new Float32Array(n * 3);
  const tgt = new Float32Array(n * 3);
  const alpha = new Float32Array(n);
  /** How open the cut is at each point now, metres (the hole meets the threads past 15 cm). */
  const openAt = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = prev[i * 3] = rest[i * 2];
    pos[i * 3 + 1] = prev[i * 3 + 1] = rest[i * 2 + 1];
  }

  let t = 0;
  let acc = 0;
  let healT = -1;
  let fadeT = -1;
  let snapped = 0;
  /** The zip's length, when the lattice starts to fade, and its fade (set by heal()). */
  let healS = HEAL_S;
  let fadeAt = HEAL_S;
  let fadeS = FADE_S;
  let healK = 0;
  let sealed = false;

  /** The zip's front, 0 (not begun) to 0.5 (met in the middle), as a share of the cut. */
  const zipFront = () => (healT < 0 ? 0 : 0.5 * smoother(healT / healS) * 1.06);
  /** How much of the opening is left at x along the cut (the zip closes from both ends; a
   *  seal closes everywhere at once). */
  const zipScale = (x: number) => {
    if (healT < 0) return 1;
    if (sealed) return (1 - Math.min(1, healT / healS)) ** 3;
    const z = zipFront();
    const xv = shape.kind === "door" ? Math.max(0, (x - shape.x0) / (1 - shape.x0)) : x;
    return smooth(z, z + 0.12, Math.min(xv, 1 - xv));
  };
  const opening = () => (opts.reduced ? smoother(t / TEAR_S) : easeOutBack(t / TEAR_S));

  // The per-point loops below work zipScale and smooth out inline: a call that isn't
  // inlined boxes its numbers, an allocation a garbage collection can land in.
  const targets = () => {
    const o = opening();
    const zip = healT >= 0 && !sealed;
    const all = healT < 0 ? 1 : sealed ? (1 - Math.min(1, healT / healS)) ** 3 : 1;
    const z = zip ? zipFront() : 0;
    const door = shape.kind === "door";
    const x0 = shape.x0;
    for (let i = 0; i < n; i++) {
      let zs = all;
      if (zip) {
        const x = sx[i];
        const xv = door ? Math.max(0, (x - x0) / (1 - x0)) : x;
        const e = Math.max(0, Math.min(1, (Math.min(xv, 1 - xv) - z) / 0.12));
        zs = e * e * (3 - 2 * e);
      }
      const hw = prof[i] * o * zs;
      const push = hw * fPush[i];
      openAt[i] = hw;
      tgt[i * 3] = rest[i * 2] + nrm[i * 2] * push;
      tgt[i * 3 + 1] = rest[i * 2 + 1] + nrm[i * 2 + 1] * push - fSag[i] * hw;
      tgt[i * 3 + 2] = fCurl[i] * hw;
    }
  };

  const step = () => {
    targets();
    const dt2 = STEP * STEP;
    const wt = t * 1.7;
    for (let i = 0; i < n; i++) {
      const p = i * 3;
      if (pinned[i]) {
        pos[p] = prev[p] = tgt[p];
        pos[p + 1] = prev[p + 1] = tgt[p + 1];
        pos[p + 2] = prev[p + 2] = tgt[p + 2];
        continue;
      }
      let fu = 0;
      let fw = 0;
      const sw = sway[i] * Math.min(1, openAt[i] * 6);
      if (sw > 0) {
        const ph = rest[i * 2] * 1.3 + rest[i * 2 + 1] * 0.7;
        fu = sw * 0.25 * Math.sin(wt + ph);
        fw = sw * 0.7 * Math.sin(wt * 1.31 + ph * 1.7);
      }
      const kk = Math.max(k2[i], healK);
      const x0 = pos[p];
      const x1 = pos[p + 1];
      const x2 = pos[p + 2];
      pos[p] = x0 + (x0 - prev[p]) * DAMP + (kk * (tgt[p] - x0) + fu) * dt2;
      pos[p + 1] = x1 + (x1 - prev[p + 1]) * DAMP + kk * (tgt[p + 1] - x1) * dt2;
      pos[p + 2] = x2 + (x2 - prev[p + 2]) * DAMP + (kk * (tgt[p + 2] - x2) + fw) * dt2;
      prev[p] = x0;
      prev[p + 1] = x1;
      prev[p + 2] = x2;
    }
    for (let k = 0; k < m; k++) {
      const i = ca[k] * 3;
      const j = cb[k] * 3;
      const dx = tgt[i] - tgt[j];
      const dy = tgt[i + 1] - tgt[j + 1];
      const dz = tgt[i + 2] - tgt[j + 2];
      restLen[k] = Math.sqrt(dx * dx + dy * dy + dz * dz) * TENSION;
    }
    for (let it = 0; it < 2; it++) {
      for (let k = 0; k < m; k++) {
        if (!alive[k]) continue;
        const a = ca[k];
        const b = cb[k];
        const wa = pinned[a] ? 0 : 1;
        const wb = pinned[b] ? 0 : 1;
        if (wa + wb === 0) continue;
        const i = a * 3;
        const j = b * 3;
        const dx = pos[j] - pos[i];
        const dy = pos[j + 1] - pos[i + 1];
        const dz = pos[j + 2] - pos[i + 2];
        const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
        const corr = (l - restLen[k]) / (l * (wa + wb));
        pos[i] += dx * corr * wa;
        pos[i + 1] += dy * corr * wa;
        pos[i + 2] += dz * corr * wa;
        pos[j] -= dx * corr * wb;
        pos[j + 1] -= dy * corr * wb;
        pos[j + 2] -= dz * corr * wb;
      }
    }
    // Loose threads: a weight on a string from each end, under gravity, swaying.
    for (let s = 0; s < sCount; s++) {
      if (!salive[s]) continue;
      const p = s * 3;
      const r = sRoot[s] * 3;
      const ph = s * 0.73;
      const wind = sway[sRoot[s]] * 0.6;
      for (let a = 0; a < 3; a++) {
        const x = spos[p + a];
        const v = (x - sprev[p + a]) * STRAND_DAMP;
        sprev[p + a] = x;
        const f = a === 1 ? -GRAVITY : wind * Math.sin(wt * (a === 0 ? 1.9 : 2.3) + ph);
        spos[p + a] = x + v + f * dt2;
      }
      const dx = spos[p] - pos[r];
      const dy = spos[p + 1] - pos[r + 1];
      const dz = spos[p + 2] - pos[r + 2];
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const L = sLen[s];
      if (l > L) {
        const k = L / l;
        spos[p] = pos[r] + dx * k;
        spos[p + 1] = pos[r + 1] + dy * k;
        spos[p + 2] = pos[r + 2] + dz * k;
      }
    }
    // The fray snaps as the sides pull apart.
    if (healT < 0) {
      for (let q = 0; q < fray.length; q++) {
        const f = fray[q];
        if (alive[f.k] && cutAt[f.k] < 0 && t >= f.at) {
          alive[f.k] = 0;
          addStrands(f.k, 0.3 + 0.4 * rand(), pos, 3);
          cutAt[f.k] = sx[ca[f.k]];
          snapped++;
        }
      }
    }
    // The zip: threads re-knit as its front passes them, and their loose ends go.
    if (healT >= 0) {
      for (let k = 0; k < m; k++) {
        if (alive[k] || cutAt[k] < 0) continue;
        if (zipScale(cutAt[k]) < 0.06) {
          alive[k] = 1;
          cutAt[k] = -1;
          for (let s = 0; s < sCount; s++) if (sThread[s] === k) salive[s] = 0;
        }
      }
    }
  };


  // The lattice gives way to paint over a ragged band, never at the patch's square edge.
  // As it spreads it's strongest at the blade and thins outward toward the patch's edge;
  // then it draws back to a fringe a few threads wide around the opening.
  const bloom = new Float32Array(n);
  const fringe = new Float32Array(n);
  const edgeRand = mulberry(opts.seed ^ 0x5eed);
  for (let i = 0; i < n; i++) {
    const j = edgeRand() - 0.5;
    bloom[i] = (1 - smooth(0.15, 1.5 + 0.4 * j, dist[i])) ** 2 * rim[i];
    const e = prof[i] + 0.4 + 0.25 * j;
    fringe[i] = (1 - smooth(prof[i] * 0.8 + 0.05, e, dist[i])) * rim[i];
  }
  const updateAlpha = () => {
    const r = 0.15 + 2.4 * smoother(Math.min(1, t / REVEAL_S));
    // Healed, what's left of the lattice draws in to a seam along the cut as it fades,
    // rather than fading in place as an empty grid.
    const fx = fadeT < 0 ? 0 : Math.min(1, fadeT / fadeS);
    const fade = sealed ? (1 - fx) ** 12 : 1 - smoother(fx);
    const seam = fadeT < 0 ? Infinity : SEAM_R * (1 - fx) ** 2 + 0.02;
    const spread = r >= 2.5;
    const x = Math.max(0, Math.min(1, (t - SETTLE_AT) / SETTLE_S));
    const st = 1 - (1 - x) * (1 - x);
    const healed = seam !== Infinity;
    for (let i = 0; i < n; i++) {
      const a = bloom[i] + (fringe[i] - bloom[i]) * st;
      let m = 1;
      if (healed) {
        const e = Math.max(0, Math.min(1, (dist[i] - seam * 0.4) / (seam * 0.6)));
        m = 1 - e * e * (3 - 2 * e);
      }
      let sp = 1;
      if (!spread) {
        const e = Math.max(0, Math.min(1, (dist[i] - r) / -0.5));
        sp = e * e * (3 - 2 * e);
      }
      alpha[i] = a * fade * m * sp;
    }
  };

  return {
    shape,
    curve,
    u0,
    v0,
    /** Points, xyz per point (plane metres). */
    pos,
    alpha,
    ca,
    cb,
    alive,
    get strandCount() {
      return sCount;
    },
    strandRoot: sRoot,
    strandPos: spos,
    strandAlive: salive,
    /** Threads the blade cut, and how many frayed since. */
    cut: cutList.length,
    get snapped() {
      return snapped;
    },
    get t() {
      return t;
    },
    get healing() {
      return healT >= 0;
    },
    get healT() {
      return healT;
    },
    /** The zip has met and the lattice has faded: the patch can go. */
    get done() {
      return healT >= healS && fadeT >= fadeS;
    },
    /** True while anything still moves (so a frozen-time frame is drawn). */
    get moving() {
      return t < TEAR_S + 1 || !opts.reduced || healT >= 0;
    },
    /** How wide the opening is now at its widest, metres. */
    width() {
      let w = 0;
      for (let i = 0; i < n; i++) if (openAt[i] > w) w = openAt[i];
      return w * 2;
    },
    /** Starts the zip: at the normal pace, or fast (sealed by a new cut). */
    heal(fast = false) {
      if (healT >= 0) return;
      healT = 0;
      sealed = fast;
      healS = fast ? SEAL_S : HEAL_S;
      fadeAt = fast ? SEAL_FADE_AT : HEAL_S;
      fadeS = fast ? SEAL_FADE_S : FADE_S;
      healK = (2 * Math.PI * (fast ? SEAL_HZ : HEAL_HZ)) ** 2;
    },
    /** Advances by dt seconds (fixed steps inside). */
    update(dt: number) {
      acc += dt;
      let steps = 0;
      while (acc >= STEP && steps < 4) {
        step();
        acc -= STEP;
        t += STEP;
        if (healT >= 0) {
          if (healT < healS) healT += STEP;
          if (healT >= fadeAt) fadeT = fadeT < 0 ? STEP : fadeT + STEP;
        }
        steps++;
      }
      if (steps === 4) acc = 0;
      updateAlpha();
      return steps;
    },
    /** Hole vertices (plane metres, xyz) into out; returns the vertex count. The hole's
     *  edge starts on the cut and reaches the edge threads once the cut is 15 cm open. */
    hole(out: Float32Array) {
      let v = 0;
      // Between the cut (closed) and the point (open): closed, it lies exactly on the cut
      // wherever the point has got to, so a zip leaves no blue behind it.
      const na = chainA.length;
      for (let c = 0; c < na + chainB.length; c++) {
        const i = c < na ? chainA[c] : chainB[c - na];
        const e = Math.min(1, openAt[i] / 0.15);
        const qu = rest[i * 2] - off[i * 2];
        const qv = rest[i * 2 + 1] - off[i * 2 + 1];
        out[v * 3] = qu + (pos[i * 3] - qu) * e;
        out[v * 3 + 1] = qv + (pos[i * 3 + 1] - qv) * e;
        out[v * 3 + 2] = pos[i * 3 + 2] * e - 0.012;
        v++;
      }
      for (let end = 0; end <= K; end += K) {
        out[v * 3] = curve.pts[end * 2];
        out[v * 3 + 1] = curve.pts[end * 2 + 1];
        out[v * 3 + 2] = -0.012;
        v++;
      }
      return v;
    },
    holeIndex: Uint16Array.from(holeIndex),
    holeVertices: chainA.length + chainB.length + 2,
  };
}

/**
 * Runs a window and a doorway through a whole tear and heal off screen, a few steps at a
 * time, so the engine has compiled the hot loops before the first real cut (cold, the
 * first cut's frames cost 2 to 3 ms instead of a few tenths). Each `next()` is about a
 * millisecond of work. `each` sees every fabric after every step (the knife draws it).
 */
export function* warmUp(each?: (f: Fabric, shape: Shape) => void): Generator<void, void, void> {
  const shapes: Shape[] = [
    { kind: "window", a: [-0.9, 0.8], c: [0, 1.6], b: [0.9, 1.0], x0: 0, half: 0.35 },
    { kind: "door", a: [-0.1, -0.45], c: [0, 1.0], b: [0.05, 2.7], x0: 0.14, half: 0.5 },
  ];
  const out = new Float32Array(GRID * GRID * 3);
  // Six fabrics, not two: each is a new set of closures, and the engine's compiled code
  // takes a few new ones before it stops throwing itself away for each new rift.
  for (let r = 0; r < 6; r++) {
    const shape = shapes[r % 2];
    const f = createFabric(shape, -PATCH / 2, -0.6, { seed: r + 1, reduced: false });
    yield;
    for (let i = 0; i < 80; i++) {
      f.update(STEP);
      if (i === 50) f.heal(r % 3 !== 2);
      f.hole(out);
      f.width();
      each?.(f, shape);
      yield;
    }
  }
}
