// GPU timings for Wanderseam's budget table.
//
//   GPU=1 is implied. W, H, DPR set the viewport (default 1440×900 at DPR 1);
//   Q adds query switches (e.g. Q='gl=2'); RUNS page loads (default 3), FRAMES per run.
//   node tools/bench.mjs http://127.0.0.1:5391/
//
// Each run is a fresh page with ?capture=1&perf=1, waits for __ws.ready, reads the
// 1-minute load average, then calls __ws.bench(FRAMES). On WebGPU every frame is rendered
// once with the GPU drained between passes (per-pass GPU timestamps) and once pipelined
// (frame wall time). On both backends each pass is then run 30 times between two GPU waits
// (amortized per-pass time); that is the per-pass method on WebGL2, whose timer queries
// don't time one pass in Chrome on a Mac (src/engine/perf.ts). The report is the median
// over runs of each run's medians, with every run's load average alongside, because other
// projects share this GPU.

import { execSync } from "node:child_process";
import { launch } from "./cdp.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:5391/";
const env = process.env;
const W = +(env.W ?? 1440);
const H = +(env.H ?? 900);
const DPR = +(env.DPR ?? 1);
const RUNS = +(env.RUNS ?? 3);
const FRAMES = +(env.FRAMES ?? 30);
const extra = env.Q ? `&${env.Q}` : "";
const url = `${base}${base.includes("?") ? "&" : "?"}capture=1&perf=1${extra}`;

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const load = () => execSync("uptime").toString().match(/load averages?: ([\d.]+)/)?.[1] ?? "?";

const runs = [];
const b = await launch({ gpu: true, headed: !!env.HEADED });
try {
  for (let i = 0; i < RUNS; i++) {
    const p = await b.page({ width: W, height: H, dpr: DPR });
    await p.goto(url);
    await p.waitFor("window.__ws && window.__ws.ready", 90000);
    const backend = await p.evaluate("window.__ws.backend");
    if (env.EXPECT && backend !== env.EXPECT) throw new Error(`expected ${env.EXPECT}, got ${backend}`);
    const l = load();
    const r = await p.evaluate(`window.__ws.bench(${FRAMES})`, 180000);
    runs.push({ load1: l, ...r });
    await p.close();
  }
} finally {
  await b.close();
}

const keys = Object.keys(runs[0].medians);
const med = {};
for (const k of keys) med[k] = +median(runs.map((r) => r.medians[k] ?? 0)).toFixed(3);
const out = {
  url,
  viewport: `${W}×${H} @${DPR}`,
  backend: runs[0].backend,
  timer: runs[0].timer,
  drawingBuffer: runs[0].drawingBuffer,
  scene: runs[0].scene,
  loads: runs.map((r) => r.load1),
  frameWall: +median(runs.map((r) => r.frameWall)).toFixed(3),
  frameAmortized: +median(runs.map((r) => r.frameAmortized)).toFixed(3),
  perRun: runs.map((r) => ({ load1: r.load1, frameWall: +r.frameWall.toFixed(3), frameAmortized: +r.frameAmortized.toFixed(3), ...Object.fromEntries(Object.entries(r.medians).map(([k, v]) => [k, +v.toFixed(3)])) })),
  median: med,
  amortized: Object.fromEntries(Object.keys(runs[0].amortized).map((k) => [k, +median(runs.map((r) => r.amortized[k] ?? 0)).toFixed(3)])),
};
console.log(JSON.stringify(out, null, 2));
