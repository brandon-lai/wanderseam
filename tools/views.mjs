#!/usr/bin/env node
// The Phase 1 gate's coverage sweep and planted frames for one seed
// (docs/gates/phase-1-preregistration.md).
//
//   node tools/views.mjs --seed=S --out=DIR [--url=http://localhost:5391/] [--spacing=200]
//        [--edge=555] [--band=0.085,0.115] [--no-sweep] [--no-plants]
//
// Sweep: the walker stands at every point of a square grid over the core, centred on the
// origin (spacing metres; 200 gives x, z ∈ {−400, −200, 0, 200, 400}, 25 points) facing three
// headings 120° apart from a seeded offset, then at eight points on the edge band (edge distance --edge:
// the four sides and four diagonals), facing outward and along the edge. The follow camera
// snaps behind at its defaults; after a second's settle the next screencast frame is kept.
// The hook's automated checks run throughout, and the image checks run on every kept frame.
//
// Plants (frames that must be flagged): the camera inside a rock (posed 0.25 m off the
// boulder's surface, within the 0.3 m near plane, looking 50° off its inward normal), a hole in the land between the camera
// and the figure (?hole=, 8 m across, centred 8 m from the figure toward the camera), the painterly
// pipeline off (?painterly=0) and the ground stripped of flora (?flora=0), each at a seeded
// spot at least 60 m from every sweep point. Every frame comes through the same screencast
// JPEG as the walks' samples.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openBrowser, hook, waitPlay, startScreencast, prng, loadavg, gitSha, gameUrl, sleep, r3 } from "./play-lib.mjs";
import { frameStats, analyze } from "./frame-checks.mjs";

const arg = (name, dflt) => {
  const a = process.argv.find((s) => s === `--${name}` || s.startsWith(`--${name}=`));
  if (!a) return dflt;
  return a.includes("=") ? a.slice(a.indexOf("=") + 1) : true;
};
const seed = Number(arg("seed"));
const out = arg("out");
if (!Number.isFinite(seed) || !out) {
  console.error("usage: node tools/views.mjs --seed=S --out=DIR [--url=…] [--spacing=200] [--edge=555] [--band=a,b] [--no-sweep] [--no-plants]");
  process.exit(2);
}
const base = arg("url", "http://localhost:5391/");
const spacing = Number(arg("spacing", 200));
const edgeE = Number(arg("edge", 555));
const band = String(arg("band", "0.085,0.115")).split(",").map(Number);
const doSweep = !arg("no-sweep", false);
const doPlants = !arg("no-plants", false);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const DEG = Math.PI / 180;

mkdirSync(join(out, "sweep"), { recursive: true });
mkdirSync(join(out, "plants"), { recursive: true });

const R = prng(seed ^ 0x5ee9);
const half = 520;
const grid = [];
const n = Math.floor((2 * half) / spacing);
for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) grid.push([r3((i - (n - 1) / 2) * spacing), r3((j - (n - 1) / 2) * spacing)]);

const b = await openBrowser();
const summary = { seed, sha: gitSha(), spacing, edge: edgeE, band, startedAt: new Date().toISOString(), load: [loadavg()] };

async function open(params) {
  const page = await b.page({ width: 1440, height: 900, dpr: 1 });
  await page.goto(gameUrl(base, { seed, ...params }));
  await waitPlay(page);
  const sc = await startScreencast(page);
  return { page, H: hook(page), sc };
}

/** The next screencast frame after now (a fresh one), or a q85 screenshot if none comes. */
async function frame(o) {
  try {
    return (await o.sc.next(Date.now() + 30, 4000)).buf;
  } catch {
    return await o.page.shot(null, { format: "jpeg", quality: 85 });
  }
}

const brief = (s) => ({ feet: s.feet, edge: s.edge, facingDeg: s.facingDeg, camera: { eye: s.camera.eye, pitchDeg: s.camera.pitchDeg, headingDeg: s.camera.headingDeg, fov: s.camera.fov, mode: s.camera.mode, cleared: s.camera.cleared, posed: s.camera.posed } });

async function keep(o, file) {
  const buf = await frame(o);
  writeFileSync(join(out, file), buf);
  const s = await o.H("p.state()");
  const image = analyze(await frameStats(buf), s.camera.pitchDeg, s.camera.fov);
  return { file, state: brief(s), image };
}

/** A point on the ray from the origin at `angle` whose edge distance is `e` (bisection). */
async function onEdge(H, angle, e) {
  let lo = 0;
  let hi = 900;
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2;
    const v = await H(`p.edge(${Math.cos(angle) * mid}, ${Math.sin(angle) * mid})`);
    if (v < e) lo = mid;
    else hi = mid;
  }
  const r = (lo + hi) / 2;
  return [r3(Math.cos(angle) * r), r3(Math.sin(angle) * r)];
}

try {
  let o = await open({});
  const world = await o.H("p.world()");
  summary.hash = world.hash;
  summary.genMs = world.genMs;

  if (doSweep) {
    await o.H(`p.checks.start(${JSON.stringify(band)})`);
    const views = [];
    let i = 0;
    for (const [x, z] of grid) {
      const off = R.range(0, 120);
      for (const h of [off, off + 120, off + 240]) {
        await o.H(`p.place(${x}, ${z}, ${r3(h)})`);
        await sleep(1000);
        const file = `sweep/${String(i).padStart(3, "0")}.jpg`;
        views.push({ i, kind: "core", at: [x, z], facing: r3(h), ...(await keep(o, file)) });
        i++;
      }
    }
    for (let k = 0; k < 8; k++) {
      const angle = k * 45 * DEG;
      const [x, z] = await onEdge(o.H, angle, edgeE);
      for (const [name, h] of [
        ["outward", k * 45],
        ["along", k * 45 + 90],
      ]) {
        await o.H(`p.place(${x}, ${z}, ${h})`);
        await sleep(1000);
        const file = `sweep/${String(i).padStart(3, "0")}.jpg`;
        views.push({ i, kind: `edge-${name}`, at: [x, z], facing: h, ...(await keep(o, file)) });
        i++;
      }
    }
    const checks = await o.H("p.checks.report()");
    await o.H("p.checks.stop()");
    writeFileSync(join(out, "sweep.json"), JSON.stringify(views, null, 1));
    writeFileSync(join(out, "sweep-checks.json"), JSON.stringify(checks, null, 1));
    summary.sweep = { views: views.length, imageFails: views.filter((v) => v.image.fails.length).map((v) => ({ i: v.i, fails: v.image.fails, hole: v.image.hole, flat: v.image.flat, dark: v.image.dark })), checks: { total: checks.total, counts: checks.counts } };
    log("sweep", views.length, "views; image fails", summary.sweep.imageFails.length, "; checks", checks.total);
  }

  if (doPlants) {
    // Seeded spots: inside the core (edge < 450), at least 60 m from every sweep point and
    // 80 m from each other; a heading for each.
    const spots = [];
    while (spots.length < 3) {
      const x = R.range(-430, 430);
      const z = R.range(-430, 430);
      if ((await o.H(`p.edge(${x}, ${z})`)) > 450) continue;
      if (grid.some(([gx, gz]) => Math.hypot(gx - x, gz - z) < 60)) continue;
      if (spots.some(([sx, sz]) => Math.hypot(sx - x, sz - z) < 80)) continue;
      const free = await o.H(`p.free(${x}, ${z}, 12)`);
      if (!free) continue;
      spots.push([r3(free[0]), r3(free[1]), r3(R.range(0, 360))]);
    }
    const plants = [];

    // The camera inside a rock: the near plane (0.3 m) cutting through the boulder's face,
    // which is what a player sees when a follow camera sinks into a rock: the face, flat and
    // close, over part of the frame, and the world seen through the cut over the rest (the
    // stone is drawn from outside only). The boulder (else the largest rock), from a seeded
    // side: a level ray between its centre and its top finds the collider's surface, two more
    // rays 0.3 m to the side and 0.3 m up give the face's normal, and the eye sits 0.25 m off
    // the face looking 50° off its inward normal. (Nearer, or looking straight in, the near
    // plane cuts away the whole face and the frame shows only the world behind: wrong, but
    // invisibly so.) Manipulation check: a ray from the eye back along the normal must meet
    // the rock within the near plane's 0.3 m, or the next side (45° on) is tried. The walker
    // stands 40 m beyond the rock.
    {
      const rocks = await o.H("p.rocks()");
      const bp = (await o.H("p.pois()")).find((p) => p.kind === "boulder")?.pos;
      const d2 = (r) => (r.c[0] - bp[0]) ** 2 + (r.c[2] - bp[2]) ** 2;
      const rock = bp ? rocks.filter((r) => r.kind === "boulder").sort((a, q) => d2(a) - d2(q))[0] : rocks.slice().sort((a, q) => q.r[0] * q.r[2] - a.r[0] * a.r[2])[0];
      const { c, r, top } = rock;
      const reach = Math.max(r[0], r[1], r[2]);
      const norm = (v) => {
        const l = Math.hypot(...v) || 1;
        return v.map((t) => t / l);
      };
      const cross = (a, q) => [a[1] * q[2] - a[2] * q[1], a[2] * q[0] - a[0] * q[2], a[0] * q[1] - a[1] * q[0]];
      const sub = (a, q) => a.map((t, k) => t - q[k]);
      const ray = (from, dir) => o.H(`p.raycast(${JSON.stringify(from.map(r3))}, ${JSON.stringify(dir.map(r3))}, ${r3(reach + 12)})`);
      const y0 = c[1] + 0.35 * top;
      const ang0 = R.range(0, Math.PI * 2);
      let done = null;
      for (let k = 0; k < 8 && !done; k++) {
        const ang = ang0 + k * 45 * DEG;
        const out = [Math.cos(ang), 0, Math.sin(ang)];
        const side = [-out[2], 0, out[0]];
        const from = [c[0] + out[0] * (reach + 6), y0, c[2] + out[2] * (reach + 6)];
        const dir = [-out[0], 0, -out[2]];
        const h0 = await ray(from, dir);
        const h1 = await ray(from.map((t, i) => t + side[i] * 0.3), dir);
        const h2 = await ray([from[0], from[1] + 0.3, from[2]], dir);
        // The rock itself, not a wall or the land in front of it.
        if (!h0 || !h1 || !h2 || Math.hypot(h0.at[0] - c[0], h0.at[2] - c[2]) > reach + 0.2) continue;
        let n = norm(cross(sub(h2.at, h0.at), sub(h1.at, h0.at)));
        if (n[0] * out[0] + n[2] * out[2] < 0) n = n.map((t) => -t);
        const nh = norm([n[0], 0, n[2]]);
        const eye = h0.at.map((t, i) => t + n[i] * 0.25);
        const back = await ray(eye, n.map((t) => -t));
        if (!back || back.distance > 0.3) continue;
        const g = 50 * DEG;
        const tan = [-nh[2], 0, nh[0]];
        const look = [-nh[0] * Math.cos(g) + tan[0] * Math.sin(g), -0.12, -nh[2] * Math.cos(g) + tan[2] * Math.sin(g)];
        done = { ang, eye, target: eye.map((e, i) => e + look[i] * 10), normal: n, surface: back.distance };
      }
      if (done) {
        await o.H(`p.place(${c[0] - Math.cos(done.ang) * (reach + 40)}, ${c[2] - Math.sin(done.ang) * (reach + 40)}, ${r3(done.ang / DEG)})`);
        await o.H(`p.pose(${JSON.stringify({ eye: done.eye, target: done.target })})`);
        await sleep(700);
        plants.push({ kind: "camera-in-rock", rock: { c, r, top }, eye: done.eye.map(r3), normal: done.normal.map(r3), surface: done.surface, ...(await keep(o, "plants/camera-in-rock.jpg")) });
        await o.H("p.pose(null)");
      } else plants.push({ kind: "camera-in-rock", error: "no side of the rock passed the manipulation check" });
    }

    // The hole: where the camera's line to the figure crosses the ground, 8 m from the figure.
    const [hx, hz, hh] = spots[0];
    await o.H(`p.place(${hx}, ${hz}, ${hh})`);
    await sleep(500);
    const s0 = await o.H("p.state()");
    const v = [s0.camera.eye[0] - s0.feet[0], s0.camera.eye[2] - s0.feet[2]];
    const l = Math.hypot(...v) || 1;
    const hole = [r3(s0.feet[0] + (v[0] / l) * 8), r3(s0.feet[2] + (v[1] / l) * 8), 4];
    await o.page.close();

    const planted = [
      { kind: "hole", params: { hole: hole.join(",") }, spot: spots[0] },
      { kind: "painterly-off", params: { painterly: 0 }, spot: spots[1] },
      { kind: "flora-off", params: { flora: 0 }, spot: spots[2] },
    ];
    for (const pl of planted) {
      o = await open(pl.params);
      await o.H(`p.place(${pl.spot[0]}, ${pl.spot[1]}, ${pl.spot[2]})`);
      await sleep(1000);
      plants.push({ kind: pl.kind, params: pl.params, spot: pl.spot, ...(await keep(o, `plants/${pl.kind}.jpg`)) });
      await o.page.close();
    }
    o = null;
    writeFileSync(join(out, "plants.json"), JSON.stringify(plants, null, 1));
    summary.plants = plants.map((p) => ({ kind: p.kind, file: p.file, image: p.image }));
    log("plants", JSON.stringify(summary.plants.map((p) => [p.kind, p.image?.fails])));
  }
  summary.load.push(loadavg());
  writeFileSync(join(out, "views-summary.json"), JSON.stringify(summary, null, 1));
} finally {
  await b.close();
}
