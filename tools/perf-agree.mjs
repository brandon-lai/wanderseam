// Shows whether the live ?perf=1 readout agrees with the bench (tools/bench.mjs).
//
//   GPU=1 is implied. W, H, DPR set the viewport (default 1440×900 at DPR 1); Q adds query
//   switches; RUNS rounds (default 3); SECS of live frames per reading (default 6);
//   MODE=live reads the running game instead of the frozen capture view.
//   node tools/perf-agree.mjs http://127.0.0.1:5391/
//
// Each round opens three fresh pages on the same view (?capture=1&perf=1, or with MODE=live
// ?perf=1 on the default seed), one at a time, and reads the 1-minute load average before each:
//   bench      __ws.bench(30): the GPU drained between passes, so no pass overlaps another;
//   sustain=1  the live overlay's per-pass times at 60 fps (exclusive), and the begin-to-end
//              sums the old overlay showed (inclusive);
//   sustain=3  the live overlay as ?perf=1 shows it by default: every frame drawn three
//              times, which holds the GPU's clock up, reported per draw.
// The report gives the median over rounds of each reading's per-pass medians, and every
// round's values, so the run-to-run spread is visible beside the differences.

import { execSync } from "node:child_process";
import { launch } from "./cdp.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:5391/";
const env = process.env;
const W = +(env.W ?? 1440);
const H = +(env.H ?? 900);
const DPR = +(env.DPR ?? 1);
const RUNS = +(env.RUNS ?? 3);
const SECS = +(env.SECS ?? 6);
const extra = env.Q ? `&${env.Q}` : "";
const mode = env.MODE === "live" ? "seed=20251204&perf=1" : "capture=1&perf=1";
const url = (q) => `${base}${base.includes("?") ? "&" : "?"}${mode}${extra}${q}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (xs) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const load = () => execSync("uptime").toString().match(/load averages?: ([\d.]+)/)?.[1] ?? "?";
const lines = (t) => {
  const g = { scene: 0, sky: 0, post: 0, total: 0 };
  for (const [k, v] of Object.entries(t)) {
    if (k === "world" || k === "flowers:cull" || k === "shadow") g.scene += v;
    else if (k === "sky") g.sky += v;
    else if (k.startsWith("post:")) g.post += v;
    else continue;
    g.total += v;
  }
  return g;
};

async function liveReading(b, sustain) {
  const p = await b.page({ width: W, height: H, dpr: DPR });
  try {
    await p.goto(url(`&sustain=${sustain}`));
    await p.waitFor("window.__ws && window.__ws.ready", 90000);
    await sleep(3000);
    await p.evaluate("window.__ws.perfFrames(), 0");
    const l = load();
    await sleep(SECS * 1000);
    const frames = await p.evaluate("window.__ws.perfFrames()");
    const overlay = await p.evaluate("document.querySelector('pre.perf')?.textContent ?? ''");
    const labels = [...new Set(frames.flatMap((f) => Object.keys(f.passes)))];
    const pick = (field) => Object.fromEntries(labels.map((k) => [k, median(frames.map((f) => f[field][k] ?? 0))]));
    return { load1: l, frames: frames.length, exclusive: pick("passes"), inclusive: pick("inclusive"), busy: median(frames.map((f) => f.busy)), overlay };
  } finally {
    await p.close();
  }
}

async function benchReading(b) {
  const p = await b.page({ width: W, height: H, dpr: DPR });
  try {
    await p.goto(url(""));
    await p.waitFor("window.__ws && window.__ws.ready", 90000);
    const l = load();
    const r = await p.evaluate("window.__ws.bench(30)", 180000);
    const passes = Object.fromEntries(Object.entries(r.medians).filter(([k]) => !["scene", "sky", "post", "total"].includes(k) || k === "sky"));
    return { load1: l, backend: r.backend, timer: r.timer, drawingBuffer: r.drawingBuffer, passes };
  } finally {
    await p.close();
  }
}

const rounds = [];
const b = await launch({ gpu: true, headed: !!env.HEADED });
try {
  for (let i = 0; i < RUNS; i++) {
    const bench = await benchReading(b);
    if (bench.timer !== "timestamp-query") throw new Error("perf-agree needs WebGPU timestamp queries");
    const s1 = await liveReading(b, 1);
    const s3 = await liveReading(b, 3);
    rounds.push({ bench, s1, s3 });
  }
} finally {
  await b.close();
}

const kinds = {
  "old overlay (inclusive, sustain 1)": (r) => r.s1.inclusive,
  "live, sustain 1": (r) => r.s1.exclusive,
  "live, sustain 3 (per draw)": (r) => r.s3.exclusive,
  "bench.mjs": (r) => r.bench.passes,
};
const labels = [...new Set(rounds.flatMap((r) => Object.keys(r.bench.passes)))];
const rows = [...labels, "terrain+foliage+flowers", "sky line", "post line", "total"];
const value = (t, row) => {
  const g = lines(t);
  if (row === "terrain+foliage+flowers") return g.scene;
  if (row === "sky line") return g.sky;
  if (row === "post line") return g.post;
  if (row === "total") return g.total;
  return t[row] ?? 0;
};
const table = {};
for (const row of rows) {
  table[row] = {};
  for (const [name, get] of Object.entries(kinds)) {
    const per = rounds.map((r) => value(get(r), row));
    table[row][name] = { median: +median(per).toFixed(3), perRound: per.map((v) => +v.toFixed(3)) };
  }
}

const fmt = (c) => `${c.median.toFixed(3)} (${c.perRound.map((v) => v.toFixed(2)).join(", ")})`;
const md = [
  `| Pass | ${Object.keys(kinds).join(" | ")} | sustain 3 − bench |`,
  `| --- | ${Object.keys(kinds).map(() => "---").join(" | ")} | --- |`,
  ...rows.map((row) => {
    const c = table[row];
    const d = c["live, sustain 3 (per draw)"].median - c["bench.mjs"].median;
    return `| ${row} | ${Object.keys(kinds).map((k) => fmt(c[k])).join(" | ")} | ${d >= 0 ? "+" : ""}${d.toFixed(3)} |`;
  }),
].join("\n");

console.log(
  JSON.stringify(
    {
      url: url(""),
      viewport: `${W}×${H} @${DPR}`,
      backend: rounds[0].bench.backend,
      drawingBuffer: rounds[0].bench.drawingBuffer,
      loads: rounds.map((r) => ({ bench: r.bench.load1, sustain1: r.s1.load1, sustain3: r.s3.load1 })),
      liveFrames: rounds.map((r) => ({ sustain1: r.s1.frames, sustain3: r.s3.frames })),
      busy: rounds.map((r) => ({ sustain1: +r.s1.busy.toFixed(3), sustain3: +r.s3.busy.toFixed(3) })),
      overlay: { sustain1: rounds[0].s1.overlay, sustain3: rounds[0].s3.overlay },
      table,
    },
    null,
    2,
  ),
);
console.log("\n" + md);
