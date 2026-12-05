#!/usr/bin/env node
// How often a standing view in the meadow has something to look at.
//
//   node tools/view-coverage.mjs [seed ...] [--spacing 65] [--headings 4] [--list]
//
// A design tool for the generator, run in Node on the layout alone, no rendering. For a
// grid of standing spots across the walkable core, each facing a few headings, it takes
// the walking camera (24 m behind and 5.6 m above the walker, 40° vertical field of view,
// 1440×900) and asks whether at least one salient thing shows at a size a viewer reads:
//
//   the tree              at least 24 px tall
//   the boulder, an outcrop stone, a cairn, the bench, the gate   at least 10 px tall
//   a field stone of 0.9 m radius or more, within 220 m          at least 12 px tall
//   a wall, within 260 m  at least 5 px tall along 40 px or more of its length
//   the path, within 160 m and past the walker                    40 px or more of it
//
// A thing counts only if the sight line from the camera to its top clears the ground
// (grass ignored). The walker never counts. It prints, per seed, the share of views with
// nothing in them, and with --list the spots and headings of those empty views.

import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : dflt;
};
const spacing = flag("--spacing", 65);
const headings = flag("--headings", 4);
const list = args.includes("--list");
const seeds = args.filter((a, i) => /^\d+$/.test(a) && !/^--/.test(args[i - 1] ?? "")).map(Number);
if (!seeds.length) seeds.push(1, 2, 3, 0x5eed, 4242424242);

const { generate } = await import(join(root, "src/world/generate.ts"));

const W = 1440;
const H = 900;
const FOV = (40 * Math.PI) / 180;
const TY = Math.tan(FOV / 2);
const TX = TY * (W / H);
const PX = H / 2 / TY; // pixels per metre at 1 m depth
const FOLLOW = 24;
const LIFT = 5.6;

function coverage(seed) {
  const { world, scene } = generate(seed);
  const hAt = scene.height;
  const eAt = scene.edge;

  // Salient things as [kind, x, yTop, z, heightMetres, minPx, maxDist].
  const things = [];
  const tree = world.pois.find((p) => p.kind === "lone-tree");
  things.push(["tree", tree.pos[0], tree.pos[1] + tree.height * 0.75, tree.pos[2], tree.height, 24, 1e9]);
  for (const p of world.pois) {
    if (p.kind === "lone-tree" || p.kind === "outcrop") continue;
    things.push([p.kind, p.pos[0], p.pos[1] + p.height, p.pos[2], Math.max(0.9, p.height), 10, 1e9]);
  }
  for (const r of world.rocks) {
    const R = Math.max(r.r[0], r.r[2]);
    const g = hAt(r.c[0], r.c[2]);
    const top = r.c[1] + r.top;
    const tall = top - g;
    if (r.kind === "outcrop" || r.kind === "boulder") things.push([r.kind, r.c[0], top, r.c[2], tall, 10, 1e9]);
    else if (r.kind === "field" && R >= 0.9) things.push(["stone", r.c[0], top, r.c[2], tall, 12, 220]);
  }

  // Walls and the path, as samples: [x, yTop, z, h].
  const wallPts = [];
  for (const l of world.walls) for (let i = 0; i < l.length; i += 4) wallPts.push(l[i], l[i + 1] + l[i + 3], l[i + 2], l[i + 3]);
  const pathPts = world.path;

  const clear = (ex, ey, ez, x, y, z) => {
    const d = Math.hypot(x - ex, z - ez);
    const n = Math.max(2, Math.ceil(d / 4));
    for (let k = 1; k < n; k++) {
      const t = k / n;
      const px = ex + (x - ex) * t;
      const pz = ez + (z - ez) * t;
      if (hAt(px, pz) > ey + (y - ey) * t - 0.05) return false;
    }
    return true;
  };

  let views = 0;
  let empty = 0;
  const empties = [];
  const kinds = {};
  const off = (seed % 360) * (Math.PI / 180);
  for (let gx = -520; gx <= 520; gx += spacing) {
    for (let gz = -520; gz <= 520; gz += spacing) {
      if (eAt(gx, gz) > 500) continue;
      const y = hAt(gx, gz);
      for (let k = 0; k < headings; k++) {
        const h = off + (k / headings) * Math.PI * 2;
        const dx = Math.cos(h);
        const dz = Math.sin(h);
        const ex = gx - FOLLOW * dx;
        const ez = gz - FOLLOW * dz;
        const ey = Math.max(hAt(ex, ez) + 1.2, y + LIFT);
        const tx = gx + 0.35 * FOLLOW * dx;
        const tz = gz + 0.35 * FOLLOW * dz;
        const ty = y + 1.2;
        // Camera basis.
        let fx = tx - ex, fy = ty - ey, fz = tz - ez;
        const fl = Math.hypot(fx, fy, fz);
        fx /= fl; fy /= fl; fz /= fl;
        let rx = -fz, rz = fx; // right = forward × up, flattened
        const rl = Math.hypot(rx, rz);
        rx /= rl; rz /= rl;
        const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy; // up = right × forward
        const project = (x, yy, z) => {
          const px = x - ex, py = yy - ey, pz = z - ez;
          const depth = px * fx + py * fy + pz * fz;
          if (depth < 0.5) return null;
          const sx = (px * rx + pz * rz) / (depth * TX);
          const sy = (px * ux + py * uy + pz * uz) / (depth * TY);
          return { depth, sx, sy };
        };
        const inFrame = (s) => s && Math.abs(s.sx) <= 1 && s.sy <= 1 && s.sy >= -1;
        const seen = [];
        for (const t of things) {
          const [kind, x, top, z, tall, minPx, maxD] = t;
          const s = project(x, top, z);
          if (!inFrame(s) || s.depth > maxD) continue;
          if ((tall * PX) / s.depth < minPx) continue;
          if (!clear(ex, ey, ez, x, top, z)) continue;
          seen.push(kind);
          break;
        }
        if (!seen.length) {
          let px = 0;
          let last = null;
          for (let i = 0; i < wallPts.length; i += 4) {
            const x = wallPts[i], top = wallPts[i + 1], z = wallPts[i + 2], hh = wallPts[i + 3];
            const s = project(x, top, z);
            if (!inFrame(s) || s.depth > 260 || (hh * PX) / s.depth < 5) { last = null; continue; }
            if (!clear(ex, ey, ez, x, top, z)) { last = null; continue; }
            if (last) px += Math.hypot((s.sx - last.sx) * (W / 2), (s.sy - last.sy) * (H / 2));
            last = s;
            if (px >= 40) break;
          }
          if (px >= 40) seen.push("wall");
        }
        if (!seen.length) {
          let px = 0;
          let last = null;
          for (let i = 0; i < pathPts.length; i += 3) {
            const x = pathPts[i], z = pathPts[i + 2], yy = pathPts[i + 1] + 0.3;
            const s = project(x, yy, z);
            if (!inFrame(s) || s.depth > 160 || s.depth < FOLLOW || !clear(ex, ey, ez, x, yy, z)) { last = null; continue; }
            if (last) px += Math.hypot((s.sx - last.sx) * (W / 2), (s.sy - last.sy) * (H / 2));
            last = s;
            if (px >= 40) break;
          }
          if (px >= 40) seen.push("path");
        }
        views++;
        if (!seen.length) {
          empty++;
          empties.push(`${gx},${gz},${Math.round((h * 180) / Math.PI) % 360}`);
        } else kinds[seen[0]] = (kinds[seen[0]] ?? 0) + 1;
      }
    }
  }
  return { views, empty, empties, kinds, world };
}

let all = 0;
let allEmpty = 0;
for (const seed of seeds) {
  const r = coverage(seed);
  all += r.views;
  allEmpty += r.empty;
  const k = Object.entries(r.kinds)
    .sort((a, b) => b[1] - a[1])
    .map(([a, b]) => `${a} ${b}`)
    .join(", ");
  console.log(`seed ${seed}: ${r.empty}/${r.views} views empty (${((100 * r.empty) / r.views).toFixed(1)}%)  first thing seen: ${k}`);
  if (list) console.log("  " + r.empties.join(" "));
}
console.log(`all: ${allEmpty}/${all} empty (${((100 * allEmpty) / all).toFixed(1)}%)`);
