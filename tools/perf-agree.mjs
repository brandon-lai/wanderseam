// Shows whether the live ?perf=1 readout agrees with the bench (tools/bench.mjs).
//
//   GPU=1 is implied. W, H, DPR set the viewport (default 1440×900 at DPR 1); Q adds query
//   switches; RUNS rounds (default 3); SECS of live frames per reading (default 6);
//   HELD draws per frame for the held-clock reading (default 3, the step-D table);
//   MODE=live reads the running game instead of the frozen capture view;
//   MODE=walk reads it while walking (below), WALK seconds of walking (default 30).
//   node tools/perf-agree.mjs http://127.0.0.1:5391/
//
// Each round opens three fresh pages on the same view (?capture=1&perf=1, or with MODE=live
// ?perf=1 on the default seed), one at a time, and reads the 1-minute load average before each:
//   bench      __ws.bench(30): the GPU drained between passes, so no pass overlaps another;
//   sustain=1  the live overlay's per-pass times at 60 fps (exclusive), and the begin-to-end
//              sums the old overlay showed (inclusive);
//   sustain=N  the live overlay with every frame drawn HELD times, which holds the GPU's
//              clock up, reported per draw.
// The report gives the median over rounds of each reading's per-pass medians, and every
// round's values, so the run-to-run spread is visible beside the differences.
//
// MODE=walk: each round opens one fresh page per draw count (3, then 6) on the default seed.
// The pilot walks toward the farthest point of interest; the live timeline is read over the
// last SECS of WALK seconds of walking, then over SECS standing where it stopped, and then
// __ws.bench(30) times the same stopping pose. Post passes cost the same at any pose, so they
// show the clock directly; the world pass is compared with the bench at the stopping pose. The
// last row compares whole frames: the live GPU busy time per draw against the bench's whole
// frame run 30 times between two GPU waits. A pass that overlaps its neighbour in a pipelined
// frame (the shadow casters, the flower cull) reads less live than in the bench, which drains
// the GPU before each pass; the whole frame shows whether the live passes add up to its cost.

import { execSync } from "node:child_process";
import { launch } from "./cdp.mjs";
import { waitPlay } from "./play-lib.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:5391/";
const env = process.env;
const W = +(env.W ?? 1440);
const H = +(env.H ?? 900);
const DPR = +(env.DPR ?? 1);
const RUNS = +(env.RUNS ?? 3);
const SECS = +(env.SECS ?? 6);
const HELD = +(env.HELD ?? 3);
const WALK = +(env.WALK ?? 30);
const extra = env.Q ? `&${env.Q}` : "";
const mode = env.MODE === "live" || env.MODE === "walk" ? "seed=20251204&perf=1" : "capture=1&perf=1";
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

const FRAME = "whole frame (live: busy per draw; bench: frame amortized)";

const frameMedians = (frames) => {
  const labels = [...new Set(frames.flatMap((f) => Object.keys(f.passes)))];
  return Object.fromEntries(labels.map((k) => [k, median(frames.map((f) => f.passes[k] ?? 0))]));
};

/** MODE=walk: one page at `sustain` draws a frame; walking, then standing, then the bench. */
async function walkReading(b, sustain) {
  const p = await b.page({ width: W, height: H, dpr: DPR });
  try {
    await p.goto(url(`&sustain=${sustain}`));
    await waitPlay(p);
    const l0 = load();
    const goal = await p.evaluate(`(() => { const pl = window.__ws.play; const a = pl.state().feet; const far = pl.pois().map((q) => q.at ?? q.centre ?? q.pos ?? q).map((q) => Array.isArray(q) ? q : [q.x, q.y, q.z]).sort((u, v) => Math.hypot(v[0] - a[0], v[2] - a[2]) - Math.hypot(u[0] - a[0], u[2] - a[2]))[0]; pl.walkTo(far[0], far[2], { timeoutMs: ${(WALK + 20) * 1000} }); return far; })()`);
    await sleep((WALK - SECS) * 1000);
    await p.evaluate("window.__ws.perfFrames(), 0");
    await sleep(SECS * 1000);
    const walking = await p.evaluate("window.__ws.perfFrames()");
    const speed = await p.evaluate("window.__ws.play.state().speed");
    await p.evaluate("window.__ws.play.stop(), window.__ws.play.release(), 0");
    await sleep(2000);
    await p.evaluate("window.__ws.perfFrames(), 0");
    await sleep(SECS * 1000);
    const standing = await p.evaluate("window.__ws.perfFrames()");
    const l1 = load();
    const r = await p.evaluate("window.__ws.bench(30)", 180000);
    const bench = Object.fromEntries(Object.entries(r.medians).filter(([k]) => !["scene", "post", "total"].includes(k)));
    // FRAME: the whole frame's GPU time. Live, the busy time per draw (the sum of the exclusive
    // times); in the bench, the whole frame run 30 times between two GPU waits.
    const busy = (fs) => median(fs.map((f) => f.busy));
    return {
      sustain,
      load1: [l0, l1],
      goal,
      speedWhileWalking: speed,
      frames: { walking: walking.length, standing: standing.length },
      walking: { ...frameMedians(walking), [FRAME]: busy(walking) },
      standing: { ...frameMedians(standing), [FRAME]: busy(standing) },
      bench: { ...bench, [FRAME]: r.frameAmortized },
      timer: r.timer,
    };
  } finally {
    await p.close();
  }
}

if (env.MODE === "walk") {
  const rounds = [];
  const b = await launch({ gpu: true, headed: !!env.HEADED });
  try {
    for (let i = 0; i < RUNS; i++) rounds.push({ s3: await walkReading(b, 3), s6: await walkReading(b, 6) });
  } finally {
    await b.close();
  }
  if (rounds.some((r) => r.s3.timer !== "timestamp-query")) throw new Error("perf-agree needs WebGPU timestamp queries");
  const cols = [
    ["sustain 3, walking", (r) => r.s3.walking],
    ["sustain 3, standing after", (r) => r.s3.standing],
    ["bench at that pose", (r) => r.s3.bench],
    ["sustain 6, walking", (r) => r.s6.walking],
    ["sustain 6, standing after", (r) => r.s6.standing],
    ["bench at that pose ", (r) => r.s6.bench],
  ];
  const labels = [...new Set(rounds.flatMap((r) => Object.keys(r.s6.bench)))].filter((k) => k !== FRAME);
  const rows = [...labels, "terrain+foliage+flowers", "sky line", "post line", "total", FRAME];
  const value = (t, row) => {
    const g = lines(t);
    return row === "terrain+foliage+flowers" ? g.scene : row === "sky line" ? g.sky : row === "post line" ? g.post : row === "total" ? g.total : (t[row] ?? 0);
  };
  const table = {};
  for (const row of rows) {
    table[row] = {};
    for (const [name, get] of cols) {
      const per = rounds.map((r) => value(get(r), row));
      table[row][name.trim()] = { median: +median(per).toFixed(3), perRound: per.map((v) => +v.toFixed(3)) };
    }
  }
  const fmt = (c) => `${c.median.toFixed(3)} (${c.perRound.map((v) => v.toFixed(2)).join(", ")})`;
  const diff = (row, a, b2) => {
    const d = table[row][a].median - table[row][b2].median;
    return `${d >= 0 ? "+" : ""}${d.toFixed(3)}`;
  };
  const md = [
    `| Pass | ${cols.map(([n]) => n.trim()).join(" | ")} | 3 standing − bench | 6 standing − bench |`,
    `| --- | ${cols.map(() => "---").join(" | ")} | --- | --- |`,
    ...rows.map((row) => `| ${row} | ${cols.map(([n]) => fmt(table[row][n.trim()])).join(" | ")} | ${diff(row, "sustain 3, standing after", "bench at that pose")} | ${diff(row, "sustain 6, standing after", "bench at that pose")} |`),
  ].join("\n");
  console.log(JSON.stringify({ url: url(""), viewport: `${W}×${H} @${DPR}`, walkSeconds: WALK, readSeconds: SECS, rounds: rounds.map((r) => ({ s3: { load1: r.s3.load1, frames: r.s3.frames, goal: r.s3.goal, speed: r.s3.speedWhileWalking }, s6: { load1: r.s6.load1, frames: r.s6.frames, goal: r.s6.goal, speed: r.s6.speedWhileWalking } })), table }, null, 2));
  console.log("\n" + md);
  process.exit(0);
}

const rounds = [];
const b = await launch({ gpu: true, headed: !!env.HEADED });
try {
  for (let i = 0; i < RUNS; i++) {
    const bench = await benchReading(b);
    if (bench.timer !== "timestamp-query") throw new Error("perf-agree needs WebGPU timestamp queries");
    const s1 = await liveReading(b, 1);
    const s3 = await liveReading(b, HELD);
    rounds.push({ bench, s1, s3 });
  }
} finally {
  await b.close();
}

const kinds = {
  "old overlay (inclusive, sustain 1)": (r) => r.s1.inclusive,
  "live, sustain 1": (r) => r.s1.exclusive,
  [`live, sustain ${HELD} (per draw)`]: (r) => r.s3.exclusive,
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
  `| Pass | ${Object.keys(kinds).join(" | ")} | sustain ${HELD} − bench |`,
  `| --- | ${Object.keys(kinds).map(() => "---").join(" | ")} | --- |`,
  ...rows.map((row) => {
    const c = table[row];
    const d = c[`live, sustain ${HELD} (per draw)`].median - c["bench.mjs"].median;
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
