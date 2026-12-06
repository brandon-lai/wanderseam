#!/usr/bin/env node
// One cutting session of the Phase 2 gate (docs/gates/phase-2-preregistration.md): twenty
// cuts in a row with the knife.
//
//   node tools/cuts.mjs --seed=S --out=DIR [--url=http://localhost:5391/] [--gl=2]
//        [--cuts=20] [--video] [--no-age-heal] [--reduced] [--plant=none|shards|box|edge|residue]
//
// The game runs on the real GPU in headless Chrome at 1440×900 (WebGPU unless --gl=2). The
// session drives the knife through the test hook (window.__ws.play.knife) as the mouse does:
// the right button held, a left drag across the screen, released. The cuts are drawn from a
// PRNG seeded by the world seed: dragged doorways, windows at every angle with and without a
// bend, quick doorways (F and Space), short scratches that must only shimmer, and windows
// straight across the last rift (every cut but the first must seal the one before). Between
// some cuts the figure walks for a few seconds, so the plane is somewhere new; if the knife
// then refuses (a wall closer than a metre), the camera turns away until it doesn't (at
// most six turns), and the turns are logged. After the last cut the session waits
// for the open rift to heal by itself (20 s) and for every mark to be gone.
//
// Each cut is checked as it lands (what it became, that it opened, the rift before it
// sealing) and every drawn frame's row comes back from the hook (frame, simulation and knife
// ms, marks, hit-stop). The page's screencast gives each cut a strip of five frames, the first
// swapped at or after release and 60, 200, 500 and 1200 ms after it (their actual offsets
// in stripMs), for the judges, and (with --video) an
// H.264 video of the whole session.
//
// With --plant, the page draws a planted fault (src/switches.ts, &knife=) for the judges'
// validity check; its cuts are expected to fail their checks.
//
// Writes DIR/summary.json, cuts.json, trace.jsonl, strips/NN-T.jpg and video.mp4. Each cut in
// cuts.json carries `box`: its plane's 4.4 m by 3.9 m reach on screen at release (NDC
// corners), which tools/gate2-judge.mjs crops the strip's frames round.

import { mkdirSync, writeFileSync, createWriteStream } from "node:fs";
import { join } from "node:path";
import { openBrowser, hook, waitPlay, startScreencast, videoWriter, prng, loadavg, gitSha, gameUrl, sleep, r3, percentile, median } from "./play-lib.mjs";

const arg = (name, dflt) => {
  const a = process.argv.find((s) => s === `--${name}` || s.startsWith(`--${name}=`));
  if (!a) return dflt;
  return a.includes("=") ? a.slice(a.indexOf("=") + 1) : true;
};
const seed = Number(arg("seed"));
const out = arg("out");
if (!Number.isFinite(seed) || !out) {
  console.error("usage: node tools/cuts.mjs --seed=S --out=DIR [--url=…] [--gl=2] [--cuts=20] [--video] [--no-age-heal] [--reduced] [--plant=P]");
  process.exit(2);
}
const base = arg("url", "http://localhost:5391/");
const gl = arg("gl", null);
const total = Number(arg("cuts", 20));
const wantVideo = !!arg("video", false);
const ageHeal = !arg("no-age-heal", false);
/** Emulates prefers-reduced-motion: reduce. */
const reduced = !!arg("reduced", false);
const plant = arg("plant", null);

/** Frames in each cut's strip, ms after release. */
export const STRIP_MS = [0, 60, 200, 500, 1200];
/** What the knife promises (src/play/knife.ts, the PRD), checked here. */
const DOOR_LEN = 1.8;
const DOOR_DEG = 35;
const MIN_LEN = 0.5;
const DOOR_W = 1.0;
const OPEN_BY_S = 1.0;
const SEAL_S = 1.5 + 0.6 + 0.4;
const AGE_HEAL_S = 20;

mkdirSync(join(out, "strips"), { recursive: true });
const url = gameUrl(base, { seed, gl, knife: plant });
const t0 = Date.now();
const now = () => r3((Date.now() - t0) / 1000);
const log = (...a) => console.log(`[${now().toFixed(1)}s]`, ...a);
const summary = { seed, url, sha: gitSha(), gl: gl ? Number(gl) : null, reduced, plant, cuts: total, startedAt: new Date().toISOString(), load: [{ t: 0, load: loadavg() }] };

/** The session's plan: drawn before the page opens, from the seed alone. */
function plan() {
  const r = prng((seed ^ 0x6b6e6966) >>> 0);
  const cuts = [];
  for (let i = 0; i < total; i++) {
    const x = r.next();
    const ms = Math.round(r.range(220, 650));
    let c;
    if (x < 0.3) {
      // A dragged doorway: long, near vertical, up or down.
      const len = r.range(2.3, 2.9);
      const deg = r.range(-22, 22);
      const u = r.range(-0.6, 0.6);
      const v0 = r.range(0.15, 0.4);
      const a = [u, v0];
      const b = [u + Math.sin((deg * Math.PI) / 180) * len, v0 + Math.cos((deg * Math.PI) / 180) * len];
      c = { type: "door", a, b, bend: r.range(-0.15, 0.15), ms, expect: "door" };
      if (r.next() < 0.3) [c.a, c.b] = [b, a];
    } else if (x < 0.7) {
      // A window: any angle short of a doorway's, or a doorway's angle and too short.
      const steep = r.next() < 0.3;
      const len = steep ? r.range(0.8, 1.5) : r.range(0.8, 2.4);
      const deg = steep ? r.range(-25, 25) : (r.next() < 0.5 ? -1 : 1) * r.range(48, 90);
      const cu = r.range(-0.7, 0.7);
      const cv = r.range(1.0, 2.1);
      const du = (Math.sin((deg * Math.PI) / 180) * len) / 2;
      const dv = (Math.cos((deg * Math.PI) / 180) * len) / 2;
      c = { type: "window", a: [cu - du, cv - dv], b: [cu + du, cv + dv], bend: r.next() < 0.5 ? 0 : r.range(-0.3, 0.3), ms, expect: "window" };
    } else if (x < 0.8) {
      c = { type: "quick", expect: "door" };
    } else if (x < 0.9) {
      // A scratch: under half a metre, so only a shimmer.
      const len = r.range(0.15, 0.35);
      const deg = r.range(0, 360);
      const cu = r.range(-0.5, 0.5);
      const cv = r.range(1.0, 2.0);
      const du = (Math.cos((deg * Math.PI) / 180) * len) / 2;
      const dv = (Math.sin((deg * Math.PI) / 180) * len) / 2;
      c = { type: "scratch", a: [cu - du, cv - dv], b: [cu + du, cv + dv], bend: 0, ms: Math.round(r.range(120, 250)), expect: null };
    } else {
      // A window straight across the middle of the plane, over where the last rift (still
      // open) most likely is: it must seal the last first.
      const cv = r.range(1.2, 1.9);
      c = { type: "follow", a: [-0.8, cv], b: [0.8, cv + r.range(-0.3, 0.3)], bend: r.range(-0.2, 0.2), ms, expect: "window" };
    }
    // What happens after it: a pause, sometimes a short walk (the knife sheathed).
    c.pauseMs = c.type === "scratch" ? Math.round(r.range(400, 900)) : Math.round(r.range(1300, 2600));
    c.walk = i < total - 1 && r.next() < 0.3 ? { deg: r.range(-60, 60), seconds: r3(r.range(2.5, 5.5)) } : null;
    cuts.push(c);
  }
  // A follow-up needs something to follow: the first cut never is one.
  if (cuts[0].type === "follow") cuts[0].type = "window";
  return cuts;
}

const cutsPlan = plan();
summary.plan = cutsPlan.map((c) => c.type);

const b = await openBrowser({});
let video = null;
let screencast = null;
const trace = createWriteStream(join(out, "trace.jsonl"));
const results = [];
try {
  const page = await b.page({ width: 1440, height: 900, reduced });
  await page.goto(url);
  await waitPlay(page);
  const H = hook(page);
  Object.assign(summary, JSON.parse(await page.evaluate(`JSON.stringify({ backend: window.__ws.backend, hash: window.__ws.hash })`)));
  log("playing", summary.backend, "hash", summary.hash);
  if (!gl && summary.backend !== "WebGPU") throw new Error(`expected WebGPU, got ${summary.backend}`);

  // Long tasks in the page, from here on.
  await page.evaluate(`(() => { window.__longTasks = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longTasks.push([Math.round(performance.timeOrigin + e.startTime), Math.round(e.duration)]); }).observe({ type: "longtask" }); })()`);

  video = wantVideo ? videoWriter(join(out, "video.mp4"), { bitrate: "4M" }) : null;
  // The last few seconds of frames, so each strip takes the first frame swapped at or after
  // each of its times, whenever it's asked for.
  const recent = [];
  screencast = await startScreencast(page, {
    onFrame: (f) => {
      video?.frame(f.buf);
      recent.push(f);
      while (recent.length && recent[0].ts < f.ts - 4000) recent.shift();
    },
  });
  const stripOf = async (rel) => {
    await sleep(Math.max(0, rel + STRIP_MS.at(-1) + 100 - Date.now()));
    // Chrome sends a frame only when the page composites a new one, so a still screen (under
    // reduced motion it can be) sends none: whatever was last sent is still what shows.
    await screencast.next(rel + STRIP_MS.at(-1), 1000).catch(() => {});
    return STRIP_MS.map((ms) => recent.find((f) => f.ts >= rel + ms) ?? recent.at(-1));
  };
  video?.start();
  const columns = await H("p.record.columns");
  const rows = [];
  const drain = async () => {
    const fresh = await H("p.record.drain()", 20000);
    for (const r of fresh) {
      rows.push(r);
      trace.write(JSON.stringify(r) + "\n");
    }
  };
  await H("p.checks.start()");
  await H("p.record.start()");
  const drainTimer = setInterval(() => drain().catch(() => {}), 1000);

  for (let i = 0; i < cutsPlan.length; i++) {
    const c = cutsPlan[i];
    const tag = String(i + 1).padStart(2, "0");
    // Against a wall the knife refuses (closer than 1 m): turn away, as a player would.
    await H("p.knife.draw(6)");
    let before = await H("p.knife.state()");
    let turns = 0;
    while (before.refused && turns < 6) {
      await H("p.knife.sheathe()");
      await H("p.drag(260, 0, 400)");
      await H("p.knife.draw(8)");
      before = await H("p.knife.state()");
      turns++;
    }
    const res =
      c.type === "quick"
        ? await H("p.knife.doorway()")
        : await H(`p.knife.cut(${JSON.stringify(c.a)}, ${JSON.stringify(c.b)}, { bend: ${c.bend}, ms: ${c.ms}, keep: true })`);
    const rel = res.releasedAt;
    const box = await H("[[-2.2, -0.3], [2.2, -0.3], [2.2, 3.6], [-2.2, 3.6]].map(([u, v]) => p.knife.toScreen(u, v))");
    // The strip, from the screencast (frames swapped at or after each time).
    const strip = stripOf(rel).then((fs) => fs.map((f, k) => (writeFileSync(join(out, "strips", `${tag}-${STRIP_MS[k]}.jpg`), f.buf), Math.round(f.ts - rel))));
    const row = { i: i + 1, type: c.type, expect: c.expect, turns, releasedAt: rel, box, landed: res.landed, last: res.last, refused: res.refused, sealing: before.active?.kind ?? null };
    // Open by now?
    await sleep(Math.max(0, rel + OPEN_BY_S * 1000 - Date.now()));
    const at1 = await H("p.knife.state()");
    row.at1 = at1.active && { kind: at1.active.kind, width: at1.active.width, cut: at1.active.cut, snapped: at1.active.snapped, marks: at1.marks };
    row.prevHealing = at1.healing ? { kind: at1.healing.kind, healing: at1.healing.healing } : null;
    row.stripMs = await strip;
    // The checks for this cut.
    const fails = [];
    if (c.expect === null) {
      if (res.landed) fails.push("a scratch landed a rift");
    } else {
      if (!res.landed) fails.push("did not land");
      if (res.last?.kind !== c.expect) fails.push(`became ${res.last?.kind}, expected ${c.expect}`);
      if (!at1.active) fails.push("no open rift 1 s after release");
      else if (c.expect === "door" && at1.active.width < DOOR_W * 0.9) fails.push(`doorway only ${at1.active.width} m wide at 1 s`);
      else if (c.expect === "window" && at1.active.width < 0.2) fails.push(`window only ${at1.active.width} m wide at 1 s`);
      // The rift open before the cut has sealed by 1 s: it's healing, or (round 5 on, where
      // a sealed rift goes 0.25 s after the cut) gone, and the open rift is the new one.
      if (before.active && !at1.healing && !(at1.active && at1.active.age < before.active.age)) fails.push("the last rift did not seal");
    }
    row.fails = fails;
    results.push(row);
    log(`cut ${tag} ${c.type} -> ${res.landed ? res.last?.kind : "nothing"}${row.at1 ? ` w=${row.at1.width}` : ""}${fails.length ? " FAIL " + fails.join("; ") : ""}`);

    await sleep(c.pauseMs);
    if (c.walk) {
      await H("p.knife.sheathe()");
      const st = await H("p.state()");
      // The camera's heading points from the eye toward the figure (atan2(z, x)). Steered,
      // not routed: the hook's route planner would cost frames the knife didn't.
      const h = ((st.camera.headingDeg + c.walk.deg) * Math.PI) / 180;
      const w = await H(`p.steer(${r3(Math.cos(h))}, ${r3(Math.sin(h))}, ${c.walk.seconds})`, 20000);
      row.walk = { from: st.feet, to: w.feet, seconds: c.walk.seconds };
      await H("p.knife.draw(6)");
    }
  }

  // The last rift heals by itself, then nothing is left drawn.
  await H("p.knife.sheathe()");
  if (ageHeal) {
    const st = await H("p.knife.state()");
    const left = st.active ? Math.max(0, AGE_HEAL_S - st.active.age) : 0;
    log("waiting", r3(left + SEAL_S), "s for the last rift to heal by itself");
    await sleep((left + SEAL_S + 0.5) * 1000);
  } else {
    await H("p.knife.heal()");
    await sleep(SEAL_S * 1000 + 500);
  }
  const end = await H("p.knife.state()");
  summary.end = { active: end.active, healing: end.healing, marks: end.marks };
  clearInterval(drainTimer);
  await drain();
  summary.frameStatsHook = await H("p.record.stop()");
  const checks = await H("p.checks.report()");
  await H("p.checks.stop()");
  summary.checks = { total: checks?.total ?? null, counts: checks?.counts ?? null, extremes: checks?.extremes ?? null };
  summary.longTasks = JSON.parse(await page.evaluate("JSON.stringify(window.__longTasks)"));
  summary.pageErrors = page.logs.filter((l) => l.startsWith("[exception]") || l.startsWith("[error]")).slice(0, 20);

  const col = (name) => rows.map((r) => r[columns.indexOf(name)]);
  const fm = col("frameMs").filter(Number.isFinite);
  const km = col("knifeMs");
  const th = col("marks");
  summary.frames = rows.length;
  summary.frameMs = { median: r3(median(fm)), p95: r3(percentile(fm, 95)), p99: r3(percentile(fm, 99)), max: r3(percentile(fm, 100)), dropped: fm.filter((v) => v > 25).length };
  summary.knifeMs = { median: r3(median(km)), p95: r3(percentile(km, 95)), p99: r3(percentile(km, 99)), max: r3(percentile(km, 100)) };
  summary.marksMax = Math.max(...th);
  const shareCol = columns.indexOf("share");
  summary.nonFinite = rows.filter((r) => r.some((v, k) => k !== shareCol && typeof v === "number" && !Number.isFinite(v))).length;
  // Does the last cut cost what the first did? Frame and knife ms in the 1.5 s after each
  // landed cut's release, the first five against the last five.
  const tcol = columns.indexOf("t");
  const kcol = columns.indexOf("knifeMs");
  const fcol = columns.indexOf("frameMs");
  for (const r of results) {
    const w = rows.filter((x) => x[tcol] >= r.releasedAt && x[tcol] < r.releasedAt + 1500);
    const f = w.map((x) => x[fcol]).filter(Number.isFinite);
    r.cost = { frames: w.length, frameP95: r3(percentile(f, 95)), frameMax: r3(Math.max(...f)), knifeMax: r3(Math.max(...w.map((x) => x[kcol]))) };
  }
  const landed = results.filter((r) => r.landed);
  const span = (xs) => ({ frameP95: r3(median(xs.map((r) => r.cost.frameP95))), knifeMax: r3(median(xs.map((r) => r.cost.knifeMax))) });
  summary.drift = { first5: span(landed.slice(0, 5)), last5: span(landed.slice(-5)) };
  summary.load.push({ t: now(), load: loadavg() });
  summary.seconds = now();
  summary.video = video ? await video.stop() : null;
  video = null;
  summary.screencastFrames = screencast.count();
  summary.cutFails = results.filter((r) => r.fails.length).map((r) => ({ i: r.i, fails: r.fails }));
  const endFails = [];
  if (end.active || end.healing || end.marks) endFails.push("something still drawn at the end");
  summary.endFails = endFails;
  writeFileSync(join(out, "cuts.json"), JSON.stringify(results, null, 1));
  writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 1));
  log("done", summary.seconds, "s;", rows.length, "frames; frame ms", JSON.stringify(summary.frameMs), "; knife ms", JSON.stringify(summary.knifeMs), "; long tasks", summary.longTasks.length, "; cut fails", summary.cutFails.length, "; end", JSON.stringify(summary.end), "; checks", JSON.stringify(summary.checks.counts));
} finally {
  if (video) await video.stop().catch(() => {});
  await screencast?.stop();
  trace.end();
  await b.close();
}
