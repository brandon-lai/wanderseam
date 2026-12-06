#!/usr/bin/env node
// Before and after captures for Phase 1's "Before Phase 2" list (docs/gates/phase-1.md),
// at the views where each problem was seen, on the gate's three seeds.
//
//   node tools/p2-looks.mjs --out=DIR [--url=http://localhost:5391/] [--only=name,name] [--gl=2]
//
// Each shot stands the walker through the hook (place) and, for close-ups, holds the camera
// at a pose relative to the feet (pose). 1440×900 at DPR 1, the next screencast frame, as
// the gate's sweep keeps it.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openBrowser, hook, waitPlay, startScreencast, gameUrl, sleep, r3 } from "./play-lib.mjs";

const arg = (name, dflt) => {
  const a = process.argv.find((s) => s === `--${name}` || s.startsWith(`--${name}=`));
  if (!a) return dflt;
  return a.includes("=") ? a.slice(a.indexOf("=") + 1) : true;
};
const out = arg("out");
if (!out) {
  console.error("usage: node tools/p2-looks.mjs --out=DIR [--url=…] [--only=a,b] [--gl=2]");
  process.exit(2);
}
const base = arg("url", "http://localhost:5391/");
const only = arg("only") ? String(arg("only")).split(",") : null;
const gl = arg("gl", null);
const DEG = Math.PI / 180;
mkdirSync(out, { recursive: true });

/** Close-up: the eye `back` m behind the feet along the facing, `up` m above them, looking at a point `ahead` m in front at `at` m high. */
const close = (back, up, ahead = 0, at = 1.0, side = 0) => ({ back, up, ahead, at, side });

const SHOTS = {
  1890345785: [
    { name: "clouds-sweep19", place: [-200, -200, 179.779] },
    { name: "clouds-sweep40", place: [0, 200, 197.297] },
  ],
  3775892196: [
    { name: "walls-sweep18", place: [-200, -200, 39.201] },
    { name: "walls-sweep37", place: [0, 0, 183.384] },
    // The walls-sweep18 wall from close by, where it draws the fine pebble.
    { name: "walls-close", place: [-200, -200, 39.201], close: close(-12, 1.6, 22, 0.2) },
    { name: "rock-sweep72", place: [400, 400, 40.666] },
    { name: "rock-close", near: "rock", dist: 7, close: close(3.2, 1.7, 3, 0.7) },
  ],
  648952733: [
    { name: "edge-outward", edge: [0, 555, 0] },
    { name: "edge-along", edge: [0, 555, 90] },
    { name: "edge-diag", edge: [225, 560, 225] },
    { name: "figure-close", place: [40, -60, 30], close: close(2.6, 1.5, 0, 0.9) },
    { name: "figure-side", place: [40, -60, 30], close: close(0.2, 1.2, 0, 0.9, 2.4) },
    { name: "flowers-low", place: [40, -60, 30], close: close(1.4, 0.7, 4, 0.2) },
    ...[0, 90, 180, 270].map((a) => ({ name: `tree-shade-${a}`, near: "tree", dist: 4.5, from: a, close: close(2.4, 1.5, 0.6, 1.0) })),
    { name: "bark-close", near: "tree", dist: 2.4, from: 45, close: close(0.9, 1.6, 1.6, 1.4) },
  ],
};

const b = await openBrowser();
const rows = [];
try {
  for (const [seed, shots] of Object.entries(SHOTS)) {
    const want = shots.filter((s) => !only || only.some((o) => s.name.startsWith(o)));
    if (!want.length) continue;
    const page = await b.page({ width: 1440, height: 900, dpr: 1 });
    await page.goto(gameUrl(base, { seed, gl }));
    await waitPlay(page);
    const sc = await startScreencast(page);
    const H = hook(page);
    for (const s of want) {
      await H("p.pose(null)");
      let x, z, h;
      if (s.place) [x, z, h] = s.place;
      else if (s.edge) {
        const [angDeg, e, face] = s.edge;
        const a = angDeg * DEG;
        let lo = 0;
        let hi = 900;
        for (let k = 0; k < 30; k++) {
          const mid = (lo + hi) / 2;
          if ((await H(`p.edge(${Math.cos(a) * mid}, ${Math.sin(a) * mid})`)) < e) lo = mid;
          else hi = mid;
        }
        x = Math.cos(a) * lo;
        z = Math.sin(a) * lo;
        h = face;
      } else if (s.near) {
        let c;
        if (s.near === "tree") c = (await H("p.pois()")).find((p) => p.kind === "lone-tree").pos;
        else {
          const rocks = await H("p.rocks()");
          const big = rocks.filter((r) => r.kind !== "boulder").sort((a, q) => q.r[0] * q.r[2] - a.r[0] * a.r[2])[0];
          c = big.c;
        }
        const a = (s.from ?? 200) * DEG;
        x = c[0] + Math.cos(a) * s.dist;
        z = c[2] + Math.sin(a) * s.dist;
        // Face the landmark: heading is measured like the walker's facing (atan2 of x, z toward it).
        h = (Math.atan2(c[0] - x, c[2] - z) / DEG + 360) % 360;
      }
      const st = await H(`p.place(${r3(x)}, ${r3(z)}, ${r3(h)})`);
      if (s.close) {
        const f = st.feet;
        const yaw = st.facingDeg * DEG;
        const fw = [Math.sin(yaw), 0, Math.cos(yaw)];
        const rt = [fw[2], 0, -fw[0]];
        const c = s.close;
        const eye = [f[0] - fw[0] * c.back + rt[0] * c.side, f[1] + c.up, f[2] - fw[2] * c.back + rt[2] * c.side];
        const target = [f[0] + fw[0] * c.ahead, f[1] + c.at, f[2] + fw[2] * c.ahead];
        await H(`p.pose(${JSON.stringify({ eye: eye.map(r3), target: target.map(r3), fov: 40 })})`);
      }
      await sleep(1200);
      let buf;
      try {
        buf = (await sc.next(Date.now() + 30, 4000)).buf;
      } catch {
        buf = await page.shot(null, { format: "jpeg", quality: 90 });
      }
      const file = join(out, `${s.name}.jpg`);
      writeFileSync(file, buf);
      const after = await H("p.state()");
      rows.push({ seed: +seed, name: s.name, feet: after.feet, facingDeg: after.facingDeg, eye: after.camera.eye });
      console.log(s.name, JSON.stringify(after.feet), r3(after.facingDeg));
    }
    await sc.stop();
    await page.close();
  }
} finally {
  writeFileSync(join(out, "looks.json"), JSON.stringify(rows, null, 1));
  await b.close();
}
