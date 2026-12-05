#!/usr/bin/env node
// Where the world pass's GPU time goes while walking: a diagnostic, not a gate tool.
// Loads one seed on WebGPU, takes N camera poses at even times from a finished frame walk
// (tools/speed-walks.mjs or tools/walk.mjs), and at each pose benches the frame
// (window.__ws.bench, serial medians) with each top-level group of the world scene hidden
// in turn. The difference from the full scene is that group's cost.
//
//   node tools/world-attrib.mjs <seed> <walk-dir> [poses=8] [out.json] [base-url]
//
// The world scene is found through three.js's devtools hook (__THREE_DEVTOOLS__), so the
// game needs no extra switch for this.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openBrowser, hook, waitPlay, loadavg, gameUrl, sleep, r3, median } from "./play-lib.mjs";

if (process.argv.length < 4) {
  console.error("usage: node tools/world-attrib.mjs <seed> <walk-dir> [poses=8] [out.json] [base-url]");
  process.exit(2);
}
const seed = Number(process.argv[2]);
const walkDir = process.argv[3];
const N = Number(process.argv[4] ?? 8);
const outFile = process.argv[5] ?? "world-attrib.json";
const base = process.argv[6] ?? "http://localhost:5392/";

const rows = readFileSync(join(walkDir, "trace.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => Number.isFinite(r[7]) && Number.isFinite(r[10]));
const t0 = rows[0][0], t1 = rows[rows.length - 1][0];
const picks = [];
for (let i = 0; i < N; i++) {
  const t = t0 + ((i + 0.5) / N) * (t1 - t0);
  picks.push(rows.reduce((a, r) => (Math.abs(r[0] - t) < Math.abs(a[0] - t) ? r : a)));
}

const b = await openBrowser();
const out = { seed, load: [loadavg()], tree: null, poses: [] };
try {
  const page = await b.page({ width: 1440, height: 900, dpr: 1 });
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__THREE_DEVTOOLS__ = new EventTarget(); window.__scenes = []; __THREE_DEVTOOLS__.addEventListener('observe', (e) => { if (e.detail && e.detail.isScene) window.__scenes.push(e.detail); });`,
  });
  await page.goto(gameUrl(base, { seed }));
  await waitPlay(page);
  const H = hook(page);
  console.log("backend", await page.evaluate("window.__ws.backend"), "scenes", await page.evaluate("window.__scenes.map(s => s.name).join(',')"));
  out.tree = JSON.parse(
    await page.evaluate(`(() => {
      const w = window.__scenes.find((s) => s.name === 'world');
      const desc = (o, d) => {
        const g = o.geometry;
        const verts = g ? (g.index ? g.index.count : g.attributes.position?.count ?? 0) : 0;
        return { name: o.name || o.type, type: o.type, visible: o.visible, count: o.count ?? null, verts, instanced: !!o.isInstancedMesh, children: d < 3 ? o.children.map((c) => desc(c, d + 1)) : o.children.length };
      };
      return JSON.stringify(desc(w, 0));
    })()`),
  );
  const top = out.tree.children.map((c) => c.name);
  console.log("world children:", top.join(", "));
  const groups = [...new Set(top)];
  for (const [i, r] of picks.entries()) {
    const eye = [r[7], r[8], r[9]];
    const feet = [r[10], r[11], r[12]];
    const pitch = (r[4] * Math.PI) / 180;
    let dx = feet[0] - eye[0], dz = feet[2] - eye[2];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    const target = [eye[0] + dx * Math.cos(pitch) * 10, eye[1] + Math.sin(pitch) * 10, eye[2] + dz * Math.cos(pitch) * 10];
    await H(`p.place(${feet[0]}, ${feet[2]}, ${r3((Math.atan2(dz, dx) * 180) / Math.PI)})`);
    await H(`p.pose(${JSON.stringify({ eye, target, fov: r[5] })})`);
    await sleep(300);
    const pose = { t: r3((r[0] - t0) / 1000), eye, feet, runs: {} };
    const benchWith = async (hide) => {
      const res = JSON.parse(
        await page.evaluate(
          `(async () => {
            const w = window.__scenes.find((s) => s.name === 'world');
            const hidden = [];
            for (const c of w.children) if (${JSON.stringify(hide)}.includes(c.name) && c.visible) { c.visible = false; hidden.push(c); }
            try { const r = await window.__ws.bench(8); return JSON.stringify(r.medians); }
            finally { for (const c of hidden) c.visible = true; }
          })()`,
          120000,
        ),
      );
      return res;
    };
    pose.runs.all = await benchWith([]);
    for (const g of groups) pose.runs[g] = await benchWith([g]);
    pose.runs.all2 = await benchWith([]);
    out.poses.push(pose);
    console.log(`pose ${i} t=${pose.t}s world all ${r3(pose.runs.all.world)} / ${r3(pose.runs.all2.world)} shadow ${r3(pose.runs.all.shadow)};`, groups.map((g) => `${g} -${r3(pose.runs.all.world - pose.runs[g].world)}`).join(" "));
  }
  await H("p.pose(null)");
} finally {
  await b.close();
}
out.load.push(loadavg());
// Summary: median saving per group across poses (world and shadow passes).
const groups = Object.keys(out.poses[0].runs).filter((k) => k !== "all" && k !== "all2");
const base_ = out.poses.map((p) => (p.runs.all.world + p.runs.all2.world) / 2);
console.log("world median", r3(median(base_)), "load", JSON.stringify(out.load));
for (const g of groups) {
  const dw = out.poses.map((p, i) => base_[i] - p.runs[g].world);
  const ds = out.poses.map((p) => p.runs.all.shadow - p.runs[g].shadow);
  console.log(`  ${g.padEnd(12)} world -${r3(median(dw))} ms (min ${r3(Math.min(...dw))}, max ${r3(Math.max(...dw))})  shadow -${r3(median(ds))}`);
}
writeFileSync(outFile, JSON.stringify(out, null, 1));
