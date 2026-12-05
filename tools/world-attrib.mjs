#!/usr/bin/env node
// Where the world pass's GPU time goes while walking: a diagnostic, not a gate tool.
// Loads one seed on WebGPU, takes N camera poses at even times from a finished frame walk
// (tools/speed-walks.mjs or tools/walk.mjs), and at each pose benches the frame
// (window.__ws.bench, serial medians) with each top-level group of the world scene hidden
// in turn. The difference from the full scene is that group's cost.
//
//   node tools/world-attrib.mjs <seed> <walk-dir> [poses=8] [out.json] [base-url]
//   GL=2 for the WebGL2 path (fence-amortized bench); W and H for the viewport (1440×900);
//   FROM and TO, in seconds from the walk's first frame, to take the poses from one stretch;
//   SLOW=1, with a perf walk's folder, to take them from its slowest 5% of frames on the
//   terrain, foliage and flowers line instead (spread evenly through them in time).
//
// It also counts each group's draw calls in one frame (window.__ws.grab renders one), since
// WebGL2's fence-amortized times include the command encoding as well as the GPU's work, and
// times how long the main thread takes to issue that frame's draws, first to last (median of
// three grabs). One frame's commands fit in Chrome's command buffer, so nothing pushes back
// on the main thread there: if issuing a frame takes about as long as the bench's amortized
// frame, the main thread is what bounds it, not the GPU.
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
const gl = process.env.GL === "2" ? 2 : null;
const W = Number(process.env.W ?? 1440);
const H_ = Number(process.env.H ?? 900);

const rows = readFileSync(join(walkDir, "trace.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => Number.isFinite(r[7]) && Number.isFinite(r[10]));
const start = rows[0][0];
const t0 = start + Number(process.env.FROM ?? 0) * 1000;
const t1 = process.env.TO ? start + Number(process.env.TO) * 1000 : rows[rows.length - 1][0];
const picks = [];
if (process.env.SLOW === "1") {
  // The perf rows carry the renderer's frame number, and the trace has one row per frame from
  // the start of recording, so they line up at a constant offset (as in speed-walks.mjs).
  const all = readFileSync(join(walkDir, "trace.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const perf = readFileSync(join(walkDir, "perf.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((f) => "world" in f.passes);
  const scene = (f) => (f.passes.shadow ?? 0) + (f.passes.world ?? 0) + (f.passes["flowers:cull"] ?? 0);
  const offset = perf.at(-1).frame - (all.length - 1);
  const sorted = perf.map(scene).sort((a, b) => a - b);
  const cut = sorted[Math.floor(0.95 * (sorted.length - 1))];
  const slow = perf
    .filter((f) => scene(f) >= cut)
    .map((f) => all[f.frame - offset])
    .filter((r) => r && Number.isFinite(r[7]) && Number.isFinite(r[10]) && r[0] >= t0 && r[0] <= t1);
  for (let i = 0; i < N; i++) picks.push(slow[Math.floor(((i + 0.5) / N) * slow.length)]);
  console.log(`slowest 5%: cut ${cut.toFixed(3)} ms, ${slow.length} frames`);
} else
  for (let i = 0; i < N; i++) {
    const t = t0 + ((i + 0.5) / N) * (t1 - t0);
    picks.push(rows.reduce((a, r) => (Math.abs(r[0] - t) < Math.abs(a[0] - t) ? r : a)));
  }

const b = await openBrowser();
const out = { seed, gl, viewport: [W, H_], poses_from: process.env.SLOW === "1" ? "the walk's slowest 5% of frames on the scene line" : "even times", window: [r3((t0 - start) / 1000), r3((t1 - start) / 1000)], load: [loadavg()], tree: null, poses: [] };
try {
  const page = await b.page({ width: W, height: H_, dpr: 1 });
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__THREE_DEVTOOLS__ = new EventTarget(); window.__scenes = []; __THREE_DEVTOOLS__.addEventListener('observe', (e) => { if (e.detail && e.detail.isScene) window.__scenes.push(e.detail); });
      window.__draws = 0; window.__span = [0, 0];
      const count = (proto, names) => { if (proto) for (const n of names) { const f = proto[n]; if (f) proto[n] = function (...a) { window.__draws++; const t = performance.now(); if (!window.__span[0]) window.__span[0] = t; window.__span[1] = t; return f.apply(this, a); }; } };
      count(self.WebGL2RenderingContext && WebGL2RenderingContext.prototype, ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']);
      count(self.GPURenderPassEncoder && GPURenderPassEncoder.prototype, ['draw', 'drawIndexed', 'drawIndirect', 'drawIndexedIndirect']);`,
  });
  await page.goto(gameUrl(base, { seed, gl }));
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
    const pose = { t: r3((r[0] - start) / 1000), eye, feet, runs: {} };
    const benchWith = async (hide) => {
      const res = JSON.parse(
        await page.evaluate(
          `(async () => {
            const w = window.__scenes.find((s) => s.name === 'world');
            const hidden = [];
            for (const c of w.children) if (${JSON.stringify(hide)}.includes(c.name) && c.visible) { c.visible = false; hidden.push(c); }
            try {
              const spans = [];
              let draws = 0;
              for (let i = 0; i < 3; i++) {
                const d0 = window.__draws;
                window.__span = [0, 0];
                await window.__ws.grab();
                draws = window.__draws - d0;
                spans.push(window.__span[1] - window.__span[0]);
              }
              spans.sort((a, b) => a - b);
              const r = await window.__ws.bench(8);
              return JSON.stringify({ ...r.medians, frameAmortized: r.frameAmortized, frameWall: r.frameWall, draws, issueMs: spans[1] });
            }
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
const drawsOf = (r) => (Number.isFinite(r.draws) ? r.draws : NaN);
console.log("world median", r3(median(base_)), "draws per frame", median(out.poses.map((p) => drawsOf(p.runs.all))), "load", JSON.stringify(out.load));
const allRuns = out.poses.flatMap((p) => [p.runs.all, p.runs.all2]);
console.log("frame: amortized", r3(median(allRuns.map((r) => r.frameAmortized))), "wall", r3(median(allRuns.map((r) => r.frameWall))), "issue (main thread, first draw to last)", r3(median(allRuns.map((r) => r.issueMs))));
for (const g of groups) {
  const dw = out.poses.map((p, i) => base_[i] - p.runs[g].world);
  const ds = out.poses.map((p) => p.runs.all.shadow - p.runs[g].shadow);
  const dd = out.poses.map((p) => drawsOf(p.runs.all) - drawsOf(p.runs[g]));
  const di = out.poses.map((p) => (p.runs.all.issueMs + p.runs.all2.issueMs) / 2 - p.runs[g].issueMs);
  console.log(`  ${g.padEnd(12)} world -${r3(median(dw))} ms (min ${r3(Math.min(...dw))}, max ${r3(Math.max(...dw))})  shadow -${r3(median(ds))}  draws -${median(dd)}  issue -${r3(median(di))}`);
}
writeFileSync(outFile, JSON.stringify(out, null, 1));
