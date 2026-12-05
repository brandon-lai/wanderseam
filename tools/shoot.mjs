// Screenshots of Wanderseam pages, for look iteration, the gate and the ship checks.
//
//   node tools/shoot.mjs <out-dir> <name>=<url> [<name>=<url> ...]
//
//   W, H, DPR  viewport (default 1170×658 at DPR 2, the gate's size)
//   EXPECT     refuse to save unless window.__ws.backend equals this (WebGPU, WebGL2, still)
//   HEADLESS=1 run headless, as every gate capture does: headless Chrome here gets WebGPU
//              on the real GPU, and its screenshots are the engine's exact pixels.
//              Without it the tool drives headed Chrome, whose screenshots are
//              colour-managed to the display (about 5% off). Very large screenshots
//              (1440×900 at DPR 2) can stall the CDP session; take those at DPR 1 or
//              with GRAB=1 (see docs/gates/phase-0.md, "Captures")
//   NOGL=1     no GPU, no WebGL, no WebGPU (the still fallback)
//   REDUCED=1  prefers-reduced-motion: reduce
//   WAIT       readiness expression (default window.__ws && window.__ws.ready)
//   PRE        expression evaluated (and awaited) before the screenshot
//   GRAB=1     save window.__ws.grab() (the frame read back from a render target at the
//              drawing-buffer size) instead of a Page.captureScreenshot
//
// Each page is a fresh tab. Prints one JSON line per capture with the page's state.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./cdp.mjs";

const env = process.env;
const [outDir, ...pairs] = process.argv.slice(2);
if (!outDir || !pairs.length) {
  console.error("usage: node tools/shoot.mjs <out-dir> <name>=<url> ...");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const W = +(env.W ?? 1170);
const H = +(env.H ?? 658);
const DPR = +(env.DPR ?? 2);
const nogl = !!env.NOGL;
const headed = !env.HEADLESS && !nogl;
const wait = env.WAIT ?? "window.__ws && window.__ws.ready";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const b = await launch({ gpu: !nogl, webgl: !nogl, headed });
let failed = 0;
try {
  for (const pair of pairs) {
    const i = pair.indexOf("=");
    const name = pair.slice(0, i);
    const url = pair.slice(i + 1);
    const p = await b.page({ width: W, height: H, dpr: DPR, reduced: !!env.REDUCED });
    try {
      await p.goto(url);
      await p.waitFor(wait, 90000);
      if (env.PRE) await p.evaluate(env.PRE, 60000);
      await sleep(+(env.SETTLE_MS ?? 250));
      const state = await p.evaluate(
        "JSON.stringify({backend: window.__ws?.backend, frame: window.__ws?.frame, paused: window.__ws?.paused, stats: window.__ws?.stats, w: innerWidth, h: innerHeight, dpr: devicePixelRatio, title: document.title})",
      );
      const st = JSON.parse(state);
      if (env.EXPECT && st.backend !== env.EXPECT) throw new Error(`refusing: backend is ${st.backend}, expected ${env.EXPECT}`);
      const file = join(outDir, `${name}.png`);
      if (env.GRAB) {
        await p.grab(file);
      } else {
        await Promise.race([
          p.shot(file),
          sleep(60000).then(() => {
            throw new Error("screenshot timed out");
          }),
        ]);
      }
      const warnings = p.logs.filter((l) => /^\[(warning|error|exception)\]/.test(l));
      console.log(JSON.stringify({ name, file, url, ...st, warnings }));
    } catch (e) {
      failed++;
      console.log(JSON.stringify({ name, url, error: String(e).slice(0, 400) }));
    } finally {
      await p.close().catch(() => {});
    }
  }
} finally {
  await b.close();
}
process.exit(failed ? 1 : 0);
