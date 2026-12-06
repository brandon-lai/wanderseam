#!/usr/bin/env node
// One walk of the Phase 1 gate (docs/gates/phase-1-preregistration.md), or one speed walk.
//
//   node tools/walk.mjs --seed=S --out=DIR [--url=http://localhost:5391/] [--gl=2] [--dpr=1]
//        [--minutes=10] [--video] [--images] [--perf] [--sustain=6] [--samples=10]
//        [--band=0.085,0.115] [--keep-stats] [--steps=arrival,orbit,…]
//
// The game runs on the real GPU in headless Chrome at 1440×900 (WebGPU unless --gl=2; a walk
// that wanted WebGPU and got WebGL2 stops). The walk drives it through the test hook
// (window.__ws.play) the way a player would, along an itinerary fixed by the world: idle at
// the arrival, orbit and tilt, zoom out and in, then a tour of every point of interest in
// the order that makes the shortest route ending nearest the edge (legs over 30 m run and
// walk the last 8 m, every other running leg hops every 3 s), with a hop onto the free-standing
// low rock that costs the least detour, a sit (the bench, else a seat at the foot of the tree
// or the boulder), an idle long enough for the wide shot and a 70 m walk across open ground folded
// in; then a walk and a run into the edge until it curves you back, then a wander seeded by
// the world seed until --minutes is up. The walk lasts the longer of --minutes and the
// itinerary.
//
// Every drawn frame's row comes back from the hook (frame and simulation ms, camera, feet),
// and the hook's automated checks run on every physics step and frame. With --video and
// --images the page's screencast (every composited frame, JPEG q85) feeds an H.264 video,
// one sample frame per --samples seconds (at a seeded random time in each window) for the
// judges, and the image checks
// (tools/frame-checks.mjs) on every frame. --perf adds ?perf=1&sustain=6 (--sustain=N
// changes the draws per frame) and drains the per-pass GPU timeline every second (WebGPU).
//
// Writes DIR/summary.json, actions.json, checks.json, images.json, path.json, trace.jsonl,
// samples/*.jpg, fails/*.jpg (image-check evidence), video.mp4, and perf.jsonl.

import { mkdirSync, writeFileSync, createWriteStream } from "node:fs";
import { join } from "node:path";
import { openBrowser, hook, waitPlay, startScreencast, videoWriter, prng, loadavg, gitSha, gameUrl, sleep, r3, percentile, median } from "./play-lib.mjs";
import { frameStats, analyze, T as IMAGE_T } from "./frame-checks.mjs";

const arg = (name, dflt) => {
  const a = process.argv.find((s) => s === `--${name}` || s.startsWith(`--${name}=`));
  if (!a) return dflt;
  return a.includes("=") ? a.slice(a.indexOf("=") + 1) : true;
};
const seed = Number(arg("seed"));
const out = arg("out");
if (!Number.isFinite(seed) || !out) {
  console.error("usage: node tools/walk.mjs --seed=S --out=DIR [--url=…] [--gl=2] [--dpr=1] [--minutes=10] [--video] [--images] [--perf] [--samples=10] [--band=a,b] [--keep-stats]");
  process.exit(2);
}
const base = arg("url", "http://localhost:5391/");
const gl = arg("gl", null);
const dpr = Number(arg("dpr", 1));
const minutes = Number(arg("minutes", 10));
const wantVideo = !!arg("video", false);
const wantImages = !!arg("images", false);
const perf = !!arg("perf", false);
const sampleMs = Number(arg("samples", 10)) * 1000;
const band = String(arg("band", "0.085,0.115")).split(",").map(Number);
const keepStats = !!arg("keep-stats", false);
/** Only these itinerary steps (name prefixes, comma-separated), for testing the tool. */
const only = arg("steps", null) ? String(arg("steps")).split(",") : null;

mkdirSync(out, { recursive: true });
if (wantImages) {
  mkdirSync(join(out, "samples"), { recursive: true });
  mkdirSync(join(out, "fails"), { recursive: true });
}
const sustain = Number(arg("sustain", 6));
const url = gameUrl(base, { seed, gl: gl ? String(gl) : null, perf: perf ? 1 : null, sustain: perf ? sustain : null });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const b = await openBrowser();
let page;
const summary = { seed, url, sha: gitSha(), dpr, gl: gl ? Number(gl) : null, minutes, startedAt: new Date().toISOString(), load: [] };
try {
  page = await b.page({ width: 1440, height: 900, dpr });
  await page.goto(url);
  await waitPlay(page);
  await page.waitFor("window.__ws.handover", 10000).catch(() => {});
  const H = hook(page);
  Object.assign(summary, JSON.parse(await page.evaluate(`JSON.stringify({ backend: window.__ws.backend, hash: window.__ws.hash, genMs: window.__ws.genMs, handover: window.__ws.handover ?? null, world: window.__ws.play.world() })`)));
  log("playing", summary.backend, "hash", summary.hash, "gen", summary.genMs?.toFixed?.(0), "ms");
  // A gate or WebGPU speed walk that fell back to WebGL2 measures the wrong thing: stop.
  if (!gl && summary.backend !== "WebGPU") throw new Error(`expected WebGPU, got ${summary.backend}`);

  // ---- Recording: rows, perf frames, screencast, video, samples, image checks ----

  const rows = [];
  const trace = createWriteStream(join(out, "trace.jsonl"));
  const perfOut = perf ? createWriteStream(join(out, "perf.jsonl")) : null;
  const statsOut = keepStats ? createWriteStream(join(out, "stats.bin")) : null;
  const imageLog = wantImages ? createWriteStream(join(out, "images.jsonl")) : null;
  const video = wantVideo ? videoWriter(join(out, "video.mp4"), { bitrate: "4M" }) : null;
  const samples = [];
  const pending = [];
  const img = { frames: 0, failed: 0, byCheck: { black: 0, hole: 0, flat: 0 }, max: { dark: 0, hole: 0, flat: 0 }, flatHist: {}, evidence: [] };
  let t0 = 0;
  let sampleI = 0;
  // One sample in each window of --samples seconds, at a seeded random time inside it
  // (stratified), so the samples can't lock onto the itinerary's rhythm.
  const SJ = prng(seed ^ 0x5a3e1);
  const jit = [];
  const jitter = (i) => {
    while (jit.length <= i) jit.push(SJ.range(0, sampleMs));
    return jit[i];
  };
  let perfFrames = 0;

  const screencast = wantVideo || wantImages
    ? await startScreencast(page, {
        onFrame(f) {
          if (!t0 || f.ts < t0) return;
          video?.frame(f.buf);
          if (wantImages) {
            pending.push({ ts: f.ts, buf: f.buf, st: frameStats(f.buf) });
            if (f.ts >= t0 + sampleI * sampleMs + jitter(sampleI)) {
              const name = `${String(sampleI).padStart(3, "0")}.jpg`;
              writeFileSync(join(out, "samples", name), f.buf);
              samples.push({ i: sampleI, file: `samples/${name}`, ts: f.ts, t: r3((f.ts - t0) / 1000) });
              sampleI++;
            }
          }
        },
      })
    : null;

  // The row drawn at or just before a screencast frame's time (rows are in time order).
  const rowAt = (ts) => {
    let lo = 0;
    let hi = rows.length - 1;
    if (hi < 0 || rows[0][0] > ts) return rows[0] ?? null;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (rows[mid][0] <= ts) lo = mid;
      else hi = mid - 1;
    }
    return rows[lo];
  };

  const analyzePending = async (all = false) => {
    const lastT = rows.length ? rows[rows.length - 1][0] : 0;
    while (pending.length && (all || pending[0].ts <= lastT)) {
      const fr = pending.shift();
      const row = rowAt(fr.ts);
      if (!row) continue;
      const st = await fr.st;
      const a = analyze(st, row[4], row[5]);
      img.frames++;
      img.max.dark = Math.max(img.max.dark, a.dark);
      img.max.hole = Math.max(img.max.hole, a.hole);
      img.max.flat = Math.max(img.max.flat, a.flat);
      const bucket = a.flat >= 100 ? "100+" : a.flat >= 50 ? "50-99" : a.flat >= 20 ? "20-49" : a.flat >= 10 ? "10-19" : "0-9";
      img.flatHist[bucket] = (img.flatHist[bucket] ?? 0) + 1;
      imageLog?.write(`${JSON.stringify([r3((fr.ts - t0) / 1000), a.dark, a.hole, a.flat, a.ground])}\n`);
      if (statsOut) {
        const head = Buffer.alloc(24);
        head.writeDoubleLE(fr.ts, 0);
        head.writeFloatLE(row[4], 8);
        head.writeFloatLE(row[5], 12);
        head.writeUInt32LE(st.dark, 16);
        statsOut.write(Buffer.concat([head, Buffer.from(st.blocks)]));
      }
      if (a.fails.length) {
        img.failed++;
        for (const k of a.fails) img.byCheck[k]++;
        if (img.evidence.length < 60) {
          const name = `fails/${r3((fr.ts - t0) / 1000).toFixed(1)}-${a.fails.join("+")}.jpg`;
          writeFileSync(join(out, name), fr.buf);
          img.evidence.push({ t: r3((fr.ts - t0) / 1000), file: name, ...a, feet: [row[10], row[11], row[12]], eye: [row[7], row[8], row[9]], mode: row[14] });
        }
      }
    }
  };

  let draining = false;
  const drain = async () => {
    if (draining) return;
    draining = true;
    try {
      const fresh = await H("p.record.drain()", 20000);
      if (fresh.length) {
        for (const r of fresh) rows.push(r);
        trace.write(fresh.map((r) => JSON.stringify(r)).join("\n") + "\n");
      }
      if (perfOut) {
        const pf = JSON.parse(await page.evaluate("JSON.stringify(window.__ws.perfFrames ? window.__ws.perfFrames() : [])", 20000));
        perfFrames += pf.length;
        if (pf.length) perfOut.write(pf.map((f) => JSON.stringify(f)).join("\n") + "\n");
      }
      await analyzePending();
    } finally {
      draining = false;
    }
  };

  // ---- The itinerary ----

  const actions = [];
  const R = prng(seed ^ 0x5eed1);
  const now = () => r3((Date.now() - t0) / 1000);
  const act = async (name, fn) => {
    const at = now();
    if (only && !only.some((o) => name.startsWith(o))) return { skipped: "not selected" };
    log("→", name);
    let result;
    try {
      result = await fn();
    } catch (e) {
      result = { error: String(e).slice(0, 300) };
    }
    actions.push({ name, at, end: now(), result });
    return result;
  };
  const state = () => H("p.state()");
  const feetXZ = async () => {
    const s = await state();
    return [s.feet[0], s.feet[2]];
  };
  const walk = (x, z, o = {}) => H(`p.walkTo(${x}, ${z}, ${JSON.stringify(o)})`, 600000);
  const edgeAt = (x, z) => H(`p.edge(${x}, ${z})`);
  const freeAt = (x, z, reach = 12) => H(`p.free(${x}, ${z}, ${reach})`);
  const camBrief = (s) => ({ mode: s.camera.mode, zoom: s.camera.zoom, distance: s.camera.distance, pitchDeg: s.camera.pitchDeg, sitting: s.sitting, feet: s.feet });

  await H(`p.checks.start(${JSON.stringify(band)})`);
  await H("p.record.start()");
  // WS_PROFILE=prefix: CPU profiles of the whole walk, one file per 45 s (prefix-N.cpuprofile;
  // one long profile is too big for a CDP reply), sampled every WS_PROFILE_US µs.
  let profN = 0;
  let profTimer = null;
  let profBusy = Promise.resolve();
  const profCut = async (again) => {
    const { profile } = await page.send("Profiler.stop");
    writeFileSync(`${process.env.WS_PROFILE}-${profN++}.cpuprofile`, JSON.stringify(profile));
    if (again) await page.send("Profiler.start");
  };
  if (process.env.WS_PROFILE) {
    await page.send("Profiler.enable");
    await page.send("Profiler.setSamplingInterval", { interval: +(process.env.WS_PROFILE_US ?? 100) });
    await page.send("Profiler.start");
    profTimer = setInterval(() => (profBusy = profBusy.then(() => profCut(true))), 45000);
  }
  t0 = Date.now();
  video?.start();
  const deadline = t0 + minutes * 60000;
  const timer = setInterval(() => drain().catch((e) => log("drain", String(e).slice(0, 120))), 1000);
  const loadTimer = setInterval(() => summary.load.push({ t: now(), load: loadavg() }), 30000);
  summary.load.push({ t: 0, load: loadavg() });

  await act("arrival-idle", async () => {
    await sleep(8000);
    return camBrief(await state());
  });
  await act("orbit", async () => {
    await H("p.drag(1428, 0, 8000)", 30000);
    await H("p.drag(0, 120, 1500)", 10000);
    await H("p.drag(0, -120, 1500)", 10000);
    return camBrief(await state());
  });
  await act("zoom", async () => {
    await H("p.wheel(600)");
    await sleep(3000);
    const wide = camBrief(await state());
    await H("p.wheel(-600)");
    await sleep(1500);
    await H("p.wheel(-300)");
    await sleep(3000);
    const close = camBrief(await state());
    await H("p.wheel(300)");
    await sleep(1500);
    return { wide, close };
  });

  // The tour: every point of interest, in the order that makes the shortest route (straight
  // legs from the arrival) ending nearest the edge band, with the rest folded in along it:
  // a hop onto the low rock that costs the least detour, the sit at the bench (or a seat at
  // the foot of the tree or the boulder), an idle long enough for the wide shot, and a walk
  // across open ground at the start of the longest leg. Legs over 30 m run, walking the last
  // 8 m; every other running leg hops every 3 s.
  const pois = (await H("p.pois()")).map((q, i) => ({ ...q, i }));
  const rocks = await H("p.rocks()");
  const seats = await H("p.seats()");
  const xz = (v) => [v[0], v[2]];
  const gap = (a, c) => Math.hypot(a[0] - c[0], a[1] - c[1]);
  const start = await feetXZ();
  let here = start;
  const edgeOf = [];
  for (const q of pois) edgeOf[q.i] = await edgeAt(q.pos[0], q.pos[2]);
  let best = null;
  const permute = (arr, k) => {
    if (k === arr.length) {
      let len = 0;
      let at = start;
      for (const q of arr) {
        len += gap(at, xz(q.pos));
        at = xz(q.pos);
      }
      len += Math.max(0, 500 - edgeOf[arr[arr.length - 1].i]);
      if (!best || len < best.len) best = { len, order: arr.slice() };
      return;
    }
    for (let j = k; j < arr.length; j++) {
      [arr[k], arr[j]] = [arr[j], arr[k]];
      permute(arr, k + 1);
      [arr[k], arr[j]] = [arr[j], arr[k]];
    }
  };
  permute(pois.slice(), 0);
  const order = best.order;
  const stops = [start, ...order.map((q) => xz(q.pos))];

  // The hop: free-standing low rocks (top 0.3 to 0.5 m above the ground, under the 0.55 m
  // hop) wide enough to stand on, with nothing on top (a cairn's base stone carries the
  // others), by the detour they add to a leg of the tour.
  const hops = [];
  for (const r of rocks) {
    if (r.kind === "cairn" || r.kind === "wall" || r.rise < 0.3 || r.rise > 0.5 || Math.min(r.r[0], r.r[2]) < 0.5) continue;
    for (let k = 0; k + 1 < stops.length; k++) {
      const c = [r.c[0], r.c[2]];
      hops.push({ rock: r, leg: k, detour: gap(stops[k], c) + gap(c, stops[k + 1]) - gap(stops[k], stops[k + 1]) });
    }
  }
  hops.sort((a, b) => a.detour - b.detour);
  let hopPlan = null;
  for (const h of hops) {
    const top = h.rock.c[1] + h.rock.top;
    const hit = await H(`p.raycast([${h.rock.c[0]}, ${top + 3}, ${h.rock.c[2]}], [0, -1, 0], 6)`);
    if (hit && Math.abs(hit.at[1] - top) <= 0.1) {
      hopPlan = h;
      break;
    }
  }
  const sitSeat =
    seats.find((s) => s.kind === "bench") ??
    seats.find((s) => s.kind === "foot" && pois[s.poi]?.kind === "lone-tree") ??
    seats.find((s) => s.kind === "foot") ??
    null;
  const sitAt = sitSeat ? order.findIndex((q) => q.i === sitSeat.poi) : -1;
  const idleAt = order.length > 1 ? (sitAt === 0 ? 1 : 0) : 0;
  let longest = 0;
  for (let k = 1; k < stops.length - 1; k++) if (gap(stops[k], stops[k + 1]) > gap(stops[longest], stops[longest + 1])) longest = k;
  summary.tour = {
    order: order.map((q) => q.kind),
    straightM: r3(best.len),
    hop: hopPlan && { rock: hopPlan.rock.c, rise: hopPlan.rock.rise, leg: hopPlan.leg, detour: r3(hopPlan.detour) },
    sit: sitSeat && { kind: sitSeat.kind, pos: sitSeat.pos, at: sitAt },
    idleAt,
    openGroundLeg: longest,
  };
  log("tour", JSON.stringify(summary.tour));

  const hopOnto = async (r) => {
    const minR = Math.min(r.r[0], r.r[2]);
    let f = await feetXZ();
    const c = [r.c[0], r.c[2]];
    const l = gap(f, c) || 1;
    const u = [(c[0] - f[0]) / l, (c[1] - f[1]) / l];
    const back = Math.max(r.r[0], r.r[2]) + 2.6;
    const ap = (await freeAt(c[0] - u[0] * back, c[1] - u[1] * back, 4)) ?? [c[0] - u[0] * back, c[1] - u[1] * back];
    const w = await walk(ap[0], ap[1], { run: gap(f, ap) > 30, walkLast: 8, within: 0.8 });
    f = await feetXZ();
    const steer = H(`p.steer(${c[0] - f[0]}, ${c[1] - f[1]}, 4)`, 20000);
    const top = r.c[1] + r.top;
    let hopped = false;
    let onTop = false;
    const t = Date.now();
    while (Date.now() - t < 4000) {
      const s = await state();
      const d = gap(xz(s.feet), c);
      if (!hopped && d < minR + 0.5) {
        await H("p.hop()");
        hopped = true;
      } else if (hopped && s.grounded && s.feet[1] > top - 0.15 && d < minR) {
        onTop = true;
        await H("p.stop()");
        break;
      }
      await sleep(30);
    }
    await steer;
    await sleep(1500);
    const s = await state();
    return { rock: r.c, rise: r.rise, approached: w.ok, hopped, onTop, stillOn: s.feet[1] > top - 0.15 };
  };

  const sitDown = async (seat) => {
    // Stand where a player would to sit: a free spot 0.9 m in front of the seat (the side it
    // faces), else behind it; then, if still over 1.2 m from it, step towards it. E sits on
    // the nearest seat within 1.8 m (src/play/player.ts).
    const f0 = await feetXZ();
    const fx = Math.cos(seat.facing);
    const fz = Math.sin(seat.facing);
    let r = { ok: false, reason: "no free spot" };
    for (const sgn of [1, -1]) {
      const spot = await freeAt(seat.pos[0] + fx * 0.9 * sgn, seat.pos[2] + fz * 0.9 * sgn, 1.5);
      if (!spot) continue;
      r = await walk(spot[0], spot[1], { run: gap(f0, spot) > 30, walkLast: 8, within: 0.4 });
      if (r.ok) break;
    }
    let f = await feetXZ();
    if (gap(f, xz(seat.pos)) > 1.2) {
      await H(`p.steer(${seat.pos[0] - f[0]}, ${seat.pos[2] - f[1]}, ${Math.min(2, (gap(f, xz(seat.pos)) - 0.9) / 1.4)})`, 10000);
      f = await feetXZ();
    }
    const reach = r3(gap(f, xz(seat.pos)));
    let sat = null;
    for (const how of ["p.tap('KeyE')", "p.sit()", "p.tap('KeyE')"]) {
      await H(how);
      await sleep(1200);
      const st = await state();
      if (st.sitting) {
        sat = { how, kind: st.sitting.kind ?? st.sitting, cam: camBrief(st) };
        break;
      }
    }
    await sleep(8000);
    const shot = camBrief(await state());
    await H("p.hop()");
    await sleep(2500);
    const after = await state();
    return { seat: { kind: seat.kind, pos: seat.pos }, walked: r.ok, reason: r.reason, reach, sat, onSeat: sat?.kind === seat.kind, shot, stoodUp: !after.sitting };
  };

  let runLegs = 0;
  for (let k = 0; k < order.length; k++) {
    const q = order[k];
    if (hopPlan && hopPlan.leg === k) await act("hop-onto-rock", () => hopOnto(hopPlan.rock));
    here = await feetXZ();
    if (k === longest && gap(here, xz(q.pos)) > 120) {
      await act("open-ground", async () => {
        const l = gap(here, xz(q.pos));
        const u = [(q.pos[0] - here[0]) / l, (q.pos[2] - here[1]) / l];
        const to = (await freeAt(here[0] + u[0] * 70, here[1] + u[1] * 70, 10)) ?? [here[0] + u[0] * 70, here[1] + u[1] * 70];
        const r = await walk(to[0], to[1], { run: false, within: 2 });
        return { to, distance: r3(gap(here, to)), ok: r.ok, reason: r.reason, ms: r.ms };
      });
      here = await feetXZ();
    }
    const d = gap(here, xz(q.pos));
    const run = d > 30;
    const hopEvery = run && runLegs++ % 2 === 1 ? 3 : 0;
    await act(`poi:${q.kind}`, async () => {
      const r = await walk(q.pos[0], q.pos[2], { run, hopEvery, walkLast: 8, within: q.radius + 1.5 });
      await sleep(2000);
      return { distance: r3(d), run, hopEvery, ok: r.ok, reason: r.reason, ms: r.ms, recoveries: r.recoveries, hops: r.hops, left: r.left };
    });
    if (k === sitAt) await act("sit", () => sitDown(sitSeat));
    if (k === idleAt) {
      await act("idle-wide", async () => {
        await H("p.release()");
        await sleep(14000);
        return camBrief(await state());
      });
    }
  }
  if (sitAt < 0) {
    await act("sit", async () => {
      const f = await feetXZ();
      const rs = seats.filter((s) => s.kind === "rock").sort((a, c) => gap(xz(a.pos), f) - gap(xz(c.pos), f));
      return rs.length ? sitDown(rs[0]) : { skipped: "no seat" };
    });
  }

  here = await feetXZ();
  await act("edge", async () => {
    const dir = Math.abs(here[0]) > Math.abs(here[1]) ? [Math.sign(here[0]) || 1, 0] : [0, Math.sign(here[1]) || 1];
    let x = here[0];
    let z = here[1];
    for (let k = 0; k < 300 && (await edgeAt(x, z)) < 500; k++) {
      x += dir[0] * 5;
      z += dir[1] * 5;
    }
    const spot = (await freeAt(x, z, 20)) ?? [x - dir[0] * 20, z - dir[1] * 20];
    const r = await walk(spot[0], spot[1], { run: true, walkLast: 20, within: 2 });
    const walkOut = await H(`p.steer(${dir[0]}, ${dir[1]}, 12)`, 30000);
    const runOut = await H(`p.steer(${dir[0]}, ${dir[1]}, 20, true)`, 40000);
    const end = await state();
    return { dir, to: spot, ok: r.ok, reason: r.reason, walkOut, runOut, endEdge: end.edge, endSteer: end.steer };
  });
  summary.itineraryS = now();

  // The wander: seeded legs inside the core until the time is up.
  let legs = 0;
  while (Date.now() < deadline - 3000) {
    here = await feetXZ();
    const first = legs === 0;
    const leg = await act(`wander-${legs}`, async () => {
      if (!first && R.next() < 0.25) await H(`p.drag(${Math.round(R.range(-700, 700))}, ${Math.round(R.range(-60, 60))}, 2500)`, 10000);
      if (!first && R.next() < 0.12) await sleep(4000);
      let spot = null;
      for (let k = 0; k < 20 && !spot; k++) {
        const a = R.range(0, Math.PI * 2);
        const d = R.range(40, 120);
        const x = here[0] + Math.cos(a) * d;
        const z = here[1] + Math.sin(a) * d;
        if ((await edgeAt(x, z)) > 470) continue;
        spot = await freeAt(x, z);
      }
      if (!spot) return { skipped: "no free point" };
      const run = first || R.next() < 0.45;
      const hopEvery = first ? 2.5 : R.next() < 0.15 ? 3 : 0;
      const left = deadline - Date.now();
      const r = await Promise.race([
        walk(spot[0], spot[1], { run, hopEvery, within: 2 }),
        sleep(Math.max(0, left)).then(async () => {
          await H("p.stop()");
          return { ok: false, reason: "time" };
        }),
      ]);
      return { to: spot, run, hopEvery, ok: r.ok, reason: r.reason, ms: r.ms, recoveries: r.recoveries, hops: r.hops };
    });
    legs++;
    if (leg?.error) await sleep(1000);
  }
  await H("p.release()");
  await sleep(1500);

  // ---- Wrap up ----

  clearInterval(timer);
  clearInterval(loadTimer);
  while (draining) await sleep(50);
  await drain();
  summary.load.push({ t: now(), load: loadavg() });
  summary.seconds = now();
  summary.frameStatsHook = await H("p.record.stop()");
  if (process.env.WS_PROFILE) {
    clearInterval(profTimer);
    await profBusy;
    await profCut(false);
  }
  const checks = await H("p.checks.report()");
  await H("p.checks.stop()");
  await screencast?.stop();
  await sleep(300);
  await analyzePending(true);
  summary.video = video ? await video.stop() : null;
  trace.end();
  perfOut?.end();
  statsOut?.end();
  imageLog?.end();

  // Frame stats from the rows (frame ms is NaN-free except after a pause).
  const fm = rows.map((r) => r[1]).filter((v) => Number.isFinite(v));
  const sm = rows.map((r) => r[2]).filter((v) => Number.isFinite(v));
  summary.frames = rows.length;
  summary.frameMs = { median: r3(median(fm)), p95: r3(percentile(fm, 95)), p99: r3(percentile(fm, 99)), max: r3(percentile(fm, 100)), dropped: fm.filter((v) => v > 25).length };
  summary.simMs = { median: r3(median(sm)), p95: r3(percentile(sm, 95)), p99: r3(percentile(sm, 99)), max: r3(percentile(sm, 100)) };
  summary.screencastFrames = screencast?.count() ?? 0;
  summary.perfFrames = perfFrames;
  summary.samples = samples.length;
  summary.checks = { total: checks?.total ?? null, steps: checks?.steps ?? null, frames: checks?.frames ?? null, counts: checks?.counts ?? null, extremes: checks?.extremes ?? null, share: checks?.share ?? null };
  summary.images = wantImages ? { thresholds: IMAGE_T, frames: img.frames, failed: img.failed, byCheck: img.byCheck, max: img.max, flatHist: img.flatHist } : null;
  summary.pageErrors = page.logs.filter((l) => l.startsWith("[exception]") || l.startsWith("[error]")).slice(0, 20);

  // The path, every half second, for the map.
  const path = [];
  let lastT = -Infinity;
  for (const r of rows) {
    if (r[0] - lastT < 500 || !Number.isFinite(r[10])) continue;
    lastT = r[0];
    path.push([r3(r[10]), r3(r[12])]);
  }
  writeFileSync(join(out, "path.json"), JSON.stringify(path));
  writeFileSync(join(out, "actions.json"), JSON.stringify(actions, null, 1));
  writeFileSync(join(out, "checks.json"), JSON.stringify(checks, null, 1));
  if (wantImages) {
    writeFileSync(join(out, "images.json"), JSON.stringify({ ...summary.images, evidence: img.evidence }, null, 1));
    writeFileSync(join(out, "samples.json"), JSON.stringify(samples, null, 1));
  }
  writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 1));
  log("done", summary.seconds, "s;", rows.length, "frames; frame ms", JSON.stringify(summary.frameMs), "; checks", JSON.stringify(summary.checks.counts ?? summary.checks), "; images", JSON.stringify(summary.images && { failed: summary.images.failed, byCheck: summary.images.byCheck, max: summary.images.max }));
} finally {
  await b.close();
}
