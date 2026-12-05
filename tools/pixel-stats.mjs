// Pixel statistics for DESIGN.md's painterly rule 1: no pure black, no grey shadows.
//
//   node tools/pixel-stats.mjs <image.png> [...]
//
// For each lossless capture: the darkest pixel by channel sum (0 to 765) and where it is,
// how many pixels fall under the rule's floor of 24, how many are pure black, and the
// mean colour of the darkest 0.1% in OKLCH, which shows whether the deepest shadows
// keep a hue (chroma well above zero) or have gone grey.
//
// For rule 3 (exactly one warm accent) it also reports the warm peak: the most chromatic
// pixel at OKLCH hue 20 to 70 and where it is, and the count and bounding box of warm
// pixels at chroma 0.10 or more. In a frame that shows the accent, that box should sit on
// the accent alone.
// Prints one JSON line per image. Exits 1 if any image breaks the floor.

import sharp from "sharp";
import { oklch } from "culori";

const FLOOR = 24;
const files = process.argv.slice(2);
if (!files.length) {
  console.error("usage: node tools/pixel-stats.mjs <image.png> ...");
  process.exit(2);
}

let broken = 0;
for (const file of files) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const n = w * h;
  const sums = new Uint16Array(n);
  let min = 766;
  let at = 0;
  let under = 0;
  let black = 0;
  const hist = new Uint32Array(766);
  for (let i = 0; i < n; i++) {
    const s = data[i * 3] + data[i * 3 + 1] + data[i * 3 + 2];
    sums[i] = s;
    hist[s]++;
    if (s < min) (min = s), (at = i);
    if (s < FLOOR) under++;
    if (s === 0) black++;
  }
  // The darkest 0.1% of pixels (at least one), by channel sum.
  const want = Math.max(1, Math.round(n * 0.001));
  let cut = 0;
  for (let acc = 0; cut < 766 && acc + hist[cut] < want; cut++) acc += hist[cut];
  const mean = [0, 0, 0];
  let k = 0;
  const warm = { peak: 0, px: -1, py: -1, count: 0, x0: w, y0: h, x1: -1, y1: -1 };
  for (let i = 0; i < n; i++) {
    const r = data[i * 3];
    const g = data[i * 3 + 1];
    const b = data[i * 3 + 2];
    if (sums[i] <= cut) {
      mean[0] += r;
      mean[1] += g;
      mean[2] += b;
      k++;
    }
    // Hue 20 to 70 needs red above green and blue, so skip the rest before converting.
    if (r > g && r > b) {
      const c = oklch({ mode: "rgb", r: r / 255, g: g / 255, b: b / 255 });
      if (c.h >= 20 && c.h <= 70) {
        const x = i % w;
        const y = (i / w) | 0;
        if (c.c > warm.peak) (warm.peak = c.c), (warm.px = x), (warm.py = y);
        if (c.c >= 0.1) {
          warm.count++;
          warm.x0 = Math.min(warm.x0, x);
          warm.y0 = Math.min(warm.y0, y);
          warm.x1 = Math.max(warm.x1, x);
          warm.y1 = Math.max(warm.y1, y);
        }
      }
    }
  }
  const m = mean.map((v) => v / k);
  const dark = oklch({ mode: "rgb", r: m[0] / 255, g: m[1] / 255, b: m[2] / 255 });
  const px = [data[at * 3], data[at * 3 + 1], data[at * 3 + 2]];
  if (under) broken++;
  console.log(
    JSON.stringify({
      file,
      size: `${w}x${h}`,
      darkest: { rgb: px, sum: min, x: at % w, y: (at / w) | 0 },
      underFloor: under,
      pureBlack: black,
      darkest01pct: {
        pixels: k,
        meanRgb: m.map((v) => +v.toFixed(1)),
        oklch: { l: +dark.l.toFixed(3), c: +dark.c.toFixed(3), h: +(dark.h ?? 0).toFixed(1) },
      },
      warmPeak: { c: +warm.peak.toFixed(3), x: warm.px, y: warm.py },
      warmOver010: warm.count ? { pixels: warm.count, box: [warm.x0, warm.y0, warm.x1, warm.y1] } : { pixels: 0 },
    }),
  );
}
process.exit(broken ? 1 : 0);
