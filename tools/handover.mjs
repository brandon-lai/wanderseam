// The handover's main-thread tasks over a few page loads: each load's longest task, every
// long task (over 50 ms) and the laps from the world's arrival to the first frame.
//
//   node tools/handover.mjs [--url=http://localhost:5392/] [--seeds=a,b,c] [--gl=2] [--json=FILE]
//
// Each load gets its own Chrome. Run it against a production build (npm run build && npx vite preview --port 5392).

import { writeFileSync } from "node:fs";
import { openBrowser, gameUrl, waitPlay, sleep, median } from "./play-lib.mjs";

const arg = (name, dflt) => {
  const a = process.argv.find((s) => s.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const base = arg("url", "http://localhost:5392/");
const seeds = arg("seeds", "648952733,1702,90210,424242,7")
  .split(",")
  .map(Number);
const gl = arg("gl", null);
const jsonOut = arg("json", null);

// A fresh Chrome for each load: a closed page's GL context can still be tearing down in the
// GPU process and stall the next page's first GL calls by a second or more.
const out = [];
for (const seed of seeds) {
  const browser = await openBrowser();
  try {
    const page = await browser.page({ width: 1440, height: 900, dpr: 2 });
    await page.goto(gameUrl(base, { seed, gl }));
    await waitPlay(page);
    await page.waitFor("!!window.__ws.handover", 10000);
    const h = JSON.parse(
      await page.evaluate("JSON.stringify(window.__ws.handover)"),
    );
    out.push({ seed, ...h });
    const laps = Object.entries(h.mainMs)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ");
    console.log(
      `${seed}: longest task ${h.longestTaskMs.toFixed(0)} ms, step ${h.longestStepMs?.toFixed(1)} ms; long tasks ${h.longTasks.map((t) => `${t.ms}@${t.at}`).join(" ")}; physics job ${h.physics.longestJobMs.toFixed(1)}`,
    );
    console.log(`  ${laps}`);
    await page.close();
  } finally {
    await browser.close();
  }
  await sleep(500);
}
console.log(
  `longest task: median ${median(out.map((h) => h.longestTaskMs)).toFixed(0)} ms, max ${Math.max(...out.map((h) => h.longestTaskMs)).toFixed(0)}; longest step: median ${median(out.map((h) => h.longestStepMs ?? NaN)).toFixed(1)} ms, max ${Math.max(...out.map((h) => h.longestStepMs ?? NaN)).toFixed(1)}`,
);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(out, null, 2));
