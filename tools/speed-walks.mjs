#!/usr/bin/env node
// Phase 1 speed, measured while walking: the gate's three seeds, each walked for 10 minutes
// (tools/walk.mjs, the gate's own itinerary) on WebGPU and on WebGL2, at DPR 1 and DPR 2,
// one walk at a time, with the load average recorded through each.
//
//   node tools/speed-walks.mjs --out=DIR [--url=http://localhost:5392/] [--seeds=a,b,c]
//        [--configs=gpu1,gpu2,gl1,gl2] [--minutes=10] [--report]
//
// For each config and seed:
//  - a frame walk (no ?perf): frame time, dropped frames (over 25 ms), and the main thread's
//    simulation, physics and logic per frame, as a player gets them;
//  - on WebGPU, a perf walk (?perf=1&sustain=6): every frame's pass timeline, each pass's
//    exclusive GPU time per draw with the GPU saturated so it holds its full clock
//    (docs/gates/phase-1/perf-overlay.md);
//  - on WebGL2, which has no per-pass timer on ANGLE over Metal: 24 camera poses taken
//    from the frame walk at even times, each timed with the fence-amortized bench
//    (window.__ws.bench) that tools/bench.mjs uses.
// A walk that already has its summary.json is kept, so a stopped run resumes. --report only
// rebuilds DIR/speed.json and DIR/speed.md from what is there. Each table cell is the median
// over the seeds' walks, with each walk's own value after it.

import { spawn, execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { openBrowser, hook, waitPlay, loadavg, gitSha, gameUrl, sleep, r3, percentile, median } from "./play-lib.mjs";

const arg = (name, dflt) => {
  const a = process.argv.find((s) => s === `--${name}` || s.startsWith(`--${name}=`));
  if (!a) return dflt;
  return a.includes("=") ? a.slice(a.indexOf("=") + 1) : true;
};
const out = arg("out");
if (!out) {
  console.error("usage: node tools/speed-walks.mjs --out=DIR [--url=…] [--seeds=a,b,c] [--configs=gpu1,gpu2,gl1,gl2] [--minutes=10] [--report]");
  process.exit(2);
}
const root = resolve(import.meta.dirname, "..");
const base = arg("url", "http://localhost:5392/");
const minutes = Number(arg("minutes", 10));
const seeds = String(arg("seeds", "")).split(",").filter(Boolean).map(Number);
if (!seeds.length) {
  const drawn = JSON.parse(readFileSync(join(root, "docs/gates/phase-1/seeds.json"), "utf8"));
  seeds.push(...drawn.seeds);
}
const CONFIGS = {
  gpu1: { label: "WebGPU, DPR 1", gl: null, dpr: 1 },
  gpu2: { label: "WebGPU, DPR 2", gl: null, dpr: 2 },
  gl1: { label: "WebGL2, DPR 1", gl: 2, dpr: 1 },
  gl2: { label: "WebGL2, DPR 2", gl: 2, dpr: 2 },
};
const configs = String(arg("configs", "gpu1,gpu2,gl1,gl2")).split(",");
const reportOnly = !!arg("report", false);
const POSES = 24;
const BENCH_FRAMES = 12;

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
mkdirSync(out, { recursive: true });

const runWalk = (args, logFile) =>
  new Promise((ok, fail) => {
    const child = spawn(process.execPath, [join(root, "tools/walk.mjs"), ...args], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    const lines = [];
    const take = (b) => {
      for (const l of b.toString().split("\n")) if (l.trim()) lines.push(l);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("close", (code) => {
      writeFileSync(logFile, lines.join("\n") + "\n");
      if (code === 0) ok();
      else fail(new Error(`walk.mjs ${args.join(" ")} exited ${code}: ${lines.slice(-3).join(" | ")}`));
    });
  });

/** WebGL2's per-pass times: the frame walk's camera at POSES even times, each benched. */
async function sampleGl(seed, cfg, walkDir, file) {
  const rows = readFileSync(join(walkDir, "trace.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((r) => Number.isFinite(r[7]) && Number.isFinite(r[10]));
  const t0 = rows[0][0];
  const t1 = rows[rows.length - 1][0];
  const picks = [];
  for (let i = 0; i < POSES; i++) {
    const t = t0 + ((i + 0.5) / POSES) * (t1 - t0);
    picks.push(rows.reduce((a, r) => (Math.abs(r[0] - t) < Math.abs(a[0] - t) ? r : a)));
  }
  const b = await openBrowser();
  const result = { seed, gl: cfg.gl, dpr: cfg.dpr, sha: gitSha(), load: [loadavg()], poses: [] };
  try {
    const page = await b.page({ width: 1440, height: 900, dpr: cfg.dpr });
    await page.goto(gameUrl(base, { seed, gl: String(cfg.gl) }));
    await waitPlay(page);
    const H = hook(page);
    result.backend = await page.evaluate("window.__ws.backend");
    if (result.backend !== "WebGL2") throw new Error(`wanted WebGL2, got ${result.backend}`);
    for (const r of picks) {
      const eye = [r[7], r[8], r[9]];
      const feet = [r[10], r[11], r[12]];
      const pitch = (r[4] * Math.PI) / 180;
      let dx = feet[0] - eye[0];
      let dz = feet[2] - eye[2];
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const target = [eye[0] + dx * Math.cos(pitch) * 10, eye[1] + Math.sin(pitch) * 10, eye[2] + dz * Math.cos(pitch) * 10];
      await H(`p.place(${feet[0]}, ${feet[2]}, ${r3((Math.atan2(dz, dx) * 180) / Math.PI)})`);
      await H(`p.pose(${JSON.stringify({ eye, target, fov: r[5] })})`);
      await sleep(250);
      const bench = JSON.parse(await page.evaluate(`window.__ws.bench(${BENCH_FRAMES}).then(JSON.stringify)`, 120000));
      result.poses.push({ t: r3((r[0] - t0) / 1000), eye, feet, pitchDeg: r[4], timer: bench.timer, amortized: bench.amortized, frameAmortized: bench.frameAmortized, drawingBuffer: bench.drawingBuffer });
    }
    await H("p.pose(null)");
  } finally {
    await b.close();
  }
  result.load.push(loadavg());
  writeFileSync(file, JSON.stringify(result, null, 1));
}

async function measure() {
  for (const key of configs) {
    const cfg = CONFIGS[key];
    for (const seed of seeds) {
      const dir = join(out, key, String(seed));
      const common = [`--seed=${seed}`, `--url=${base}`, `--dpr=${cfg.dpr}`, `--minutes=${minutes}`, ...(cfg.gl ? [`--gl=${cfg.gl}`] : [])];
      if (!existsSync(join(dir, "frame/summary.json"))) {
        log(key, seed, "frame walk, load", loadavg().join(" "));
        await runWalk([...common, `--out=${join(dir, "frame")}`], join(dir, "frame.log"));
      }
      if (!cfg.gl && !existsSync(join(dir, "perf/summary.json"))) {
        log(key, seed, "perf walk, load", loadavg().join(" "));
        await runWalk([...common, "--perf", "--sustain=6", `--out=${join(dir, "perf")}`], join(dir, "perf.log"));
      }
      if (cfg.gl && !existsSync(join(dir, "passes.json"))) {
        log(key, seed, "pass sampling, load", loadavg().join(" "));
        await sampleGl(seed, cfg, join(dir, "frame"), join(dir, "passes.json"));
      }
    }
  }
}

// ---- The tables ----

const GROUP = (k) => (k === "world" || k === "flowers:cull" || k === "shadow" ? "scene" : k === "sky" ? "sky" : k.startsWith("post:") ? "post" : "other");
const BUDGET = { scene: 6, sky: 2, post: 3 };
const M1_AIR = 2.7; // the GPU ratio, Phase 0 (docs/gates/phase-0.md)
// The CPU ratio for the main thread's simulation: Geekbench 7 single-core, Mac Benchmark
// Chart (browser.geekbench.com/mac-benchmarks, read 5 Dec 2026): MacBook Pro 14-inch Nov 2023,
// M3 Pro 11-core (this Mac) 2804; MacBook Air Late 2020, M1 2165. 2804 / 2165 = 1.30.
const M1_AIR_CPU = 1.3;
const SIM_BUDGET = 1;

function walkStats(dir) {
  const s = JSON.parse(readFileSync(join(dir, "summary.json"), "utf8"));
  const loads = s.load.map((l) => l.load[0]);
  return { s, load: { min: r3(Math.min(...loads)), median: r3(median(loads)), max: r3(Math.max(...loads)) } };
}

function perfStats(dir) {
  const per = {};
  const lines = { scene: [], sky: [], post: [], total: [], frame: [] };
  const frames = [];
  for (const l of readFileSync(join(dir, "perf.jsonl"), "utf8").split("\n")) {
    if (!l) continue;
    const f = JSON.parse(l);
    // The first frame after load is drawn whole, before the pass split exists, and is
    // reported as one "render" entry. It is a warm-up, not a pass, so it stays out.
    if (!("world" in f.passes)) continue;
    frames.push(f.frame);
    const g = { scene: 0, sky: 0, post: 0, other: 0 };
    for (const [k, v] of Object.entries(f.passes)) {
      (per[k] ??= []).push(v);
      g[GROUP(k)] += v;
    }
    lines.scene.push(g.scene);
    lines.sky.push(g.sky);
    lines.post.push(g.post);
    lines.total.push(g.scene + g.sky + g.post + g.other);
    lines.frame.push(f.busy);
  }
  const pack = (xs) => ({ n: xs.length, median: r3(median(xs)), p95: r3(percentile(xs, 95)) });
  return {
    passes: Object.fromEntries(Object.entries(per).map(([k, xs]) => [k, pack(xs)])),
    lines: Object.fromEntries(Object.entries(lines).map(([k, xs]) => [k, pack(xs)])),
    slow: slowSteps(dir, frames, lines.scene),
  };
}

// Where a perf walk's slowest scene frames fall. The perf rows carry the renderer's frame
// number and the walk's trace has one row per frame from the moment it starts recording, so
// the two line up at a constant offset (the frames drawn before recording began); the
// trace's clock then places each frame in an itinerary step.
function slowSteps(dir, frames, scene) {
  const trace = readFileSync(join(dir, "trace.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)[0]);
  const actions = JSON.parse(readFileSync(join(dir, "actions.json"), "utf8")).filter((a) => a.end > a.at);
  const offset = frames.at(-1) - (trace.length - 1);
  const cut = percentile(scene, 95);
  const steps = {};
  frames.forEach((fr, i) => {
    const ti = fr - offset;
    if (ti < 0 || ti >= trace.length) return;
    const t = (trace[ti] - trace[0]) / 1000;
    const name = actions.find((a) => t >= a.at && t < a.end)?.name ?? "between";
    const s = (steps[name] ??= { frames: 0, slow: 0 });
    s.frames++;
    if (scene[i] >= cut) s.slow++;
  });
  return { cut: r3(cut), offset, steps };
}

function glStats(file) {
  const r = JSON.parse(readFileSync(file, "utf8"));
  const per = {};
  const lines = { scene: [], sky: [], post: [], total: [], frame: [] };
  for (const p of r.poses) {
    const g = { scene: 0, sky: 0, post: 0, other: 0 };
    for (const [k, v] of Object.entries(p.amortized)) {
      (per[k] ??= []).push(v);
      g[GROUP(k)] += v;
    }
    lines.scene.push(g.scene);
    lines.sky.push(g.sky);
    lines.post.push(g.post);
    lines.total.push(g.scene + g.sky + g.post + g.other);
    lines.frame.push(p.frameAmortized);
  }
  const pack = (xs) => ({ n: xs.length, median: r3(median(xs)), p95: r3(percentile(xs, 95)) });
  // Each pass is timed alone, so a line's high poses may be the timing rather than the frame:
  // check each line against the whole frame, timed at the same pose.
  const corr = (a, b) => {
    const ma = a.reduce((x, y) => x + y, 0) / a.length;
    const mb = b.reduce((x, y) => x + y, 0) / b.length;
    let n = 0, da = 0, db = 0;
    for (let i = 0; i < a.length; i++) {
      n += (a[i] - ma) * (b[i] - mb);
      da += (a[i] - ma) ** 2;
      db += (b[i] - mb) ** 2;
    }
    return r3(n / Math.sqrt(da * db));
  };
  const topPost = lines.post.map((v, i) => [v, lines.frame[i]]).sort((a, b) => b[0] - a[0]).slice(0, 2).map(([post, frame]) => ({ post: r3(post), frame: r3(frame) }));
  const check = { rScene: corr(lines.scene, lines.frame), rPost: corr(lines.post, lines.frame), topPost, frameMedian: r3(median(lines.frame)) };
  return { load: r.load, passes: Object.fromEntries(Object.entries(per).map(([k, xs]) => [k, pack(xs)])), lines: Object.fromEntries(Object.entries(lines).map(([k, xs]) => [k, pack(xs)])), check };
}

const f2 = (v) => (Number.isFinite(v) ? v.toFixed(2) : "–");
const cell = (vals) => `${f2(median(vals))} (${vals.map(f2).join(", ")})`;

// Which build the walks ran on. Each walk records the checkout's HEAD when it started; the
// served bundle comes from dist/, so name it and check that no commit in between touched
// anything but tools/ and docs.
function buildNote(walks) {
  const shas = [...new Set(walks.map((w) => w.sha).filter(Boolean))];
  const git = (...a) => execFileSync("git", a, { cwd: root }).toString().trim();
  const when = (sha) => Number(git("log", "-1", "--format=%ct", sha));
  shas.sort((a, b) => when(a) - when(b));
  const started = walks.map((w) => w.startedAt).filter(Boolean).sort();
  let bundle = "?", built = "?";
  try {
    bundle = readFileSync(join(root, "dist/index.html"), "utf8").match(/main-[\w-]+\.js/)?.[0] ?? "?";
    built = statSync(join(root, "dist/index.html")).mtime.toISOString().slice(0, 19) + "Z";
  } catch {}
  let between = "";
  if (shas.length > 1) {
    const other = git("diff", "--name-only", shas[0], shas.at(-1))
      .split("\n")
      .filter((f) => f && !f.startsWith("tools/") && !f.startsWith("docs/") && !/^[^/]+\.md$/.test(f));
    between = other.length ? ` The commits between them also changed ${other.join(", ")}.` : ` The commits between them changed only tools and docs.`;
  }
  return `Build: every walk loaded ${bundle} from dist/ (built ${built}; the first walk started ${started[0] ? started[0].slice(0, 19) + "Z" : "?"}). Each walk records the checkout's HEAD when it started: ${shas.join(", ")}.${between}`;
}

function report() {
  const data = { generated: new Date().toISOString(), base, seeds, minutes, configs: {} };
  const md = [];
  md.push(`# Speed while walking`, ``);
  md.push(`Seeds ${seeds.join(", ")}; one ${minutes}-minute walk per seed and config (tools/walk.mjs's gate itinerary), at 1440×900. Each cell is the median over the seeds' walks, then each walk's value in seed order. Times in ms.`, ``);
  const frameRows = [];
  const passTables = [];
  const recorded = [];
  for (const key of configs) {
    const cfg = CONFIGS[key];
    const walks = [];
    for (const seed of seeds) {
      const dir = join(out, key, String(seed));
      if (!existsSync(join(dir, "frame/summary.json"))) continue;
      const fw = walkStats(join(dir, "frame"));
      const w = { seed, frame: fw };
      if (!cfg.gl && existsSync(join(dir, "perf/summary.json"))) w.perf = { ...walkStats(join(dir, "perf")), ...perfStats(join(dir, "perf")) };
      if (cfg.gl && existsSync(join(dir, "passes.json"))) w.passes = glStats(join(dir, "passes.json"));
      walks.push(w);
    }
    if (!walks.length) continue;
    const S = walks.map((w) => w.frame.s);
    for (const w of walks) {
      recorded.push(w.frame.s, ...(w.perf ? [w.perf.s] : []));
      if (w.passes) recorded.push({ sha: JSON.parse(readFileSync(join(out, key, String(w.seed), "passes.json"), "utf8")).sha });
    }
    data.configs[key] = {
      ...cfg,
      walks: walks.map((w) => ({
        seed: w.seed,
        sha: w.frame.s.sha,
        backend: w.frame.s.backend,
        seconds: w.frame.s.seconds,
        frames: w.frame.s.frames,
        frameMs: w.frame.s.frameMs,
        simMs: w.frame.s.simMs,
        load: w.frame.load,
        genMs: w.frame.s.genMs,
        handover: w.frame.s.handover && {
          longestTaskMs: w.frame.s.handover.longestTaskMs,
          worldToPlayMs: w.frame.s.handover.worldToPlayMs,
          physicsMs: w.frame.s.handover.physicsMs,
          longestPhysicsJobMs: w.frame.s.handover.physics?.longestJobMs,
          mainMs: w.frame.s.handover.mainMs,
        },
        checks: w.frame.s.checks?.total,
        perf: w.perf && { seconds: w.perf.s.seconds, frames: w.perf.s.perfFrames, load: w.perf.load, passes: w.perf.passes, lines: w.perf.lines },
        glPasses: w.passes,
      })),
    };
    const dropped = S.map((s) => (100 * s.frameMs.dropped) / s.frames);
    frameRows.push(
      `| ${cfg.label} | ${cell(S.map((s) => s.frameMs.median))} | ${cell(S.map((s) => s.frameMs.p95))} | ${cell(S.map((s) => s.frameMs.dropped))} | ${cell(dropped)} | ${cell(S.map((s) => s.simMs.median))} | ${cell(S.map((s) => s.simMs.p95))} | ${walks.map((w) => `${w.frame.load.min}–${w.frame.load.max}`).join(", ")} |`,
    );
    const src = cfg.gl ? walks.map((w) => w.passes).filter(Boolean) : walks.map((w) => w.perf).filter(Boolean);
    if (src.length) {
      const names = [...new Set(src.flatMap((x) => Object.keys(x.passes)))];
      const t = [];
      t.push(`### ${cfg.label}: GPU time per pass${cfg.gl ? ` (fence-amortized bench at ${POSES} poses from each walk)` : " (live timeline, ?perf=1&sustain=6, per draw)"}`, ``);
      if (!cfg.gl) t.push(`Load averages (1-minute) through the perf walks: ${walks.filter((w) => w.perf).map((w) => `${w.perf.load.min}–${w.perf.load.max}`).join(", ")}.`, ``);
      else
        t.push(
          `Load averages (1-minute) at the start and end of each sampling: ${walks.filter((w) => w.passes).map((w) => w.passes.load.map((l) => l[0]).join("–")).join(", ")}.`,
          ``,
          `WebGL2 has no GPU timestamps here, so each time is wall time per repeat between GPU waits: the larger of the GPU's work and the command encoding in Chrome's GPU process. That bounds the GPU's time from above.`,
          ``,
        );
      t.push(`| Pass | Median | p95 |`, `| --- | --- | --- |`);
      for (const n of names) t.push(`| ${n} | ${cell(src.map((x) => x.passes[n]?.median))} | ${cell(src.map((x) => x.passes[n]?.p95))} |`);
      for (const [k, label] of [
        ["scene", "**Terrain, foliage and flowers** (shadow, world, flowers:cull)"],
        ["sky", "**Water and sky**"],
        ["post", "**Post**"],
        ["total", cfg.gl ? "**All passes** (each timed alone, so each also pays its own store and flush)" : "**All passes** (the GPU's busy time per draw)"],
        // On WebGPU the busy time is the sum of the exclusive pass times by construction, so
        // a whole-frame row would repeat the line above. WebGL2 times the frame separately.
        ...(cfg.gl ? [["frame", "**Whole frame** (fence-amortized, the frame run 30 times between GPU waits)"]] : []),
      ]) {
        const med = median(src.map((x) => x.lines[k].median));
        const p95 = median(src.map((x) => x.lines[k].p95));
        const budget = BUDGET[k] ? `; ×${M1_AIR} for an M1 Air: ${f2(med * M1_AIR)} median, ${f2(p95 * M1_AIR)} p95, budget ${BUDGET[k]}` : "";
        t.push(`| ${label} | ${cell(src.map((x) => x.lines[k].median))} | ${cell(src.map((x) => x.lines[k].p95))}${budget} |`);
      }
      const checks = cfg.gl ? src.map((x) => x.check).filter(Boolean) : [];
      if (checks.length)
        t.push(
          ``,
          `Does a line's spread show in the whole frame? Across each walk's ${POSES} poses, the correlation of the line with the whole frame timed at the same pose: terrain, foliage and flowers r = ${checks.map((c) => f2(c.rScene)).join(", ")}; post r = ${checks.map((c) => f2(c.rPost)).join(", ")}. At the two poses where post is highest in each walk (post ms, whole frame ms): ${checks.map((c) => c.topPost.map((p) => `${f2(p.post)}, ${f2(p.frame)}`).join(" and ") + ` (the walk's median frame ${f2(c.frameMedian)})`).join("; ")}.`,
        );
      const slow = !cfg.gl && walks.map((w) => w.perf?.slow).filter(Boolean);
      if (slow?.length) {
        const by = {};
        for (const x of slow)
          for (const [name, v] of Object.entries(x.steps)) {
            const step = name.startsWith("poi:") && !/lone-tree|boulder/.test(name) ? "poi (other)" : name.replace(/-\d+$/, "");
            const b = (by[step] ??= { frames: 0, slow: 0 });
            b.frames += v.frames;
            b.slow += v.slow;
          }
        const total = Object.values(by).reduce((a, b) => a + b.slow, 0);
        const rows = Object.entries(by).sort((a, b) => b[1].slow / b[1].frames - a[1].slow / a[1].frames);
        t.push(
          ``,
          `Where each walk's slowest 5% of frames on the terrain, foliage and flowers line fall (cut at ${slow.map((x) => f2(x.cut)).join(", ")} ms), by itinerary step over the ${slow.length} walk${slow.length === 1 ? "" : "s"}: the step's share of its own frames in the slowest 5%, and its share of all of them.`,
          ``,
          `| Step | Frames | In the slowest 5% | Share of the slowest |`,
          `| --- | --- | --- | --- |`,
          ...rows.map(([name, b]) => `| ${name} | ${b.frames} | ${((100 * b.slow) / b.frames).toFixed(1)}% | ${((100 * b.slow) / total).toFixed(1)}% |`),
        );
      }
      t.push(``);
      passTables.push(...t);
    }
  }
  md.push(`## Frame time and the main thread`, ``);
  md.push(`Dropped frames are frames over 25 ms. "Sim" is the main thread's simulation, physics and logic per frame (the hook's sim ms). Load is each frame walk's 1-minute load average, lowest to highest.`, ``);
  md.push(`| Config | Frame median | Frame p95 | Dropped | Dropped % | Sim median | Sim p95 | Load (min–max) |`, `| --- | --- | --- | --- | --- | --- | --- | --- |`, ...frameRows, ``);
  const sims = Object.values(data.configs).flatMap((c) => c.walks.map((w) => w.simMs));
  if (sims.length) {
    const sMed = median(sims.map((s) => s.median));
    const sP95 = median(sims.map((s) => s.p95));
    md.push(
      `On an M1 Air the simulation would take ×${M1_AIR_CPU} (Geekbench 7 single-core, this Mac's M3 Pro 2804 against the M1 Air's 2165, from the Mac Benchmark Chart at browser.geekbench.com/mac-benchmarks; the GPU's ×${M1_AIR} doesn't carry over): ${f2(sMed * M1_AIR_CPU)} ms median and ${f2(sP95 * M1_AIR_CPU)} ms p95 over all ${sims.length} walks, against a budget of ${SIM_BUDGET} ms.`,
      ``,
    );
  }
  md.push(`## GPU time per pass`, ``, ...passTables);
  const all = Object.values(data.configs).flatMap((c) => c.walks);
  const gens = all.map((w) => w.genMs).filter(Number.isFinite);
  const longest = all.map((w) => w.handover?.longestTaskMs).filter(Number.isFinite);
  md.push(`## Generation and handover`, ``);
  md.push(`Over ${all.length} page loads: generation in the worker median ${f2(median(gens))} ms (min ${f2(Math.min(...gens))}, max ${f2(Math.max(...gens))}); the longest main-thread task while the world is handed over median ${f2(median(longest))} ms (max ${f2(Math.max(...longest))}).`, ``);
  const perSeed = seeds
    .map((seed) => [seed, all.filter((w) => w.seed === seed).map((w) => w.genMs).filter(Number.isFinite)])
    .filter(([, xs]) => xs.length);
  if (perSeed.length) md.push(`Generation per seed, median of its loads: ${perSeed.map(([seed, xs]) => `${seed} ${f2(median(xs))} ms (${xs.length} load${xs.length === 1 ? "" : "s"})`).join(", ")}.`, ``);
  const phases = [...new Set(all.flatMap((w) => Object.keys(w.handover?.mainMs ?? {})))];
  if (phases.length) {
    const jobs = all.map((w) => w.handover?.longestPhysicsJobMs).filter(Number.isFinite);
    const toPlay = all.map((w) => w.handover?.worldToPlayMs).filter(Number.isFinite);
    md.push(
      `The handover's main-thread laps, median over the loads. Each lap is synchronous work except compile, which includes its waits for the shader compiler; yields split the handover into several tasks, so the laps don't add up to the longest one: ${phases
        .map((p) => [p, median(all.map((w) => w.handover?.mainMs?.[p]).filter(Number.isFinite))])
        .sort((a, b) => b[1] - a[1])
        .map(([p, v]) => `${p} ${f2(v)}`)
        .join(", ")}. Their sum is ${f2(median(all.map((w) => Object.values(w.handover?.mainMs ?? {}).reduce((a, b) => a + b, 0))))} ms, plus the collider jobs. The world reaches play ${f2(median(toPlay))} ms after it arrives (median); the colliders build on the main thread in small jobs that yield between them${jobs.length ? `, the longest ${f2(median(jobs))} ms (median of each load's longest)` : ""}.`,
      ``,
    );
  }
  data.build = buildNote(recorded);
  md.splice(2, 0, data.build, ``);
  writeFileSync(join(out, "speed.json"), JSON.stringify(data, null, 1));
  writeFileSync(join(out, "speed.md"), md.join("\n"));
  log("wrote", join(out, "speed.md"));
}

if (!reportOnly) await measure();
report();
