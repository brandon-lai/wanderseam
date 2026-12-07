#!/usr/bin/env node
// The walker's physics build, timed job by job in Node, and the land's tiling checked for
// seams: the build each way (one height field with one index step at the end, as Phase 2
// had it, and the tiled build with a step after every job), its time by kind and its
// longest job; then a capsule walked along straight lines that cross a tile border, and
// every step of each walk replayed in both builds from the same state. Even off the borders
// a step now and then parts them by a centimetre or two (the controller's snap and autostep
// switch on rounding), so a seam shows as border steps parting more often than the rest. (Whole walks drift apart from the first step either way, since tile-local
// heights round differently, so their end points say nothing about seams: walkDriftM.)
//
//   node tools/physics-bench.mjs [--seeds=a,b,c] [--tiles=8] [--lines=400] [--out=FILE.json]
//
// Node's times stand for the browser's only roughly (the same WASM, another host); the
// browser's own are in ws.handover. Exits 1 if border steps part the builds by over 2 mm more than twice as often as other
// steps (plus 1 in 1000).

import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const arg = (name, dflt) => {
  const a = process.argv.find((s) => s.startsWith(`--${name}=`));
  return a ? a.slice(a.indexOf("=") + 1) : dflt;
};
const root = resolve(import.meta.dirname, "..");
const seeds = arg("seeds", "648952733,3059416663,1364720543").split(",").map(Number);
const tiles = Number(arg("tiles", "8"));
const lines = Number(arg("lines", "400"));
const out = arg("out", "");
// A step where the two builds put the walker more than 2 mm apart.
const SEAM_M = 0.002;

const { generate } = await import(join(root, "src/world/generate.ts"));
const { physicsBuild, CAPSULE, CAPSULE_LIFT, WALKER_QUERY } = await import(join(root, "src/play/physics.ts"));
const { NEAR } = await import(join(root, "src/world/types.ts"));
const R = (await import("@dimforge/rapier3d-compat")).default;
await R.init();

function build(world, opts) {
  const b = physicsBuild(R, world, world.arrival.figure, opts);
  const per = [];
  let a = performance.now();
  // next() runs one job; time each one from outside too, index steps included.
  while (b.next()) {
    const t = performance.now();
    per.push(t - a);
    a = t;
  }
  per.push(performance.now() - a);
  const p = b.done();
  per.sort((x, y) => y - x);
  return { p, stats: { workMs: p.buildMs, longestJobMs: p.longestJobMs, jobs: b.jobs, top5: per.slice(0, 5).map((v) => +v.toFixed(2)), stageMs: Object.fromEntries(Object.entries(p.stageMs).map(([k, v]) => [k, +v.toFixed(2)])) } };
}

/** A walker from a to b at 1.4 m/s on 60 Hz steps, with gravity, as player.ts moves it.
 * Each point carries the fall speed it left with, so a step can be replayed from it. */
function walk(p, a, b, ground) {
  const { walker } = p;
  walker.setTranslation({ x: a[0], y: ground(a[0], a[1]) + CAPSULE_LIFT + 0.02, z: a[1] }, true);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const steps = Math.ceil(len / (V * DT));
  const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  let vy = 0;
  const track = [];
  for (let i = 0; i < steps; i++) {
    vy = step(p, d, vy);
    const q = walker.translation();
    track.push([q.x, q.y, q.z, vy]);
  }
  return track;
}
const DT = 1 / 60;
const V = 1.4;
/** One step of the walker along d from where it stands; returns the new fall speed. */
function step(p, d, vy) {
  const { walker, controller } = p;
  vy = Math.max(vy - 9.81 * DT, -20);
  controller.computeColliderMovement(walker, { x: d[0] * V * DT, y: vy * DT, z: d[1] * V * DT }, undefined, WALKER_QUERY);
  const m = controller.computedMovement();
  const t = walker.translation();
  walker.setTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z }, true);
  return controller.computedGrounded() ? 0 : vy;
}
/** Both builds' one step from the same place: how far apart they put the walker. */
function stepApart(pa, pb, at, d, vy) {
  const res = [];
  for (const p of [pa, pb]) {
    p.walker.setTranslation({ x: at[0], y: at[1], z: at[2] }, true);
    step(p, d, vy);
    const q = p.walker.translation();
    res.push([q.x, q.y, q.z]);
  }
  return Math.hypot(res[0][0] - res[1][0], res[0][1] - res[1][1], res[0][2] - res[1][2]);
}

const report = [];
let failed = false;
for (const seed of seeds) {
  const { world } = generate(seed);
  const one = build(world, { tiles: 1, stepEach: false });
  const tiled = build(world, { tiles, stepEach: true });
  // Lines a few metres long across a border, near the walkable middle, from a fixed stream.
  let st = seed >>> 0;
  const rnd = () => ((st = (Math.imul(st ^ (st >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0) / 2 ** 32);
  const span = ((NEAR.n - 1) / tiles) * NEAR.step;
  const n = NEAR.n;
  const ground = (x, z) => {
    const ix = Math.round((x + NEAR.half) / NEAR.step);
    const iz = Math.round((z + NEAR.half) / NEAR.step);
    return world.near.h[Math.min(n - 1, Math.max(0, iz)) * n + Math.min(n - 1, Math.max(0, ix))];
  };
  const tileOf = (v) => Math.floor((v + NEAR.half) / span);
  const near = (v) => {
    const r = (((v + NEAR.half) % span) + span) % span;
    return Math.min(r, span - r) < CAPSULE.radius + 0.1;
  };
  let border = 0;
  let off = 0;
  let borderSteps = 0;
  let offSteps = 0;
  let borderOver = 0;
  let offOver = 0;
  let drift = 0;
  for (let l = 0; l < lines; l++) {
    // A border within ±300 m of the middle, crossed at a random place and angle.
    const k = Math.round((rnd() * 2 - 1) * Math.floor(300 / span));
    const along = (rnd() * 2 - 1) * 300;
    const ang = (rnd() - 0.5) * Math.PI * 0.9;
    const L = 3 + rnd() * 3;
    const across = rnd() < 0.5;
    const c = [k * span, along];
    let d = [Math.cos(ang), Math.sin(ang)];
    let a = [c[0] - d[0] * L, c[1] - d[1] * L];
    let b = [c[0] + d[0] * L, c[1] + d[1] * L];
    if (!across) {
      a = [a[1], a[0]];
      b = [b[1], b[0]];
      d = [d[1], d[0]];
    }
    const ta = walk(one.p, a, b, ground);
    const tb = walk(tiled.p, a, b, ground);
    for (let i = 0; i < ta.length; i++) drift = Math.max(drift, Math.hypot(ta[i][0] - tb[i][0], ta[i][1] - tb[i][1], ta[i][2] - tb[i][2]));
    // Replay every step of the tiled walk in both builds from the same state: at a border
    // (the capsule over one, or the step crossing one) a seam would show as a jolt.
    for (let i = 1; i < tb.length; i++) {
      const at = tb[i - 1];
      const nx = at[0] + d[0] * V * DT;
      const nz = at[2] + d[1] * V * DT;
      const onBorder = near(at[0]) || near(at[2]) || tileOf(nx) !== tileOf(at[0]) || tileOf(nz) !== tileOf(at[2]);
      const gap = stepApart(one.p, tiled.p, at, d, at[3]);
      if (onBorder) {
        borderSteps++;
        if (gap > SEAM_M) borderOver++;
        border = Math.max(border, gap);
      } else {
        offSteps++;
        if (gap > SEAM_M) offOver++;
        off = Math.max(off, gap);
      }
    }
  }
  const borderRate = borderOver / Math.max(1, borderSteps);
  const offRate = offOver / Math.max(1, offSteps);
  // A seam shows as border steps parting more often than steps elsewhere: allow twice the
  // off-border rate plus 1 in 1000.
  const seam = borderRate > 2 * offRate + 0.001;
  if (seam) failed = true;
  report.push({
    seed,
    single: one.stats,
    tiled: tiled.stats,
    seams: {
      lines,
      borderSteps,
      offSteps,
      borderRateOver2mm: +borderRate.toFixed(5),
      offRateOver2mm: +offRate.toFixed(5),
      worstBorderStepM: +border.toFixed(5),
      worstOffStepM: +off.toFixed(5),
      walkDriftM: +drift.toFixed(3),
      seam,
    },
  });
  one.p.free();
  tiled.p.free();
  console.log(JSON.stringify(report.at(-1)));
}
if (out) writeFileSync(out, JSON.stringify({ tiles, lines, report }, null, 2));
process.exit(failed ? 1 : 0);
