#!/usr/bin/env node
// Phase 1's ship captures (build skill §5): the game's states at three widths, on WebGPU and
// on WebGL2, driven through the test hook the way a player gets there.
//
//   node tools/p1-captures.mjs --out=DIR [--url=http://localhost:5392/] [--seed=S]
//        [--widths=1440,768,390] [--backends=webgpu,webgl2]
//
// Per backend and width (1440×900, 768×1024, 390×844, all at DPR 1), one page:
//   arrival  the composed view the world opens on, before any input
//   walk     2.5 s into holding W, the follow camera behind the walker
//   poi      walking up to the landmark, the lone tree, from 44 m out
//   accent   walking up to the point of interest the rucksack (the warm accent) rests against
//   sit      E at a bench (or the foot of the tree), 3 s into the camera's pull-back
//   wide     standing still 14 s: the idle drift into the wide shot of the nearest view
//   edge     standing at edge distance 535 m, facing out, where the painting runs out
// then a second page with prefers-reduced-motion: reduce:
//   reduced-arrival, reduced-walk, reduced-sit (the sit shot is a cut there)
// Each capture is the next screencast frame (the composited page, JPEG q90). A settled
// reduced-motion scene draws no new frame, so there it is a screenshot of the page ("via").
// Its line in DIR/captures.json has the hook's state: backend, camera mode, feet, edge.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openBrowser, hook, waitPlay, startScreencast, gameUrl, sleep, r3, loadavg } from "./play-lib.mjs";

const arg = (name, dflt) => {
  const a = process.argv.find((s) => s === `--${name}` || s.startsWith(`--${name}=`));
  if (!a) return dflt;
  return a.includes("=") ? a.slice(a.indexOf("=") + 1) : true;
};
const out = arg("out");
if (!out) {
  console.error("usage: node tools/p1-captures.mjs --out=DIR [--url=…] [--seed=S] [--widths=1440,768,390] [--backends=webgpu,webgl2]");
  process.exit(2);
}
const base = arg("url", "http://localhost:5392/");
const seed = Number(arg("seed", 648952733));
const SIZES = { 1440: [1440, 900], 768: [768, 1024], 390: [390, 844] };
const widths = String(arg("widths", "1440,768,390")).split(",").map(Number);
const backends = String(arg("backends", "webgpu,webgl2")).split(",");
const DEG = Math.PI / 180;
mkdirSync(out, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const shots = [];

async function open(b, w, backend, reduced) {
  const [width, height] = SIZES[w];
  const page = await b.page({ width, height, dpr: 1, reduced });
  await page.goto(gameUrl(base, { seed, gl: backend === "webgl2" ? "2" : null }));
  await waitPlay(page);
  const sc = await startScreencast(page, { width, height, quality: 90 });
  const got = await page.evaluate("window.__ws.backend");
  const want = backend === "webgl2" ? "WebGL2" : "WebGPU";
  if (got !== want) throw new Error(`wanted ${want}, got ${got}`);
  return { page, sc, H: hook(page), w, backend, reduced };
}

async function keep(o, name) {
  let buf;
  let via = "screencast";
  try {
    buf = (await o.sc.next(Date.now() + 30, 4000)).buf;
  } catch {
    // Under reduced motion a settled scene draws no new frame (main.ts draws only on
    // change), so the screencast stays quiet: what is on screen is already the shot.
    buf = await o.page.shot(null, { format: "jpeg", quality: 90 });
    via = "screenshot";
  }
  const file = `${o.backend}-${o.w}-${name}.jpg`;
  writeFileSync(join(out, file), buf);
  const s = await o.H("p.state()");
  const line = { file, via, backend: o.backend, width: o.w, reduced: o.reduced, mode: s.camera.mode, feet: s.feet, edge: s.edge, sitting: !!s.sitting, speed: s.speed };
  shots.push(line);
  log(file, line.mode, "edge", r3(s.edge));
  return line;
}

const hold = async (o, code, ms) => {
  await o.H(`p.key(${JSON.stringify(code)}, true)`);
  await sleep(ms);
};

/** A point on the ray from the origin at `angle` whose edge distance is `e`. */
async function onEdge(H, angle, e) {
  let lo = 0;
  let hi = 900;
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2;
    if ((await H(`p.edge(${Math.cos(angle) * mid}, ${Math.sin(angle) * mid})`)) < e) lo = mid;
    else hi = mid;
  }
  const r = (lo + hi) / 2;
  return [Math.cos(angle) * r, Math.sin(angle) * r];
}

async function sitShot(o, name) {
  const seats = await o.H("p.seats()");
  const seat = seats.find((s) => s.kind === "bench") ?? seats.find((s) => s.kind === "foot") ?? seats[0];
  const f = seat.facing;
  // Stand a step in front of the seat, facing it, then press E.
  await o.H(`p.place(${seat.pos[0] + Math.cos(f) * 0.9}, ${seat.pos[2] + Math.sin(f) * 0.9}, ${r3(f / DEG + 180)})`);
  await sleep(600);
  await o.H("p.tap('KeyE', 90)");
  await sleep(3200);
  const line = await keep(o, name);
  await o.H("p.tap('KeyE', 90)");
  await sleep(1200);
  return { ...line, seat: seat.kind };
}

const b = await openBrowser();
try {
  for (const backend of backends) {
    for (const w of widths) {
      log("—", backend, w, "load", loadavg().join(" "));
      let o = await open(b, w, backend, false);
      await sleep(1500);
      await keep(o, "arrival");
      await hold(o, "KeyW", 2500);
      await keep(o, "walk");
      await o.H("p.release()");
      await sleep(800);

      const accent = await o.H("p.accent()");
      const pois = await o.H("p.pois()");
      // Walk toward `poi` for 3 s from `d` m out on the rucksack's side of it.
      const approach = async (poi, d, name) => {
        const ax = accent.pos[0] - poi.pos[0];
        const az = accent.pos[2] - poi.pos[2];
        const al = Math.hypot(ax, az) || 1;
        await o.H(`p.place(${poi.pos[0] + (ax / al) * d}, ${poi.pos[2] + (az / al) * d}, ${r3(Math.atan2(-az, -ax) / DEG)})`);
        await sleep(800);
        await hold(o, "KeyW", 3000);
        await keep(o, name);
        await o.H("p.release()");
        await sleep(800);
      };
      // The point of interest is the landmark, the lone tree; the warm accent gets its own.
      await approach(pois.find((q) => q.kind === "lone-tree") ?? pois[0], 44, "poi");
      await approach(pois[accent.poi] ?? pois[0], 14, "accent");

      await sitShot(o, "sit");

      await o.H("p.release()");
      await sleep(14000);
      await keep(o, "wide");

      const angle = 30 * DEG;
      const [ex, ez] = await onEdge(o.H, angle, 535);
      await o.H(`p.place(${ex}, ${ez}, 30)`);
      await sleep(1800);
      await keep(o, "edge");
      await o.sc.stop?.();
      await o.page.close?.();

      o = await open(b, w, backend, true);
      await sleep(1000);
      await keep(o, "reduced-arrival");
      await hold(o, "KeyW", 2500);
      await keep(o, "reduced-walk");
      await o.H("p.release()");
      await sleep(800);
      await sitShot(o, "reduced-sit");
      await o.sc.stop?.();
      await o.page.close?.();
    }
  }
} finally {
  await b.close();
  writeFileSync(join(out, "captures.json"), JSON.stringify({ seed, base, at: new Date().toISOString(), load: loadavg(), shots }, null, 1));
}
