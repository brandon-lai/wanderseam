// Twenty cuts in a row through real input, for each way of holding the knife: the mouse (the
// right button held, a left drag), a trackpad with F held and a one-finger drag, a trackpad's
// Ctrl-press drag (one press that is both), and a gamepad (the left trigger held, a right-stick
// flick). Mouse and keys go through the Chrome DevTools Protocol's Input domain, the path a real
// mouse, trackpad and keyboard take into the page; a trackpad's click-drag reaches the page as
// the same mouse events. The pad is a stand-in for navigator.getGamepads (installed before the
// page loads, connected after it plays with a gamepadconnected event), so the game reads it
// through the Gamepad API as it reads a real pad. The hook is only read (the knife's plane
// on screen, its state), never used to cut.
//
//   node tools/knife-input.mjs --out=DIR [--url=http://localhost:5392/] [--seed=S]
//        [--modes=mouse,trackpad-f,trackpad-ctrl,pad] [--cuts=20] [--gl=2]
//
// Cuts alternate doorways (drawn upward, about 2.5 m) and windows (about 2 m across, tilted
// a little). Each must land (the knife's cut count goes up by one) as what was drawn. Before
// and after each mode, a plain drag must still turn the camera (Phase 1's mouse look). A cut
// the knife refuses (a wall too close) turns the camera with a drag and is tried again, at
// most six times, logged. Writes DIR/knife-input.json; exits 1 on any failure.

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
const seed = Number(arg("seed", "1364720543"));
const modes = arg("modes", "mouse,trackpad-f,trackpad-ctrl,pad").split(",");
const total = Number(arg("cuts", "20"));
const gl = arg("gl", null);
mkdirSync(out, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const W = 1280;
const H_ = 800;
const PAD_STUB = `(() => {
  const st = { on: false, axes: [0, 0, 0, 0], buttons: new Array(17).fill(false) };
  window.__padStub = st;
  navigator.getGamepads = () => [st.on ? {
    id: "stub (STANDARD GAMEPAD)", index: 0, connected: true, mapping: "standard", timestamp: performance.now(),
    axes: st.axes.slice(), buttons: st.buttons.map((p) => ({ pressed: p, touched: p, value: p ? 1 : 0 })),
  } : null];
})();`;

const b = await openBrowser();
const report = { url: base, sha: gitSha(), seed, gl, startedAt: new Date().toISOString(), load: [loadavg()], modes: {} };
let failures = 0;
try {
  for (const mode of modes) {
    const page = await b.page({ width: W, height: H_, dpr: 1 });
    await page.send("Page.bringToFront");
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    if (mode === "pad") await page.send("Page.addScriptToEvaluateOnNewDocument", { source: PAD_STUB });
    await page.goto(gameUrl(base, { seed, gl }));
    await waitPlay(page);
    const H = hook(page);
    const backend = await page.evaluate("window.__ws.backend");
    const mouse = (type, x, y, o = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, pointerType: "mouse", ...o });
    const key = (type, code, k, vk, modifiers = 0) =>
      page.send("Input.dispatchKeyEvent", { type, code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
    const pad = (s) => page.evaluate(`Object.assign(window.__padStub, ${JSON.stringify(s)}), 1`);
    const cx = W / 2;
    const cy = H_ / 2;
    const toPx = ([x, y]) => [((x + 1) / 2) * W, ((1 - y) / 2) * H_];

    /** A plain left drag across the screen: the camera's yaw must move. */
    const lookCheck = async () => {
      const y0 = (await H("p.state()")).camera.yawDeg;
      await mouse("mouseMoved", cx, cy);
      await mouse("mousePressed", cx, cy, { button: "left", buttons: 1, clickCount: 1 });
      for (let i = 1; i <= 10; i++) {
        await mouse("mouseMoved", cx + i * 12, cy, { button: "left", buttons: 1 });
        await sleep(20);
      }
      await mouse("mouseReleased", cx + 120, cy, { button: "left", buttons: 0, clickCount: 1 });
      await sleep(400);
      const y1 = (await H("p.state()")).camera.yawDeg;
      let dy = Math.abs(y1 - y0);
      if (dy > 180) dy = 360 - dy;
      return { yawDeg: +dy.toFixed(2), ok: dy > 3 };
    };

    if (mode === "pad") {
      await pad({ on: true });
      await page.evaluate(`window.dispatchEvent(new Event("gamepadconnected")), 1`);
      await sleep(100);
    }
    const lookBefore = await lookCheck();
    const rows = [];
    let turns = 0;
    for (let i = 0; i < total; i++) {
      const door = i % 2 === 0;
      const tilt = ((i * 7) % 5) * 0.08 - 0.16;
      // Plane points (u right of centre, v above the ground there): a doorway drawn upward,
      // or a window across.
      const a = door ? [0.1 + tilt, 0.15] : [-1.0, 1.35 - tilt];
      const z = door ? [-0.1 - tilt, 2.65] : [1.0, 1.35 + tilt];
      let row = null;
      for (let attempt = 0; attempt <= 6; attempt++) {
        const before = await H("p.knife.state()");
        if (mode === "pad") {
          await pad({ buttons: Object.assign(new Array(17).fill(false), { 6: true }) });
          await sleep(200);
          // Out to full reach over a few frames, held, and back: up for a doorway, across for a window.
          const [fx, fy] = door ? [tilt * 0.5, -1] : [1, -tilt];
          for (const f of [0.3, 0.7, 1, 1]) {
            await pad({ axes: [0, 0, fx * f, fy * f] });
            await sleep(25);
          }
          await pad({ axes: [0, 0, 0, 0] });
          await sleep(150);
        } else {
          const A = await H(`p.knife.toScreen(${a[0]}, ${a[1]})`);
          const Z = await H(`p.knife.toScreen(${z[0]}, ${z[1]})`);
          if (!A || !Z) throw new Error("cut points behind the camera");
          const [ax, ay] = toPx(A);
          const [zx, zy] = toPx(Z);
          const ctrl = mode === "trackpad-ctrl" ? 2 : 0;
          let held = 1;
          if (mode === "mouse") {
            await mouse("mouseMoved", cx, cy);
            await mouse("mousePressed", cx, cy, { button: "right", buttons: 2, clickCount: 1 });
            held = 3;
          } else if (mode === "trackpad-f") await key("keyDown", "KeyF", "f", 70);
          await sleep(180);
          await mouse("mouseMoved", ax, ay, { buttons: held & 2 });
          await mouse("mousePressed", ax, ay, { button: "left", buttons: held, clickCount: 1, modifiers: ctrl });
          const n = 14;
          for (let k = 1; k <= n; k++) {
            const t = k / n;
            await mouse("mouseMoved", ax + (zx - ax) * t, ay + (zy - ay) * t, { button: "left", buttons: held, modifiers: ctrl });
            await sleep(22);
          }
          await mouse("mouseReleased", zx, zy, { button: "left", buttons: held & 2, clickCount: 1, modifiers: ctrl });
          await sleep(120);
          if (mode === "mouse") await mouse("mouseReleased", cx, cy, { button: "right", buttons: 0, clickCount: 1 });
          if (mode === "trackpad-f") await key("keyUp", "KeyF", "f", 70);
        }
        if (mode === "pad") await pad({ buttons: new Array(17).fill(false) });
        await sleep(250);
        const after = await H("p.knife.state()");
        const landed = after.cuts === before.cuts + 1;
        const kind = after.last?.kind ?? null;
        if (kind === "refused" || (!landed && before.refused)) {
          turns++;
          await mouse("mouseMoved", cx, cy);
          await mouse("mousePressed", cx, cy, { button: "left", buttons: 1, clickCount: 1 });
          for (let k = 1; k <= 8; k++) await mouse("mouseMoved", cx + k * 30, cy, { button: "left", buttons: 1 });
          await mouse("mouseReleased", cx + 240, cy, { button: "left", buttons: 0, clickCount: 1 });
          await sleep(500);
          continue;
        }
        const want = door ? "door" : "window";
        row = { i, want, landed, kind, length: after.last ? +after.last.length.toFixed(2) : null, angle: after.last ? +after.last.angle.toFixed(1) : null, attempts: attempt + 1 };
        row.ok = landed && kind === want;
        break;
      }
      if (!row) row = { i, ok: false, why: "refused seven times" };
      if (!row.ok) {
        failures++;
        log("FAIL", mode, JSON.stringify(row));
        await page.shot(join(out, `${mode}-cut${i}.png`));
      }
      rows.push(row);
      // Between cuts, a short walk so the plane is somewhere new.
      if (i % 4 === 3) {
        await key("keyDown", "KeyW", "w", 87);
        await sleep(900);
        await key("keyUp", "KeyW", "w", 87);
        await sleep(200);
      }
    }
    const lookAfter = await lookCheck();
    if (!lookBefore.ok || !lookAfter.ok) failures++;
    const errors = page.logs.filter((l) => /error|exception/i.test(l));
    const ok = rows.filter((r) => r.ok).length;
    report.modes[mode] = { backend, ok, total, turns, lookBefore, lookAfter, pageErrors: errors.length, rows };
    log(mode, backend, `${ok}/${total} cuts`, "turns", turns, "look", lookBefore.yawDeg, lookAfter.yawDeg, "page errors", errors.length);
    await page.close();
    report.load.push(loadavg());
  }
} finally {
  report.failures = failures;
  writeFileSync(join(out, "knife-input.json"), JSON.stringify(report, null, 1));
  await b.close();
}
log("failures", failures);
process.exit(failures ? 1 : 0);
