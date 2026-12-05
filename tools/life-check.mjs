// Checks the world's life and rest: grass and clouds move, reduced motion freezes them,
// and rendering stops while the tab is hidden or the canvas is off-screen.
//
//   node tools/life-check.mjs [url] [out-dir]
//
//   url      default http://127.0.0.1:5391/ (the arrival view, no capture switch)
//   out-dir  where the paired screenshots go (default local/captures/life)
//   W, H, DPR viewport (default 960×540 at DPR 1); HEADLESS=1 as in shoot.mjs
//
// The hidden tab is simulated: headless Chrome keeps every tab visible, so the check
// overrides document.visibilityState and fires visibilitychange, which is exactly what
// the page listens to. Off-screen is real: the canvas is moved out of the viewport and
// the page's IntersectionObserver has to notice. Prints JSON; exits 1 on any failure.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { launch } from "./cdp.mjs";

const env = process.env;
const url = process.argv[2] ?? "http://127.0.0.1:5391/";
const outDir = process.argv[3] ?? "local/captures/life";
const W = +(env.W ?? 960);
const H = +(env.H ?? 540);
const DPR = +(env.DPR ?? 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(outDir, { recursive: true });

async function changed(a, b) {
  const [x, y] = await Promise.all([a, b].map((buf) => sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
  let n = 0;
  for (let i = 0; i < x.data.length; i += 3) {
    if (x.data[i] !== y.data[i] || x.data[i + 1] !== y.data[i + 1] || x.data[i + 2] !== y.data[i + 2]) n++;
  }
  return n / (x.info.width * x.info.height);
}

const frame = (p) => p.evaluate("window.__ws.frame");
const paused = (p) => p.evaluate("window.__ws.paused");

// Frames drawn over `ms`, and whether the page said it was paused at the end.
async function over(p, ms) {
  const f0 = await frame(p);
  await sleep(ms);
  return { frames: (await frame(p)) - f0, paused: await paused(p) };
}

const b = await launch({ gpu: true, webgl: true, headed: !env.HEADLESS });
const results = {};
let ok = true;
const expect = (name, cond, detail) => {
  results[name] = { pass: !!cond, ...detail };
  if (!cond) ok = false;
};

try {
  for (const reduced of [false, true]) {
    const label = reduced ? "reduced" : "motion";
    const p = await b.page({ width: W, height: H, dpr: DPR, reduced });
    try {
      await p.goto(url);
      await p.waitFor("window.__ws && window.__ws.ready && window.__ws.frame > 30", 90000);
      const backend = await p.evaluate("window.__ws.backend");
      const a = await p.shot(join(outDir, `${label}-a.png`));
      const running = await over(p, 1500);
      const c = await p.shot(join(outDir, `${label}-b.png`));
      const diff = await changed(a, c);
      if (reduced) {
        expect("reduced-motion-frozen", diff === 0, { backend, changedPixels: diff, ...running });
      } else {
        expect("motion-alive", diff > 0.001 && running.frames > 10, { backend, changedPixels: diff, ...running });

        // Hidden tab.
        await p.evaluate(
          "Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange'))",
        );
        await sleep(200);
        const hidden = await over(p, 1000);
        await p.evaluate("delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange'))");
        const back = await over(p, 1000);
        expect("pauses-when-hidden", hidden.paused && hidden.frames === 0 && !back.paused && back.frames > 10, { hidden, back });

        // Canvas scrolled out of the viewport.
        await p.evaluate("document.getElementById('world').style.transform = 'translateY(300vh)'");
        await sleep(300);
        const off = await over(p, 1000);
        await p.evaluate("document.getElementById('world').style.transform = ''");
        await sleep(300);
        const on = await over(p, 1000);
        expect("pauses-off-screen", off.paused && off.frames === 0 && !on.paused && on.frames > 10, { off, on });
      }
    } finally {
      await p.close().catch(() => {});
    }
  }
} catch (e) {
  ok = false;
  results.error = String(e).slice(0, 400);
} finally {
  await b.close();
}
console.log(JSON.stringify({ url, viewport: [W, H, DPR], ok, results }, null, 2));
process.exit(ok ? 0 : 1);
