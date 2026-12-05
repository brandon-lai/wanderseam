#!/usr/bin/env node
// Top-down map of a world's walkable core and edge band, for reading a layout and for the
// gate's walk path maps.
//
//   node tools/world-map.mjs <seed> <out.png> [paths.json] [--sweep=spacing] [--views=sweep.json]
//
// The map covers ±640 m at 1.25 m a pixel (1024 px square): hillshade from the near grid,
// tinted by the flora map (lush grass green, dry grass ochre, flower drifts pink), the worn
// path, rocks, walls, built props, points of interest (rings), seats (dots), the accent (red),
// and the arrival (white figure dot, camera tick). Edge contours: the core (520 m), where
// the paint runs out (575 m), and bare canvas (650 m).
//
// paths.json, if given: [{ "name": "...", "points": [[x, z], ...], "color": [r, g, b]? }, ...]
// drawn as polylines in order (the gate's walks). --sweep=S marks the sweep grid at spacing S
// (tools/views.mjs: centred on the origin); --views marks where the walker actually stood in
// a sweep (its sweep.json), with a tick for each heading.

import { writeFileSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const seed = Number(args[0]);
const out = args[1];
if (!Number.isFinite(seed) || !out) {
  console.error("usage: node tools/world-map.mjs <seed> <out.png> [paths.json] [--sweep=spacing] [--views=sweep.json]");
  process.exit(2);
}
const pathsFile = args.find((a, i) => i > 1 && !a.startsWith("--"));
const sweep = Number((args.find((a) => a.startsWith("--sweep=")) ?? "").split("=")[1] ?? NaN);
const viewsFile = (args.find((a) => a.startsWith("--views=")) ?? "").split("=")[1] || null;

const { generate } = await import(join(root, "src/world/generate.ts"));
const { edgeDistance } = await import(join(root, "src/world/edge.ts"));
const { NEAR, FLORA } = await import(join(root, "src/world/types.ts"));
const { world } = generate(seed);

const N = 1024;
const HALF = 640;
const px = (x) => ((x + HALF) / (2 * HALF)) * N;
const img = new Uint8Array(N * N * 3);
const hAt = (x, z) => {
  const g = NEAR;
  const fx = Math.max(0, Math.min(g.n - 1.001, (x + g.half) / g.step));
  const fz = Math.max(0, Math.min(g.n - 1.001, (z + g.half) / g.step));
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = fx - ix;
  const tz = fz - iz;
  const h = world.near.h;
  const a = h[iz * g.n + ix];
  const b = h[iz * g.n + ix + 1];
  const c = h[(iz + 1) * g.n + ix];
  const d = h[(iz + 1) * g.n + ix + 1];
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
};
const flora = (x, z, ch) => {
  const n = FLORA.n;
  const ix = Math.floor(((x + FLORA.half) / (2 * FLORA.half)) * n);
  const iz = Math.floor(((z + FLORA.half) / (2 * FLORA.half)) * n);
  if (ix < 0 || iz < 0 || ix >= n || iz >= n) return 0;
  return world.flora[(iz * n + ix) * 4 + ch] / 255;
};
const sun = [-0.5, 0.7, -0.5];
for (let j = 0; j < N; j++) {
  for (let i = 0; i < N; i++) {
    const x = ((i + 0.5) / N) * 2 * HALF - HALF;
    const z = ((j + 0.5) / N) * 2 * HALF - HALF;
    const d = 1.25;
    const nx = -(hAt(x + d, z) - hAt(x - d, z));
    const nz = -(hAt(x, z + d) - hAt(x, z - d));
    const ny = 2 * d;
    const l = Math.hypot(nx, ny, nz);
    const shade = Math.max(0.25, (nx * sun[0] + ny * sun[1] + nz * sun[2]) / l / Math.hypot(...sun));
    const lush = flora(x, z, 1);
    const dry = flora(x, z, 3);
    const fl = flora(x, z, 0);
    const pd = flora(x, z, 2) * 8;
    let col = [70 + 60 * dry, 120 + 40 * lush - 20 * dry, 50];
    col = col.map((c, k) => c + (fl * [120, -40, 90][k]));
    const e = edgeDistance(world.edgeWobble, x, z);
    if (e > 575) col = [215, 205, 185];
    if (pd < 1.0 && e < 575) col = [170, 140, 100];
    // Height contours every 5 m.
    const h = hAt(x, z);
    const contour = Math.abs(h / 5 - Math.round(h / 5)) < 0.04 ? 0.8 : 1;
    const o = (j * N + i) * 3;
    for (let k = 0; k < 3; k++) img[o + k] = Math.max(0, Math.min(255, col[k] * shade * contour));
    for (const [edge, c] of [[520, [255, 255, 255]], [575, [60, 60, 200]], [650, [120, 120, 120]]]) {
      if (Math.abs(e - edge) < 0.9) img.set(c, o);
    }
  }
}
const dot = (x, z, r, c) => {
  const cx = px(x);
  const cz = px(z);
  for (let j = Math.floor(cz - r); j <= Math.ceil(cz + r); j++)
    for (let i = Math.floor(cx - r); i <= Math.ceil(cx + r); i++) {
      if (i < 0 || j < 0 || i >= N || j >= N) continue;
      if ((i + 0.5 - cx) ** 2 + (j + 0.5 - cz) ** 2 <= r * r) img.set(c, (j * N + i) * 3);
    }
};
const ring = (x, z, r, c) => {
  for (let k = 0; k < 360; k++) {
    const a = (k / 360) * Math.PI * 2;
    dot(x + Math.cos(a) * r, z + Math.sin(a) * r, 0.8, c);
  }
};
const line = (a, b, c, w = 1) => {
  const n = Math.max(2, Math.ceil(Math.hypot(px(b[0]) - px(a[0]), px(b[1]) - px(a[1]))));
  for (let k = 0; k <= n; k++) dot(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, w, c);
};
for (const l of world.walls) for (let i = 0; i + 4 < l.length; i += 4) line([l[i], l[i + 2]], [l[i + 4], l[i + 6]], [90, 80, 70], 1.2);
for (const r of world.rocks) dot(r.c[0], r.c[2], Math.max(1, Math.max(r.r[0], r.r[2]) / 1.25), [150, 150, 140]);
for (const b of world.boxes) dot(b.c[0], b.c[2], 1.5, [110, 80, 50]);
for (const p of world.pois) ring(p.pos[0], p.pos[2], Math.max(p.radius, 8), [255, 230, 0]);
for (const s of world.seats) dot(s.pos[0], s.pos[2], 1.2, [0, 200, 255]);
dot(world.accent.pos[0], world.accent.pos[2], 2.5, [230, 40, 20]);
dot(world.tree.base[0], world.tree.base[2], 3, [60, 30, 10]);
dot(world.arrival.figure[0], world.arrival.figure[2], 3, [255, 255, 255]);
line([world.arrival.camera.eye[0], world.arrival.camera.eye[2]], [world.arrival.figure[0], world.arrival.figure[2]], [255, 255, 255], 0.7);
if (Number.isFinite(sweep)) {
  const n = Math.floor(1040 / sweep);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) ring((i - (n - 1) / 2) * sweep, (j - (n - 1) / 2) * sweep, 2, [255, 0, 255]);
}
if (viewsFile) {
  for (const v of JSON.parse(readFileSync(viewsFile, "utf8"))) {
    const [x, , z] = v.state.feet;
    const h = (v.state.facingDeg * Math.PI) / 180;
    ring(x, z, 3, [255, 0, 255]);
    line([x, z], [x + Math.cos(h) * 14, z + Math.sin(h) * 14], [255, 0, 255], 0.8);
  }
}
if (pathsFile) {
  const palette = [
    [255, 60, 60],
    [60, 160, 255],
    [255, 160, 0],
    [200, 60, 255],
  ];
  JSON.parse(readFileSync(pathsFile, "utf8")).forEach((p, k) => {
    const c = p.color ?? palette[k % palette.length];
    for (let i = 1; i < p.points.length; i++) line(p.points[i - 1], p.points[i], c, 1.1);
    if (p.points.length) dot(p.points[0][0], p.points[0][1], 4, c);
  });
}

// PNG: 8-bit RGB, no filtering.
const raw = Buffer.alloc((N * 3 + 1) * N);
for (let j = 0; j < N; j++) {
  raw[j * (N * 3 + 1)] = 0;
  Buffer.from(img.buffer, j * N * 3, N * 3).copy(raw, j * (N * 3 + 1) + 1);
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(N, 0);
ihdr.writeUInt32BE(N, 4);
ihdr[8] = 8;
ihdr[9] = 2;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
console.log(JSON.stringify({ seed, out, hash: world.hash, pois: world.pois.map((p) => p.kind), rocks: world.rocks.length, seats: world.seats.length, arrival: world.arrival.figure.map((v) => +v.toFixed(1)) }));
