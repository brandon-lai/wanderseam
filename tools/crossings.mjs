#!/usr/bin/env node
// One crossing session of the Phase 3 gate (docs/gates/phase-3-preregistration.md): fifty
// rifts cut and walked through in a row, each into a new world.
//
//   node tools/crossings.mjs --seed=S --out=DIR [--url=http://localhost:4322/] [--gl=2] [--n=50]
//        [--input=mouse|trackpad|pad] [--reduced] [--plant=P] [--video]
//
// The game runs on the real GPU in headless Chrome at 1440×900 (WebGPU unless --gl=2). The
// worlds the rifts lead to are a chain drawn from the session's seed (&next=), passing over
// the seeds used in development and in earlier gates. Everything is done by real input: the
// Chrome DevTools Protocol's keys and mouse (a mouse: the right button held, a left drag; a
// trackpad: F held, a one-finger drag), or a stand-in for navigator.getGamepads (the left
// stick walks, the left trigger and a right-stick flick cut, A hops). The hook is only read.
//
// First, eight seconds of ordinary walking: the session's own frame times and frame-to-frame
// image change, which the crossings are measured against. Then each crossing:
//   - waits for the next world to be ready, cuts a doorway (every third with F+Space on the
//     mouse), turning the camera if the knife refuses (at most six times);
//   - compares the doorway's picture with a direct render of the far world (portal.compare);
//   - walks through it (every fifth with a hop just before the plane), on until the doorway
//     shot lets go, then turns the camera round to look back at the rift behind, and waits
//     while it stitches shut and the world behind is let go;
//   - takes a strip of seven frames (720×450): approaching (1.5 m), at the plane (0.1 m), the
//     figure's swap frame, the camera's, 18 frames after it, looking back, mid-stitch.
// Every drawn frame is copied in the page (360×225) and differenced with the one before.
//
// With --plant, the page has a planted fault (src/switches.ts, &cross=) for the measures'
// and the judges' validity check; its crossings are expected to fail.
//
// Writes DIR/summary.json, crossings.json, trace.jsonl (the hook's rows), diffs.jsonl,
// strips/NN-tag.jpg and (with --video) video.mp4. Exits 1 if any crossing fails a measure.

import { mkdirSync, writeFileSync, createWriteStream } from "node:fs";
import { join } from "node:path";
import {
  PAD_STUB,
  gameUrl,
  gitSha,
  hook,
  median,
  openBrowser,
  percentile,
  power,
  prng,
  r3,
  sleep,
  startScreencast,
  videoWriter,
  waitPlay,
} from "./play-lib.mjs";

const arg = (k, d) => {
  const a = process.argv.find((s) => s === `--${k}` || s.startsWith(`--${k}=`));
  if (!a) return d;
  return a.includes("=") ? a.slice(k.length + 3) : true;
};
const seed = Number(arg("seed", NaN)) >>> 0;
const out = arg("out", null);
if (!out || !Number.isFinite(Number(arg("seed", NaN)))) throw new Error("--seed=S and --out=DIR are needed");
const base = arg("url", "http://localhost:4322/");
const gl = arg("gl", null);
const total = Number(arg("n", 50));
const input = arg("input", "mouse");
const reduced = !!arg("reduced", false);
const plant = arg("plant", null);
const wantVideo = !!arg("video", false);
const wantHeap = !!arg("heap", false);
if (!["mouse", "trackpad", "pad"].includes(input)) throw new Error(`--input=${input}?`);
mkdirSync(join(out, "strips"), { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const W = 1440;
const H_ = 900;
/** Seeds used in development and by the earlier gates: never drawn into a chain. */
const USED = new Set([
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 20251204],
  ...[166047476, 34561686, 34594760, 1356283952, 1364720543, 1834041329, 1890345785, 2432997042, 2877542305],
  ...[3059416663, 3485328995, 3557318853, 3775892196, 4196039829, 4261547945, 648952733],
]);
/** The worlds the rifts lead to: uint32s from the session seed, skipping used seeds and repeats. */
const chain = (() => {
  const r = prng((seed ^ 0x72696674) >>> 0);
  const xs = [];
  while (xs.length < total + 2) {
    const s = Math.floor(r.next() * 4294967296) >>> 0;
    if (s && s !== seed && !USED.has(s) && !xs.includes(s)) xs.push(s);
  }
  return xs;
})();

/** The measures' bounds (the pre-registration fixes them; see summary.bounds). */
const BOUNDS = {
  frameMs: 25, // longest frame from a second before the figure's swap to a second after the camera's
  p95Over: 1, // that window's p95 frame over the walking baseline's p95 (ms)
  // A swap frame's change over the larger of the walking baseline's p99 change and the median
  // change of the frames 40-300 ms either side (the doorway shot close in moves more than walking).
  diffOver: 1.5,
  poseStep: 2, // the figure's step in view at a swap over the window's p99 step (×), plus 2 cm
  vyStep: 0.5, // the figure's vertical speed jump at the swap (m/s; gravity is 0.33 per 33 ms)
  heightOff: 0.02, // the smoothed height difference: |offset| after 0.35 s (m)
  heightStep: 0.05, // its largest change in one frame (m)
  clipOff: 0.01, // the figure's clip plane off the rift's (m)
  compareP95: 24, // portal against a direct render: 95th percentile of the change (0-255)
  maskOutside: 0.02, // share of the mask outside the opening's outline
  maskCovered: 0.6, // share of the outline the mask covers
  readyMs: 5000, // the next world warm (scaled by the session's walking frame p95 against 16.7)
  sliceMs: 4, // the warm-up's longest slice
  openMs: 3800, // the rift behind stays open at least this long after the camera's crossing
  stitchMs: 12000, // ...and has stitched and its world let go within this long
  heapGrowth: 1.25, // JS heap at the last crossing over the first (×)
  gpuGrowth: 1.1, // geometries, textures, pipelines and programs, last over first (×, +2)
  worlds: 3,
};

const b = await openBrowser();
const trace = createWriteStream(join(out, "trace.jsonl"));
const diffLog = createWriteStream(join(out, "diffs.jsonl"));
const summary = {
  tool: "crossings",
  seed,
  url: base,
  sha: gitSha(),
  gl: !!gl,
  input,
  reduced,
  plant,
  n: total,
  chain,
  startedAt: new Date().toISOString(),
  power: [power()],
  bounds: BOUNDS,
};
const crossings = [];
let screencast = null;
let video = null;
let failed = 0;
try {
  const page = await b.page({ width: W, height: H_, dpr: 1, reduced });
  await page.send("Page.bringToFront");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  if (input === "pad") await page.send("Page.addScriptToEvaluateOnNewDocument", { source: PAD_STUB });
  const url = gameUrl(base, { seed: chain[0], next: chain.slice(1).join(","), gl: gl ? 1 : undefined, cross: plant ?? undefined });
  await page.goto(url);
  await waitPlay(page);
  const H = hook(page);
  Object.assign(summary, JSON.parse(await page.evaluate(`JSON.stringify({ backend: window.__ws.backend, hash: window.__ws.hash, first: window.__ws.seed })`)));
  log("playing", summary.backend, "seed", summary.first, "hash", summary.hash, "input", input, reduced ? "reduced" : "", plant ? `plant ${plant}` : "");
  if (!gl && summary.backend !== "WebGPU") throw new Error(`expected WebGPU, got ${summary.backend}`);

  // Long tasks, and a per-frame tracker: the strip's approach and plane frames, the moment
  // to hop, and the knife's open/healing changes (epoch ms).
  await page.evaluate(`(() => {
    window.__longTasks = [];
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longTasks.push([Math.round(performance.timeOrigin + e.startTime), Math.round(e.duration)]); }).observe({ type: "longtask" });
    const ws = window.__ws;
    const T = (window.__xt = { arm: false, approach: 0, plane: 0, near: 0, knife: [], key: "" });
    const tick = () => {
      const t = Math.round(performance.timeOrigin + performance.now());
      const c = ws.crossing();
      const r = c.rift;
      if (T.arm && c.figure === "here" && r && r.figure.inside) {
        const s = r.figure.s;
        if (!T.approach && s > 0 && s < 1.5) { T.approach = t; ws.play.frames.snap("approach"); }
        if (!T.plane && s > 0 && s < 0.1) { T.plane = t; ws.play.frames.snap("plane"); }
        if (!T.near && s > 0 && s < 0.6) T.near = t;
      }
      const k = ws.play.knife.state();
      const key = (k.active ? k.active.kind : "-") + "|" + (k.healing ? 1 : 0) + "|" + (r ? r.id : -1);
      if (key !== T.key) { T.key = key; T.knife.push([t, k.active ? k.active.kind : null, !!k.healing, r ? r.id : null]); }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })()`);

  if (wantVideo) {
    video = videoWriter(join(out, "video.mp4"), { bitrate: "4M" });
    screencast = await startScreencast(page, { onFrame: (f) => video.frame(f.buf) });
    video.start();
  }

  // Input.
  const cx = W / 2;
  const cy = H_ / 2;
  const toPx = ([x, y]) => [((x + 1) / 2) * W, ((1 - y) / 2) * H_];
  const mouse = (type, x, y, o = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, pointerType: "mouse", ...o });
  const key = (type, code, k, vk) => page.send("Input.dispatchKeyEvent", { type, code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  const pad = (s) => page.evaluate(`Object.assign(window.__padStub, ${JSON.stringify(s)}), 1`);
  const noButtons = () => new Array(17).fill(false);
  const walk = async (on) => {
    if (input === "pad") await pad({ axes: [0, on ? -1 : 0, 0, 0] });
    else await key(on ? "keyDown" : "keyUp", "KeyW", "w", 87);
  };
  const hop = async () => {
    if (input === "pad") {
      await pad({ buttons: Object.assign(noButtons(), { 0: true }) });
      await sleep(60);
      await pad({ buttons: noButtons() });
    } else {
      await key("keyDown", "Space", " ", 32);
      await sleep(60);
      await key("keyUp", "Space", " ", 32);
    }
  };
  const yaw = async () => (await H("p.state()")).camera.yawDeg;
  /** Turns the camera about `deg` degrees by dragging (or the right stick); returns the turn. */
  const turn = async (deg) => {
    let last = await yaw();
    let turned = 0;
    for (let k = 0; k < 40 && Math.abs(turned) < deg - 4; k++) {
      if (input === "pad") {
        await pad({ axes: [0, 0, 1, 0] });
        await sleep(80);
        await pad({ axes: [0, 0, 0, 0] });
      } else {
        const step = Math.min(160, Math.max(20, (deg - Math.abs(turned)) * 3));
        await mouse("mouseMoved", cx, cy);
        await mouse("mousePressed", cx, cy, { button: "left", buttons: 1, clickCount: 1 });
        for (let i = 1; i <= 6; i++) {
          await mouse("mouseMoved", cx + (step * i) / 6, cy, { button: "left", buttons: 1 });
          await sleep(16);
        }
        await mouse("mouseReleased", cx + step, cy, { button: "left", buttons: 0, clickCount: 1 });
      }
      await sleep(60);
      const y = await yaw();
      let d = y - last;
      d -= Math.round(d / 360) * 360;
      turned += d;
      last = y;
    }
    return turned;
  };
  /** One doorway by real input; true when the knife made a door. */
  const cutOnce = async (i) => {
    const tilt = ((i * 7) % 5) * 0.06 - 0.12;
    if (input === "pad") {
      await pad({ buttons: Object.assign(noButtons(), { 6: true }) });
      await sleep(200);
      for (const f of [0.3, 0.7, 1, 1]) {
        await pad({ axes: [0, 0, tilt * 0.5 * f, -f] });
        await sleep(25);
      }
      await pad({ axes: [0, 0, 0, 0] });
      await sleep(150);
      await pad({ buttons: noButtons() });
    } else if (input === "mouse" && i % 3 === 2) {
      await key("keyDown", "KeyF", "f", 70);
      await sleep(150);
      await key("keyDown", "Space", " ", 32);
      await sleep(60);
      await key("keyUp", "Space", " ", 32);
      await sleep(120);
      await key("keyUp", "KeyF", "f", 70);
    } else {
      const A = await H(`p.knife.toScreen(${0.1 + tilt}, 0.15)`);
      const Z = await H(`p.knife.toScreen(${-0.1 - tilt}, 2.65)`);
      if (!A || !Z) return false;
      const [ax, ay] = toPx(A);
      const [zx, zy] = toPx(Z);
      let held = 1;
      if (input === "mouse") {
        await mouse("mouseMoved", cx, cy);
        await mouse("mousePressed", cx, cy, { button: "right", buttons: 2, clickCount: 1 });
        held = 3;
      } else await key("keyDown", "KeyF", "f", 70);
      await sleep(180);
      await mouse("mouseMoved", ax, ay, { buttons: held & 2 });
      await mouse("mousePressed", ax, ay, { button: "left", buttons: held, clickCount: 1 });
      for (let k = 1; k <= 14; k++) {
        await mouse("mouseMoved", ax + ((zx - ax) * k) / 14, ay + ((zy - ay) * k) / 14, { button: "left", buttons: held });
        await sleep(22);
      }
      await mouse("mouseReleased", zx, zy, { button: "left", buttons: held & 2, clickCount: 1 });
      await sleep(120);
      if (input === "mouse") await mouse("mouseReleased", cx, cy, { button: "right", buttons: 0, clickCount: 1 });
      else await key("keyUp", "KeyF", "f", 70);
    }
    await sleep(250);
    return true;
  };
  const waitFor = async (expr, ms) => {
    try {
      await page.waitFor(expr, ms);
      return true;
    } catch {
      return false;
    }
  };

  if (input === "pad") {
    await pad({ on: true });
    await page.evaluate(`window.dispatchEvent(new Event("gamepadconnected")), 1`);
    await sleep(100);
  }

  // The recording, the frame copies and the checks, drained as the session goes.
  const columns = await H("p.record.columns");
  const col = Object.fromEntries(columns.map((c, i) => [c, i]));
  const rows = [];
  const diffs = [];
  const snaps = [];
  let dropped = 0;
  const drain = async () => {
    for (const r of await H("p.record.drain()", 20000)) {
      rows.push(r);
      trace.write(JSON.stringify(r) + "\n");
    }
    const f = await H("p.frames.take()", 20000);
    for (const d of f.diffs) {
      diffs.push(d);
      diffLog.write(JSON.stringify(d) + "\n");
    }
    snaps.push(...f.snaps);
    dropped = f.dropped;
  };
  let draining = true;
  const drainLoop = (async () => {
    while (draining) {
      await sleep(1000);
      if (draining) await drain().catch((e) => log("drain", String(e).slice(0, 120)));
    }
  })();
  await H("p.checks.start()");
  await H("p.record.start()");
  await H("p.frames.start()");
  const events = () => H("window.__ws.portal.events");
  const checksNow = () => H("p.checks.report()");
  // --heap: how many of each kind of container the page holds (after the collection above).
  const heapCounts = async () => {
    const out = {};
    for (const name of [
      "Float32Array",
      "Uint8Array",
      "Uint16Array",
      "Uint32Array",
      "Int32Array",
      "Float64Array",
      "ArrayBuffer",
      "Map",
      "Set",
      "Array",
      "Function",
    ]) {
      const proto = await page.send("Runtime.evaluate", { expression: `${name}.prototype` });
      const q = await page.send("Runtime.queryObjects", { prototypeObjectId: proto.result.objectId });
      const r = await page.send("Runtime.callFunctionOn", {
        objectId: q.objects.objectId,
        functionDeclaration: "function () { let b = 0; for (const x of this) b += x.byteLength ?? x.length ?? x.size ?? 0; return [this.length, b]; }",
        returnByValue: true,
      });
      out[name] = r.result.value;
      await page.send("Runtime.releaseObject", { objectId: q.objects.objectId });
    }
    return out;
  };
  const heapSnapshot = async (file) => {
    const w = createWriteStream(file);
    const off = page.on((method, params) => method === "HeapProfiler.addHeapSnapshotChunk" && w.write(params.chunk));
    await page.send("HeapProfiler.enable");
    await page.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
    off();
    await new Promise((r) => w.end(r));
  };
  const rowsIn = (t0, t1) => rows.filter((r) => r[0] >= t0 && r[0] <= t1);

  // Baseline: ordinary walking, once the first world through is ready.
  await waitFor(`window.__ws.portal.events.some((e) => e.type === "ready")`, 60000);
  await sleep(500);
  const b0 = Date.now();
  await walk(true);
  await sleep(8000);
  await walk(false);
  const b1 = Date.now();
  await sleep(1200);
  await drain();
  const walkFrames = rowsIn(b0 + 500, b1).map((r) => r[col.frameMs]);
  const walkDiffs = diffs.filter((d) => d[0] >= b0 + 500 && d[0] <= b1 && !d[4]).map((d) => d[1]);
  const figSteps = (rs) => {
    const out = [];
    for (let k = 1; k < rs.length; k++)
      out.push(Math.hypot(rs[k][col.figVX] - rs[k - 1][col.figVX], rs[k][col.figVY] - rs[k - 1][col.figVY], rs[k][col.figVZ] - rs[k - 1][col.figVZ]));
    return out;
  };
  const baseline = {
    frames: walkFrames.length,
    frameP50: r3(median(walkFrames)),
    frameP95: r3(percentile(walkFrames, 95)),
    frameP99: r3(percentile(walkFrames, 99)),
    diffs: walkDiffs.length,
    diffP50: r3(median(walkDiffs)),
    diffP95: r3(percentile(walkDiffs, 95)),
    diffP99: r3(percentile(walkDiffs, 99)),
    figStepP99: r3(percentile(figSteps(rowsIn(b0 + 500, b1)), 99)),
  };
  summary.baseline = baseline;
  log("baseline", JSON.stringify(baseline));
  const scale = Math.max(1, baseline.frameP95 / 16.7);

  let memFirst = null;
  let memLast = null;
  let maxWorlds = 0;
  let turns = 0;
  // Crossings made (a world warmed for each): a doorway the figure stopped in makes none.
  let made = 0;
  for (let i = 0; i < total; i++) {
    const c = { i, ok: true, fails: [] };
    const fail = (why) => {
      c.ok = false;
      c.fails.push(why);
    };
    const tStart = Date.now();
    // Ready.
    if (!(await waitFor(`window.__ws.portal.events.filter((e) => e.type === "ready").length >= ${made + 1}`, 30000))) fail("not ready in 30 s");
    const evs0 = await events();
    const ready = evs0.filter((e) => e.type === "ready")[made];
    const warm = evs0.filter((e) => e.type === "warm")[made];
    const next = await H("window.__ws.portal.next");
    c.to = ready?.seed ?? null;
    c.from = await page.evaluate("window.__ws.seed");
    c.warm = {
      readyMs: r3(ready?.readyMs ?? NaN),
      longestSliceMs: next?.longestSliceMs ?? null,
      frames: next?.frames ?? null,
      builds: next?.builds?.length ?? null,
      genWallMs: next?.genWallMs ?? null,
      readMs: next?.readMs ?? null,
      laps: next?.laps ?? null,
    };
    const builtAtReady = ((await H("window.__ws.worlds()")) ?? []).find((w) => w.seed === c.to)?.built ?? null;
    if (!(c.warm.readyMs <= BOUNDS.readyMs * scale)) fail(`ready ${c.warm.readyMs} ms`);
    if (!(c.warm.longestSliceMs <= BOUNDS.sliceMs)) fail(`warm slice ${c.warm.longestSliceMs} ms`);
    const checks0 = await checksNow();

    // The doorway.
    let cut = null;
    for (let attempt = 0; attempt <= 6; attempt++) {
      const before = await H("p.knife.state()");
      await cutOnce(i);
      const after = await H("p.knife.state()");
      const kind = after.last?.kind ?? null;
      if (kind === "refused" || after.cuts === before.cuts) {
        turns++;
        await turn(70);
        continue;
      }
      cut = { kind, length: r3(after.last.length), angle: r3(after.last.angle), attempts: attempt + 1 };
      if (kind === "door") break;
      // A window or a scratch: the next cut seals it.
      await sleep(300);
    }
    c.cut = cut;
    if (cut?.kind !== "door") {
      fail(`no doorway (${cut?.kind ?? "refused"})`);
      crossings.push(c);
      failed++;
      log(`#${i}`, "FAIL", c.fails.join("; "));
      await turn(90);
      continue;
    }
    if (!(await waitFor(`(window.__ws.portal.state() || {}).showing`, 6000))) fail("portal not showing");
    await sleep(1200);
    c.compare = await H("window.__ws.portal.compare()", 30000);
    if (c.compare?.showing) {
      c.compare = { ...c.compare, meanDiff: r3(c.compare.meanDiff), over24: r3(c.compare.over24) };
      if (!(c.compare.p95 <= BOUNDS.compareP95)) fail(`compare p95 ${c.compare.p95}`);
      if (!(c.compare.mask.outside <= BOUNDS.maskOutside)) fail(`mask outside ${r3(c.compare.mask.outside)}`);
      if (!(c.compare.mask.covered >= BOUNDS.maskCovered)) fail(`mask covers ${r3(c.compare.mask.covered)}`);
    } else fail("compare: not showing");

    // Through.
    const cross0 = await H("window.__ws.crossing().swaps");
    await page.evaluate(`Object.assign(window.__xt, { arm: true, approach: 0, plane: 0, near: 0 }), 1`);
    const hopping = i % 5 === 4;
    await walk(true);
    const tWalk = Date.now();
    let hopped = false;
    while (Date.now() - tWalk < 15000) {
      const st = JSON.parse(await page.evaluate(`JSON.stringify({ near: window.__xt.near, cam: window.__ws.crossing().swaps.camera })`));
      if (hopping && !hopped && st.near) {
        await hop();
        hopped = true;
      }
      if (st.cam > cross0.camera) break;
      await sleep(hopping && !hopped ? 15 : 60);
    }
    const swapped = (await H("window.__ws.crossing().swaps")).camera > cross0.camera;
    if (swapped) made++;
    else {
      fail("camera didn't cross in 15 s");
      // Where it stopped, for the report; then back out of the doorway and on to the next.
      c.stall = { crossing: await H("window.__ws.crossing()"), rift: await H("window.__ws.riftDebug()") };
      await H("p.frames.snap('stall')");
      await walk(false);
      await page.evaluate(`window.__xt.arm = false, 1`);
      await key("keyDown", "KeyS", "s", 83);
      await sleep(1500);
      await key("keyUp", "KeyS", "s", 83);
      await H("p.frames.flush()", 30000);
      await drain();
      for (const sn of snaps.splice(0).filter((x) => x.t >= tStart))
        writeFileSync(join(out, "strips", `${String(i).padStart(2, "0")}-${sn.tag}.jpg`), Buffer.from(sn.url.split(",")[1], "base64"));
      crossings.push(c);
      failed++;
      log(`#${i}`, "FAIL", c.fails.join("; "), JSON.stringify(c.stall.rift?.feet ?? null));
      continue;
    }
    c.hop = hopping ? hopped : null;
    // On until the doorway shot lets go.
    await waitFor(`(() => { const c = window.__ws.crossing(); return c.phase === "none" || !c.rift || c.rift.camera.s > 4.3; })()`, 6000);
    await walk(false);
    await page.evaluate(`window.__xt.arm = false, 1`);
    await waitFor(`window.__ws.crossing().door < 0.05`, 3000);
    // Look back.
    c.lookBack = r3(await turn(180));
    await sleep(250);
    await H("p.frames.snap('back')");
    // Mid-stitch, then the world behind let go.
    const healAt = await waitFor(`window.__xt.knife.some((k) => k[2] && k[0] > ${tWalk})`, 12000);
    if (healAt) {
      const hk = (await H("window.__xt.knife")).find((k) => k[2] && k[0] > tWalk);
      await sleep(Math.max(0, hk[0] + 1200 - Date.now()));
      await H("p.frames.snap('stitch')");
    }
    await waitFor(`window.__ws.portal.events.some((e) => e.type === "free" && e.seed === ${c.from} && e.t > ${tWalk})`, BOUNDS.stitchMs);
    await sleep(600);
    // Every frame copied so far in (the worker may be behind), so the strip and diffs are whole.
    await H("p.frames.flush()", 30000);
    await drain();

    // Measures.
    const evs = (await events()).filter((e) => e.t >= tStart);
    const fx = evs.find((e) => e.type === "cross" && e.who === "figure" && e.to === c.to);
    const cxe = evs.find((e) => e.type === "cross" && e.who === "camera" && e.to === c.to);
    const free = evs.find((e) => e.type === "free" && e.seed === c.from);
    const tF = fx?.t ?? NaN;
    const tC = cxe?.t ?? NaN;
    c.swaps = { figure: tF, camera: tC, afterFigureMs: r3(tC - tF), back: (await H("window.__ws.crossing().swaps")).back - cross0.back };
    if (!fx) fail("no figure swap");
    if (!cxe) fail("no camera swap");
    const win = rowsIn(tF - 1000, tC + 1000);
    const fr = win.map((r) => r[col.frameMs]);
    c.frames = { n: fr.length, max: r3(Math.max(...fr)), p95: r3(percentile(fr, 95)), over25: fr.filter((x) => x > 25).length };
    c.events = evs.map((e) => [e.type, e.who ?? e.seed ?? null, r3(e.t - tF)]);
    c.drops = win.filter((r) => r[col.frameMs] > 25).map((r) => r3(r[col.t] - tF));
    if (!(c.frames.max <= BOUNDS.frameMs)) fail(`frame ${c.frames.max} ms near the swaps`);
    if (!(c.frames.p95 <= baseline.frameP95 + BOUNDS.p95Over)) fail(`p95 ${c.frames.p95} ms near the swaps`);
    const lts = (await H("window.__longTasks")).filter(([t, ms]) => t + ms >= tF - 1000 && t <= tC + 1000);
    c.longTasks = lts;
    if (lts.length) fail(`${lts.length} long task(s) near the swaps`);
    // The swap frames: the first row at or after each swap, and its change from the frame before.
    const swapRow = (swCol, before) => win.findIndex((r) => r[col[swCol]] > before);
    const atSwap = (k) => {
      if (k < 1) return null;
      const r = win[k];
      const q = win[k - 1];
      const step = Math.hypot(r[col.figVX] - q[col.figVX], r[col.figVY] - q[col.figVY], r[col.figVZ] - q[col.figVZ]);
      const d = diffs.find((x) => x[0] >= r[0] - 1);
      const d2 = diffs.find((x) => x[0] > (d?.[0] ?? Infinity));
      const around = diffs.filter((x) => Math.abs(x[0] - r[0]) >= 40 && Math.abs(x[0] - r[0]) <= 300).map((x) => x[1]);
      return {
        t: r[0],
        frameMs: r3(r[col.frameMs]),
        figStep: r3(step),
        vyJump: r3(Math.abs(r[col.vy] - q[col.vy])),
        diff: d ? r3(Math.max(d[1], d2?.[1] ?? 0)) : null,
        around: around.length ? r3(percentile(around, 50)) : null,
        hidden: d ? !!d[4] : null,
      };
    };
    const kF = swapRow("swapsF", cross0.figure);
    const kC = swapRow("swapsC", cross0.camera);
    c.atFigure = atSwap(kF);
    c.atCamera = atSwap(kC);
    const stepP99 = percentile(figSteps(win), 99);
    for (const [name, a] of [
      ["figure", c.atFigure],
      ["camera", c.atCamera],
    ]) {
      if (!a) {
        fail(`no ${name} swap frame`);
        continue;
      }
      if (a.diff === null) fail(`no copy of the ${name} swap frame`);
      else if (!a.hidden && a.diff > Math.max(baseline.diffP99, a.around ?? 0) * BOUNDS.diffOver)
        fail(`${name} swap frame change ${a.diff} (around ${a.around})`);
      if (a.figStep > Math.max(baseline.figStepP99, stepP99) * BOUNDS.poseStep + 0.02) fail(`${name} swap figure step ${a.figStep} m`);
      if (name === "figure" && a.vyJump > BOUNDS.vyStep) fail(`vy jump ${a.vyJump} m/s`);
    }
    // The height difference eases out; never a step.
    const hr = rowsIn(tF, tF + 2000);
    let hStep = 0;
    for (let k = 1; k < hr.length; k++) hStep = Math.max(hStep, Math.abs(hr[k][col.heightOff] - hr[k - 1][col.heightOff]));
    const hLate = Math.max(0, ...hr.filter((r) => r[0] >= tF + 350).map((r) => Math.abs(r[col.heightOff])));
    c.height = { first: r3(hr[0]?.[col.heightOff] ?? NaN), step: r3(hStep), after350: r3(hLate) };
    if (hLate > BOUNDS.heightOff) fail(`height offset ${r3(hLate)} m after 0.35 s`);
    if (hStep > BOUNDS.heightStep) fail(`height step ${r3(hStep)} m`);
    const clip = rowsIn(tStart, Date.now())
      .map((r) => r[col.clipOff])
      .filter(Number.isFinite);
    c.clipOff = r3(Math.max(0, ...clip.map(Math.abs)));
    if (c.clipOff > BOUNDS.clipOff) fail(`clip plane ${c.clipOff} m off`);
    // The rift behind: open, then stitched, then its world let go.
    const kn = (await H("window.__xt.knife")).filter((k) => k[0] >= tC);
    const heal = kn.find((k) => k[2]);
    const shut = heal ? kn.find((k) => k[0] > heal[0] && !k[2] && k[1] === null) : null;
    c.behind = {
      openMs: heal ? heal[0] - tC : null,
      stitchMs: shut && heal ? shut[0] - heal[0] : null,
      freeMs: free ? free.t - tC : null,
      freeAfterStitch: free && shut ? free.t >= shut[0] - 50 : null,
    };
    if (!(c.behind.openMs >= BOUNDS.openMs)) fail(`rift behind open ${c.behind.openMs} ms`);
    if (!free) fail("world behind not let go");
    else if (c.behind.freeAfterStitch === false || (heal && free.t < heal[0])) fail("world behind let go before the stitch");
    // Built the same as at ready.
    const builtNow = ((await H("window.__ws.worlds()")) ?? []).find((w) => w.seed === c.to)?.built ?? null;
    c.built = { atReady: builtAtReady, now: builtNow };
    if (JSON.stringify(builtAtReady) !== JSON.stringify(builtNow)) fail("built differs from ready");
    // The checks.
    const checks1 = await checksNow();
    c.checks = Object.fromEntries(
      Object.entries(checks1.counts)
        .filter(([k, v]) => v !== (checks0.counts[k] ?? 0))
        .map(([k, v]) => [k, v - (checks0.counts[k] ?? 0)]),
    );
    if (checks1.total !== checks0.total) {
      fail(`checks ${JSON.stringify(c.checks)}`);
      c.checkFirst = Object.fromEntries(Object.keys(c.checks).map((k) => [k, checks1.firstEach?.[k] ?? null]));
    }
    // Wear.
    // Collected first, so the heap is what's held, not what's waiting for the collector.
    await page.send("HeapProfiler.collectGarbage");
    const mem = await H("window.__ws.memory()");
    if (i === 0) memFirst = mem;
    memLast = mem;
    maxWorlds = Math.max(maxWorlds, checks1.extremes?.maxWorlds ?? 0, mem.worlds);
    c.memory = mem;
    if (wantHeap) {
      c.heap = await heapCounts();
      if (i === 1 || i === total - 1) await heapSnapshot(join(out, `heap-${i}.heapsnapshot`));
    }
    // The strip.
    const mine = snaps.splice(0).filter((s) => s.t >= tStart);
    c.strip = [];
    for (const s of mine) {
      const name = `${String(i).padStart(2, "0")}-${s.tag}.jpg`;
      writeFileSync(join(out, "strips", name), Buffer.from(s.url.split(",")[1], "base64"));
      c.strip.push({ tag: s.tag, t: s.t, file: name });
    }
    const tags = new Set(c.strip.map((s) => s.tag));
    for (const t of ["approach", "plane", "figure", "camera", "after", "back", "stitch"]) if (!tags.has(t)) fail(`strip: no ${t} frame`);
    if (!c.ok) failed++;
    crossings.push(c);
    log(
      `#${i}`,
      c.ok ? "ok" : "FAIL",
      `${c.from}->${c.to}`,
      "frames max",
      c.frames.max,
      "p95",
      c.frames.p95,
      "diff F/C",
      c.atFigure?.diff,
      c.atCamera?.diff,
      "behind",
      c.behind.openMs,
      c.behind.stitchMs,
      c.ok ? "" : c.fails.join("; "),
    );
    writeFileSync(join(out, "crossings.json"), JSON.stringify(crossings, null, 1));
  }

  // Wear: the last crossing against the first.
  summary.wear = { first: memFirst, last: memLast, maxWorlds };
  if (memFirst && memLast) {
    const grow = (a, b2, k) => (b2 ?? 0) <= (a ?? 0) * k + 2;
    summary.wear.ok =
      memLast.jsHeap <= memFirst.jsHeap * BOUNDS.heapGrowth &&
      grow(memFirst.renderer.geometries, memLast.renderer.geometries, BOUNDS.gpuGrowth) &&
      grow(memFirst.renderer.textures, memLast.renderer.textures, BOUNDS.gpuGrowth) &&
      grow(memFirst.pipelines, memLast.pipelines, BOUNDS.gpuGrowth) &&
      grow(memFirst.programs, memLast.programs, BOUNDS.gpuGrowth);
  }
  if (maxWorlds > BOUNDS.worlds) summary.wear.ok = false;
  draining = false;
  await drainLoop;
  await H("p.frames.flush()", 30000);
  await drain();
  summary.framesDropped = dropped;
  summary.turns = turns;
  summary.pageErrors = page.logs.filter((l) => /exception|error/i.test(l));
  summary.checks = await checksNow();
} finally {
  summary.power.push(power());
  summary.crossed = crossings.length;
  summary.failed = failed;
  summary.ok = crossings.length === total && failed === 0 && summary.wear?.ok !== false && !summary.pageErrors?.length;
  summary.endedAt = new Date().toISOString();
  writeFileSync(join(out, "crossings.json"), JSON.stringify(crossings, null, 1));
  writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 1));
  trace.end();
  diffLog.end();
  await screencast?.stop();
  if (video) summary.video = await video.end();
  await b.close();
}
log("crossed", summary.crossed, "failed", summary.failed, "wear", summary.wear?.ok, "errors", summary.pageErrors?.length ?? "?");
process.exit(summary.ok ? 0 : 1);
