// Checks that window.__ws.grab() returns the same pixels the page shows: for each URL,
// headless Chrome at DPR 1 (where Page.captureScreenshot works) takes a screenshot and a
// grab of the same frozen frame, and the two are compared pixel by pixel.
//
//   node tools/grab-check.mjs <out-dir> <name>=<url> [...]
//
//   W, H   viewport (default 1170×658); DPR is always 1 here
//
// Prints one JSON line per URL: the backend, both sizes, the largest channel difference
// and how many pixels differ at all. Exits 1 if any pair differs by more than 2 levels.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { launch } from "./cdp.mjs";

const require = createRequire(import.meta.url);
const sharp = require("sharp");
const env = process.env;
const [outDir, ...pairs] = process.argv.slice(2);
if (!outDir || !pairs.length) {
  console.error("usage: node tools/grab-check.mjs <out-dir> <name>=<url> ...");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const W = +(env.W ?? 1170);
const H = +(env.H ?? 658);

const raw = async (file) => {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
};

const b = await launch({ gpu: true, webgl: true, headed: false });
let worst = 0;
try {
  for (const pair of pairs) {
    const i = pair.indexOf("=");
    const name = pair.slice(0, i);
    const url = pair.slice(i + 1);
    const p = await b.page({ width: W, height: H, dpr: 1 });
    try {
      await p.goto(url);
      await p.waitFor("window.__ws && window.__ws.ready", 90000);
      await new Promise((r) => setTimeout(r, 300));
      const backend = await p.evaluate("window.__ws.backend");
      const shotFile = join(outDir, `${name}-shot.png`);
      const grabFile = join(outDir, `${name}-grab.png`);
      await p.shot(shotFile);
      await p.grab(grabFile);
      const a = await raw(shotFile);
      const g = await raw(grabFile);
      let maxDiff = 0;
      let differing = 0;
      if (a.w === g.w && a.h === g.h) {
        for (let k = 0; k < a.data.length; k += 3) {
          const d = Math.max(Math.abs(a.data[k] - g.data[k]), Math.abs(a.data[k + 1] - g.data[k + 1]), Math.abs(a.data[k + 2] - g.data[k + 2]));
          if (d > 0) differing++;
          if (d > maxDiff) maxDiff = d;
        }
      } else maxDiff = 255;
      worst = Math.max(worst, maxDiff);
      console.log(JSON.stringify({ name, backend, shot: [a.w, a.h], grab: [g.w, g.h], maxDiff, differingPixels: differing, of: a.w * a.h }));
    } catch (e) {
      worst = 255;
      console.log(JSON.stringify({ name, url, error: String(e).slice(0, 300) }));
    } finally {
      await p.close().catch(() => {});
    }
  }
} finally {
  await b.close();
}
process.exit(worst > 2 ? 1 : 0);
