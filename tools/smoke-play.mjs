#!/usr/bin/env node
// Phase 1 smoke test of the live game in a real browser (Chrome with the GPU, over CDP):
// the walkable world works on the deployed build. Called by tools/smoke.sh.
//
//   node tools/smoke-play.mjs [base-url]      # default https://wanderseam.vercel.app/
//
// Keys go in as real key events (CDP Input.dispatchKeyEvent) straight after the page loads,
// with no click first, so "keys work as soon as the page has focus" is what's tested. The
// layout hash is checked against this checkout's own generator (src/world/generate.ts), so
// the deployed world is the repository's, on both backends.
// Prints "ok"/"FAIL" per check, then "smoke-play: passed/total"; exits 1 on any failure.

import { join, resolve } from "node:path";
import { openBrowser, hook, waitPlay, sleep } from "./play-lib.mjs";

const base = process.argv[2] ?? "https://wanderseam.vercel.app/";
const SEED = 12345;
const root = resolve(import.meta.dirname, "..");
const { generate } = await import(join(root, "src/world/generate.ts"));
const want = generate(SEED).world.hash;

let n = 0;
let fail = 0;
const check = (name, ok, detail = "") => {
  n++;
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
};

const KEYS = {
  KeyW: ["w", 87],
  KeyE: ["e", 69],
  Space: [" ", 32],
  ShiftLeft: ["Shift", 16],
};
const keyEvent = (page, type, code) => {
  const [key, vk] = KEYS[code];
  return page.send("Input.dispatchKeyEvent", {
    type,
    code,
    key,
    windowsVirtualKeyCode: vk,
    nativeVirtualKeyCode: vk,
    ...(type === "keyDown" && key.length === 1 ? { text: key } : {}),
    ...(code === "ShiftLeft" ? { location: 1 } : {}),
  });
};
const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

const b = await openBrowser();
try {
  // WebGPU, a fixed seed: the layout, then a player's keys.
  const page = await b.page({ width: 1440, height: 900, dpr: 1 });
  await page.send("Page.bringToFront");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.goto(`${base}?seed=${SEED}`);
  await waitPlay(page);
  const H = hook(page);
  const backend = await page.evaluate("window.__ws.backend");
  check("WebGPU backend", backend === "WebGPU", backend);
  const world = await H("p.world()");
  check(`layout hash for seed ${SEED} equals this checkout's generator`, world.hash === want, `${world.hash} vs ${want}`);
  await H("p.checks.start()");
  // No HUD: nothing on screen but the canvas while playing.
  const text = await page.evaluate(`(() => {
    const out = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      const s = t.textContent.trim();
      const e = t.parentElement;
      if (!s || !e || e.closest("noscript, script, style, [hidden]")) continue;
      const cs = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) continue;
      if (r.width <= 1 || r.height <= 1 || cs.clipPath.includes("inset(50%)") || cs.clip === "rect(0px, 0px, 0px, 0px)") continue;
      out.push(s.slice(0, 40));
    }
    return out;
  })()`);
  check("no text on screen while playing (no HUD)", text.length === 0, text.join(" | "));

  // Walk: W held 2 s, as the very first input.
  let s0 = await H("p.state()");
  await keyEvent(page, "keyDown", "KeyW");
  await sleep(2000);
  await keyEvent(page, "keyUp", "KeyW");
  await sleep(300);
  let s1 = await H("p.state()");
  const walked = flat(s0.feet, s1.feet);
  check("W walks at about 1.4 m/s (keys work on focus, no click)", walked > 2 && walked < 3.8 && s1.grounded, `${walked.toFixed(2)} m in 2 s, grounded ${s1.grounded}`);

  // Run: Shift + W.
  await keyEvent(page, "keyDown", "ShiftLeft");
  await keyEvent(page, "keyDown", "KeyW");
  let top = 0;
  for (let i = 0; i < 12; i++) {
    await sleep(150);
    top = Math.max(top, (await H("p.state()")).speed);
  }
  await keyEvent(page, "keyUp", "KeyW");
  await keyEvent(page, "keyUp", "ShiftLeft");
  check("Shift runs at about 4 m/s", top > 3.5 && top < 4.6, `top speed ${top.toFixed(2)} m/s`);
  await sleep(800);

  // Hop: Space leaves the ground and comes back.
  await keyEvent(page, "keyDown", "Space");
  let left = false;
  for (let i = 0; i < 20 && !left; i++) {
    await sleep(25);
    const s = await H("p.state()");
    left = !s.grounded || s.vy > 0.5;
  }
  await keyEvent(page, "keyUp", "Space");
  await sleep(900);
  s1 = await H("p.state()");
  check("Space hops and lands", left && s1.grounded, `left ground ${left}, grounded after ${s1.grounded}`);

  // Sit: E on the open grass of the arrival; E again stands.
  await keyEvent(page, "keyDown", "KeyE");
  await sleep(90);
  await keyEvent(page, "keyUp", "KeyE");
  let sat = null;
  for (let i = 0; i < 30 && !sat; i++) {
    await sleep(100);
    sat = (await H("p.state()")).sitting;
  }
  check("E sits", !!sat, sat ? JSON.stringify(sat).slice(0, 80) : "not sitting after 3 s");
  await sleep(2500);
  const mode = (await H("p.state()")).camera.mode;
  check("sitting pulls the camera back into the sit shot", mode === "sit", mode);
  await keyEvent(page, "keyDown", "KeyE");
  await sleep(90);
  await keyEvent(page, "keyUp", "KeyE");
  await sleep(1500);
  check("E stands up again", !(await H("p.state()")).sitting);

  const rep = await H("p.checks.report()");
  const fails = Object.entries(rep.counts ?? {}).filter(([, v]) => v > 0);
  check("automated checks: zero failures over the session", fails.length === 0, fails.map(([k, v]) => `${k} ${v}`).join(", ") || `${rep.steps ?? "?"} steps, ${rep.frames ?? "?"} frames`);
  await page.close?.();

  // WebGL2: the same world.
  const gl = await b.page({ width: 1440, height: 900, dpr: 1 });
  await gl.goto(`${base}?seed=${SEED}&gl=2`);
  await waitPlay(gl);
  const glBackend = await gl.evaluate("window.__ws.backend");
  check("?gl=2 runs on WebGL2", glBackend === "WebGL2", glBackend);
  const glHash = (await hook(gl)("p.world()")).hash;
  check("WebGL2 builds the same layout", glHash === want, `${glHash} vs ${want}`);
  await gl.close?.();

  // A fresh random seed on every load.
  const seeds = [];
  for (let i = 0; i < 2; i++) {
    const r = await b.page({ width: 1440, height: 900, dpr: 1 });
    await r.goto(base);
    await r.waitFor("window.__ws && window.__ws.stage === 'play'", 120000);
    seeds.push((await hook(r)("p.world()")).seed);
    await r.close?.();
  }
  check("each load without ?seed= draws a fresh seed", seeds[0] !== seeds[1] && seeds.every(Number.isFinite), seeds.join(", "));
} catch (e) {
  check("ran to the end", false, String(e?.message ?? e).split("\n")[0]);
} finally {
  await b.close();
}
console.log(`smoke-play: ${n - fail}/${n} passed`);
process.exit(fail ? 1 : 0);
