// The Phase 1 gate's image checks (docs/gates/phase-1-preregistration.md, "Automated
// checks"): pure black, a hole showing sky below the horizon, and a large flat empty region
// on the ground. They run on every screencast frame of a walk (tools/walk.mjs), from the
// JPEG Chrome sends, decoded at a quarter size (JPEG's own 1/4 scaling, so each pixel is the
// mean of a 4×4 square) and cut into 8×8 blocks of that (32×32 screen pixels at 1440×900).
//
// frameStats() keeps what the checks need from one frame: the count of near-black pixels and
// each block's mean colour and luma spread. analyze() then needs the camera's pitch and
// field of view at that frame (the walk's trace) to tell the ground from the sky.

import sharp from "sharp";

export const GRID = { W: 360, H: 225, B: 8, BW: 45, BH: 28 };

/** Thresholds, fixed by the pre-registration. Colours are sRGB 0–255; spreads are luma SDs. */
export const T = {
  /** A pixel (mean of 4×4) is pure black when no channel is above this. */
  darkMax: 10,
  /** Frames fail with more than this many pure-black quarter-size pixels (of 81,000). */
  darkPixels: 40,
  /** A block is flat when its luma SD is under this. */
  flatSd: 2,
  /** Sky-coloured: blue clearly above red, green above red, and bright blue. */
  skyB: 200,
  skyBminusR: 25,
  /** Bare canvas: warm off-white (red and green high, red clearly above blue). */
  canvasR: 225,
  canvasG: 215,
  canvasRminusB: 12,
  /** Only blocks whose centre looks this far below the horizon count as ground. */
  belowDeg: 5,
  /** A hole: this many connected sky-coloured ground blocks. */
  holeBlocks: 6,
  /** A flat empty region: this many connected flat ground blocks that aren't canvas. */
  flatBlocks: 120,
};

/** One frame's numbers: near-black pixel count, and per block R, G, B means and 4×SD (bytes). */
export async function frameStats(jpeg) {
  const { data, info } = await sharp(jpeg).resize(GRID.W, GRID.H).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width;
  const { B, BW, BH } = GRID;
  let dark = 0;
  for (let i = 0; i < data.length; i += 3) if (data[i] <= T.darkMax && data[i + 1] <= T.darkMax && data[i + 2] <= T.darkMax) dark++;
  const blocks = new Uint8Array(BW * BH * 4);
  for (let by = 0; by < BH; by++) {
    for (let bx = 0; bx < BW; bx++) {
      let s = 0;
      let s2 = 0;
      let R = 0;
      let G = 0;
      let Bl = 0;
      for (let y = by * B; y < by * B + B; y++) {
        let i = (y * W + bx * B) * 3;
        for (let x = 0; x < B; x++, i += 3) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const Y = 0.299 * r + 0.587 * g + 0.114 * b;
          s += Y;
          s2 += Y * Y;
          R += r;
          G += g;
          Bl += b;
        }
      }
      const n = B * B;
      const sd = Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
      const k = (by * BW + bx) * 4;
      blocks[k] = Math.round(R / n);
      blocks[k + 1] = Math.round(G / n);
      blocks[k + 2] = Math.round(Bl / n);
      blocks[k + 3] = Math.min(255, Math.round(sd * 4));
    }
  }
  return { dark, blocks };
}

const isSky = (r, g, b) => b > T.skyB && b > r + T.skyBminusR && g > r;
const isCanvas = (r, g, b) => r > T.canvasR && g > T.canvasG && r > b + T.canvasRminusB;

/** Largest 4-connected component of the cells where mask is set. */
function largest(mask, w, h) {
  const seen = new Uint8Array(mask.length);
  const stack = [];
  let best = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    let n = 0;
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop();
      n++;
      const x = j % w;
      const y = (j / w) | 0;
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ]) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (mask[q] && !seen[q]) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    best = Math.max(best, n);
  }
  return best;
}

/**
 * The checks for one frame, given the camera's pitch and vertical field of view (degrees)
 * when it was drawn. Ground blocks are those whose centre looks at least T.belowDeg below the
 * horizon. Returns the largest sky-coloured ground component (a hole), the largest flat
 * ground component that isn't bare canvas, the near-black count, and which checks failed.
 */
export function analyze(st, pitchDeg, fovDeg) {
  const { BW, BH, B, H } = GRID;
  const tanHalf = Math.tan((fovDeg * Math.PI) / 360);
  const sky = new Uint8Array(BW * BH);
  const flat = new Uint8Array(BW * BH);
  let ground = 0;
  for (let by = 0; by < BH; by++) {
    const yc = (by * B + B / 2) / H; // 0 top .. 1 bottom
    const elev = pitchDeg + (Math.atan((1 - 2 * yc) * tanHalf) * 180) / Math.PI;
    if (elev > -T.belowDeg) continue;
    for (let bx = 0; bx < BW; bx++) {
      ground++;
      const i = by * BW + bx;
      const r = st.blocks[i * 4];
      const g = st.blocks[i * 4 + 1];
      const b = st.blocks[i * 4 + 2];
      const sd = st.blocks[i * 4 + 3] / 4;
      if (isSky(r, g, b)) sky[i] = 1;
      if (sd < T.flatSd && !isCanvas(r, g, b)) flat[i] = 1;
    }
  }
  const hole = largest(sky, BW, BH);
  const flatMax = largest(flat, BW, BH);
  const fails = [];
  if (st.dark > T.darkPixels) fails.push("black");
  if (hole >= T.holeBlocks) fails.push("hole");
  if (flatMax >= T.flatBlocks) fails.push("flat");
  return { dark: st.dark, hole, flat: flatMax, ground, fails };
}
