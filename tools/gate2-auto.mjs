// The Phase 2 gate's automated checks (docs/gates/phase-2-preregistration.md, "Automated
// checks") over the 20-cut sessions' summary.json from tools/cuts.mjs.
// Usage: node tools/gate2-auto.mjs <session dir>...   (exits 1 if any check fails)
import { readFileSync } from "node:fs";
import { join } from "node:path";
const dirs = process.argv.slice(2);
let all = true;
for (const d of dirs) {
  const s = JSON.parse(readFileSync(join(d, "summary.json"), "utf8"));
  const c = [
    ["each cut", s.cutFails.length === 0, s.cutFails.length],
    ["end", s.endFails.length === 0, JSON.stringify(s.end)],
    ["hook checks", Object.values(s.checks.counts ?? { x: 1 }).every((v) => v === 0), Object.values(s.checks.counts ?? {}).reduce((a, b) => a + b, 0)],
    ["page errors", s.pageErrors.length === 0, s.pageErrors.length],
    ["long tasks", s.longTasks.length === 0, s.longTasks.length],
    ["frames", s.frameMs.max <= 50 && s.frameMs.dropped <= 3, `max ${s.frameMs.max}, ${s.frameMs.dropped} over 25`],
    ["knife cost", s.knifeMs.p99 <= 1.0 && s.knifeMs.max <= 3.0, `p99 ${s.knifeMs.p99}, max ${s.knifeMs.max}`],
    ["drift", s.drift.last5.frameP95 <= s.drift.first5.frameP95 + 1.0 && s.drift.last5.knifeMax <= s.drift.first5.knifeMax + 0.5, `p95 ${s.drift.first5.frameP95}->${s.drift.last5.frameP95}, knife max ${s.drift.first5.knifeMax}->${s.drift.last5.knifeMax}`],
    ["finite", s.nonFinite === 0, s.nonFinite],
    // Round 5 on (no threads): the knife's marks, stroke segments plus lip vertices, stay
    // under the stroke buffer's 2,048, so neither buffer can have overflowed.
    s.marksMax !== undefined ? ["marks", s.marksMax < 2048, s.marksMax] : ["threads", s.threadsMax < 10000, s.threadsMax],
  ];
  const ok = c.every((x) => x[1]);
  all &&= ok;
  console.log(`${d} (${s.backend}${s.reduced ? ", reduced" : ""}, seed ${s.seed}, sha ${s.sha?.slice(0, 7)}, ${s.frames} frames, ${s.seconds} s): ${ok ? "PASS" : "FAIL"}`);
  for (const [n, p, v] of c) console.log(`  ${p ? "ok  " : "FAIL"} ${n}: ${v}`);
}
console.log(all ? "ALL PASS" : "SOME FAIL");
process.exit(all ? 0 : 1);
