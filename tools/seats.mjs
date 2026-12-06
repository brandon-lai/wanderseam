// Every seat, sat on the way a player sits: for each seed, every seat the world lists
// (`p.seats()`) is approached from three sides by walking at it with a real W key, and a real
// E key is pressed beside it (Chrome DevTools Protocol key events, the same path a keyboard
// takes). The sit must take that seat: not the grass beside it, not nothing, not another seat.
//
//   node tools/seats.mjs --out=DIR [--url=http://localhost:5392/] [--seeds=a,b,c,d,e] [--gl=2]
//
// The sides: a rock from its listed facing and 120° either way round (you can reach a rock
// from anywhere); a bench or a foot seat from in front and 60° either side (the trunk, the
// boulder or the bench's back is behind them). Each try starts the walker 1.5 m beyond the
// spot it walks to, facing the seat: for a rock, 0.5 m inside its reach (or against it);
// for a bench or a foot seat, 0.7 m out. W is held until the walker is there or stops, then E is
// pressed. A try counts against the seat the sit's own rule says E takes from where the
// walker stands (the nearest listed seat within its reach), which is the approached one
// unless another seat is nearer. A walk stopped short of every seat's reach (a trunk or a
// wall in the way) is retried by walking in from 5 m nearer the world's centre ("inward"),
// then by placing the walker at its spot directly ("placed"); a try still out of reach
// after that is reported apart, as unreached. Writes DIR/seats.json and a PNG per mismatch.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gameUrl, gitSha, hook, loadavg, openBrowser, sleep, waitPlay } from "./play-lib.mjs";

const arg = (k, d) => {
  const a = process.argv.find((s) => s.startsWith(`--${k}=`));
  return a ? a.slice(k.length + 3) : d;
};
const out = arg("out", null);
if (!out) throw new Error("--out=DIR is needed");
const base = arg("url", "http://localhost:5392/");
const seeds = arg("seeds", "3059416663,648952733,1364720543,4261547945,2877542305").split(",").map(Number);
const gl = arg("gl", null);
/** Only these seats (seat indices, comma separated), for rerunning a few. */
const only = arg("only", null)?.split(",").map(Number) ?? null;
mkdirSync(out, { recursive: true });

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const DEG = Math.PI / 180;
const d2 = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

const b = await openBrowser();
const report = { url: base, sha: gitSha(), gl, startedAt: new Date().toISOString(), load: [loadavg()], seeds: {} };
let mismatches = 0;
let tries = 0;
try {
  for (const seed of seeds) {
    const page = await b.page({ width: 960, height: 600, dpr: 1 });
    await page.send("Page.bringToFront");
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.goto(gameUrl(base, { seed, gl }));
    await waitPlay(page);
    const H = hook(page);
    const key = (type, code, k, vk) =>
      page.send("Input.dispatchKeyEvent", { type, code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(type === "keyDown" && k.length === 1 ? { text: k } : {}) });
    const info = await H("({ ...p.world(), backend: window.__ws.backend })");
    const seats = await H("p.seats()");
    log("seed", seed, info.hash, info.backend, "seats", seats.length);
    const rows = [];
    /** The seat E takes from the feet by the sit's own rule, or -1. */
    const expected = (feet) => {
      let best = -1;
      let bd = Infinity;
      seats.forEach((s, i) => {
        const d = d2(feet, s.pos);
        if (d < s.reach && d < bd) [best, bd] = [i, d];
      });
      return best;
    };
    for (let i = 0; i < seats.length; i++) {
      if (only && !only.includes(i)) continue;
      const s = seats[i];
      const rock = s.kind === "rock";
      const turns = rock ? [0, 120, -120] : [0, 60, -60];
      const stop = rock ? s.reach - 0.5 : 0.7;
      for (const t of turns) {
        const a = s.facing + t * DEG;
        const dx = Math.cos(a);
        const dz = Math.sin(a);
        const from = stop + 1.5;
        let how = "walked";
        await H(`p.place(${s.pos[0] + dx * from}, ${s.pos[2] + dz * from}, ${Math.atan2(-dz, -dx) / DEG})`);
        // Walk at it with W until there, or stopped against it.
        const walk = async (ms) => {
          await key("keyDown", "KeyW", "w", 87);
          const t0 = Date.now();
          let last = Infinity;
          let still = 0;
          while (Date.now() - t0 < ms) {
            await sleep(50);
            const d = d2((await H("p.state()")).feet, s.pos);
            if (d <= stop + 0.05) break;
            still = last - d < 0.01 ? still + 1 : 0;
            if (still >= 4) break;
            last = d;
          }
          await key("keyUp", "KeyW", "w", 87);
          await sleep(350);
          return (await H("p.state()")).feet;
        };
        let feet = await walk(3000);
        let want = expected(feet);
        if (want < 0) {
          // The test's placement goes through the route planner, which keeps off ground past
          // the core and near rocks; walk in from 5 m nearer the centre instead, as a player would.
          const m = Math.hypot(s.pos[0], s.pos[2]) || 1;
          const ix = s.pos[0] - (s.pos[0] / m) * (stop + 5);
          const iz = s.pos[2] - (s.pos[2] / m) * (stop + 5);
          const f = (await H(`p.place(${ix}, ${iz}, 0)`)).feet;
          await H(`p.place(${f[0]}, ${f[2]}, ${Math.atan2(s.pos[2] - f[2], s.pos[0] - f[0]) / DEG})`);
          feet = await walk(8000);
          want = expected(feet);
          how = "inward";
        }
        if (want < 0) {
          // The walk was stopped short (a trunk, a wall, a steep bank): stand at the spot it
          // was walking to instead, so the seat is still tried from this side.
          feet = (await H(`p.place(${s.pos[0] + dx * stop}, ${s.pos[2] + dz * stop}, ${Math.atan2(-dz, -dx) / DEG})`)).feet;
          await sleep(350);
          feet = (await H("p.state()")).feet;
          want = expected(feet);
          how = "placed";
        }
        await key("keyDown", "KeyE", "e", 69);
        await sleep(60);
        await key("keyUp", "KeyE", "e", 69);
        let got = null;
        for (let k = 0; k < 15; k++) {
          await sleep(80);
          got = await H("p.state()");
          if (got.sitting) break;
        }
        const row = {
          seat: i,
          kind: s.kind,
          turn: t,
          how,
          dist: +d2(feet, s.pos).toFixed(2),
          expected: want,
          sat: got.sitting ?? null,
          satSeat: got.seat ?? null,
        };
        row.reached = want >= 0;
        row.ok = row.reached ? row.satSeat === want : row.sat === "grass" || row.sat === null;
        tries++;
        if (!row.ok) {
          mismatches++;
          await page.shot(join(out, `${seed}-seat${i}-${s.kind}-turn${t}-got-${row.sat}${row.satSeat ?? ""}.png`));
          log("MISMATCH", seed, JSON.stringify(row));
        }
        rows.push(row);
      }
    }
    const tally = {};
    for (const r of rows) {
      const k = !r.reached ? "unreached" : r.ok ? `${r.kind}:ok` : `${r.kind}:->${r.sat}`;
      tally[k] = (tally[k] ?? 0) + 1;
    }
    const errors = page.logs.filter((l) => /error|exception/i.test(l));
    report.seeds[seed] = { hash: info.hash, backend: info.backend, seats: seats.length, tally, pageErrors: errors.length, rows };
    log("seed", seed, JSON.stringify(tally), "page errors", errors.length);
    await page.close?.();
    report.load.push(loadavg());
  }
} finally {
  report.tries = tries;
  report.mismatches = mismatches;
  report.unreached = Object.values(report.seeds).reduce((n, s) => n + s.rows.filter((r) => !r.reached).length, 0);
  writeFileSync(join(out, "seats.json"), JSON.stringify(report, null, 1));
  await b.close();
}
log("tries", tries, "mismatches", mismatches, "unreached", report.unreached);
process.exit(mismatches ? 1 : 0);
