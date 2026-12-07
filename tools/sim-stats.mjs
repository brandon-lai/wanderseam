#!/usr/bin/env node
// The simulation line, finely: reads one or more walks' trace.jsonl (tools/walk.mjs) and
// prints the main thread's simulation ms per drawn frame (mean, median, p95, p99, max),
// overall and split by how many fixed physics steps the frame ran.
//
//   node tools/sim-stats.mjs DIR [DIR…] [--scale=1.30] [--json]
//
// Served cross-origin isolated (WS_ISOLATE=1, vite.config.ts), performance.now() steps by
// 5 µs, so a p95 of 0.62 can be told from 0.68; otherwise it steps by 100 µs and only the
// mean over many frames resolves finer than that. Both are printed, with the clock's step
// as found in the data.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const dirs = args.filter((a) => !a.startsWith("--"));
const scale = Number((args.find((a) => a.startsWith("--scale=")) ?? "--scale=1.30").split("=")[1]);
const asJson = args.includes("--json");
const pct = (a, p) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
};
const stat = (a) => ({
  n: a.length,
  mean: a.reduce((x, y) => x + y, 0) / Math.max(1, a.length),
  median: pct(a, 50),
  p95: pct(a, 95),
  p99: pct(a, 99),
  max: pct(a, 100),
});
const f = (x) => (Number.isFinite(x) ? x.toFixed(3) : "-");

const out = {};
for (const dir of dirs) {
  const rows = readFileSync(join(dir, "trace.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const sim = rows.map((r) => r[2]);
  // The clock's step: the smallest non-zero gap between distinct values.
  const distinct = [...new Set(sim)].sort((a, b) => a - b);
  let step = Infinity;
  for (let i = 1; i < distinct.length; i++) step = Math.min(step, +(distinct[i] - distinct[i - 1]).toFixed(4));
  const bySteps = {};
  for (const r of rows) (bySteps[r[3]] ??= []).push(r[2]);
  const all = stat(sim);
  out[dir] = { clockStepMs: step, all, scaled: { mean: all.mean * scale, p95: all.p95 * scale }, bySteps: Object.fromEntries(Object.entries(bySteps).map(([k, v]) => [k, { share: v.length / rows.length, ...stat(v) }])) };
  if (!asJson) {
    console.log(`${dir}: ${rows.length} frames, clock step ${step} ms`);
    console.log(`  all      mean ${f(all.mean)} median ${f(all.median)} p95 ${f(all.p95)} p99 ${f(all.p99)} max ${f(all.max)}   scaled ×${scale}: mean ${f(all.mean * scale)} p95 ${f(all.p95 * scale)}`);
    for (const [k, v] of Object.entries(out[dir].bySteps))
      console.log(`  ${k} steps  ${(100 * v.share).toFixed(2).padStart(6)}%  mean ${f(v.mean)} median ${f(v.median)} p95 ${f(v.p95)} p99 ${f(v.p99)}`);
  }
}
if (asJson) console.log(JSON.stringify(out, null, 1));
