#!/usr/bin/env node
// Determinism, proven in the browser: each seed's world built twice on WebGPU and twice on
// WebGL2 (a fresh tab each time, so a fresh worker), and the layout hashes compared with each
// other and with this checkout's generator run in Node.
//
//   node tools/determinism.mjs [--url=http://localhost:5392/] [--seeds=a,b,c] [--out=FILE.json]
//
// The layout hash covers everything that decides where things are and everything you can
// collide with (src/world/generate.ts). Exits 1 if any build disagrees.

import { writeFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { openBrowser, waitPlay, gameUrl, loadavg, gitSha } from "./play-lib.mjs";

const arg = (name, dflt) => {
  const a = process.argv.find((s) => s.startsWith(`--${name}=`));
  return a ? a.slice(a.indexOf("=") + 1) : dflt;
};
const root = resolve(import.meta.dirname, "..");
const base = arg("url", "http://localhost:5392/");
const out = arg("out", null);
const seeds = String(arg("seeds", "")).split(",").filter(Boolean).map(Number);
if (!seeds.length) seeds.push(...JSON.parse(readFileSync(join(root, "docs/gates/phase-1/seeds.json"), "utf8")).seeds);

const { generate } = await import(join(root, "src/world/generate.ts"));
const result = { at: new Date().toISOString(), sha: gitSha(), base, load: [loadavg()], seeds: [] };
let ok = true;
for (const seed of seeds) {
  const node = generate(seed).world.hash;
  const row = { seed, node, builds: [] };
  for (const gl of [null, 2]) {
    for (let i = 0; i < 2; i++) {
      const b = await openBrowser();
      try {
        const page = await b.page({ width: 1440, height: 900, dpr: 1 });
        await page.goto(gameUrl(base, { seed, gl: gl ? String(gl) : null }));
        await waitPlay(page);
        const w = JSON.parse(await page.evaluate("JSON.stringify({ backend: window.__ws.backend, hash: window.__ws.play.world().hash, genMs: window.__ws.genMs })"));
        row.builds.push(w);
        console.log(seed, w.backend, i + 1, w.hash, `${Math.round(w.genMs)} ms`);
      } finally {
        await b.close();
      }
    }
  }
  row.same = row.builds.every((w) => w.hash === node);
  row.backends = [...new Set(row.builds.map((w) => w.backend))];
  if (!row.same || row.backends.length !== 2) ok = false;
  result.seeds.push(row);
}
result.load.push(loadavg());
result.ok = ok;
console.log(ok ? "same hash on every build" : "MISMATCH");
if (out) writeFileSync(out, JSON.stringify(result, null, 1) + "\n");
process.exit(ok ? 0 : 1);
