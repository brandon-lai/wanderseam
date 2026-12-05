#!/usr/bin/env node
// The ship stills, rendered by the engine on WebGPU at their exact sizes (headless Chrome on the
// real GPU, DPR 1), so the page without WebGL and the share card show the game as it is now:
//
//   public/still.jpg (1600×1000), public/og.jpg (1200×630): ?capture=1&view=0&scale=1, the
//     arrival view of the capture seed (src/switches.ts DEFAULT_SEED).
//   public/still-tall.jpg (780×1688): a portrait frame of that view cuts the tree off at its
//     edge, so this one walks up to the lone tree on the same seed, as p1-captures' "poi" shot.
//
//   node tools/stills.mjs [--url=http://localhost:5392/] [--out=public]

import { join, resolve } from "node:path";
import sharp from "sharp";
import { openBrowser, waitPlay, hook, gameUrl, sleep } from "./play-lib.mjs";

const arg = (name, dflt) => {
  const a = process.argv.find((s) => s.startsWith(`--${name}=`));
  return a ? a.slice(a.indexOf("=") + 1) : dflt;
};
const root = resolve(import.meta.dirname, "..");
const base = arg("url", "http://localhost:5392/");
const out = resolve(root, arg("out", "public"));
const { DEFAULT_SEED } = await import(join(root, "src/switches.ts"));
const DEG = Math.PI / 180;

const save = async (png, file) => {
  const info = await sharp(png).jpeg({ quality: 84, mozjpeg: true }).toFile(join(out, file));
  console.log(file, `${info.width}×${info.height}`, `${Math.round(info.size / 1024)} KB`);
};

async function capture(b, width, height, file) {
  const page = await b.page({ width, height, dpr: 1 });
  await page.goto(gameUrl(base, { capture: 1, view: 0, scale: 1 }));
  await page.waitFor("window.__ws && window.__ws.ready && window.__ws.backend === 'WebGPU'", 120000);
  await sleep(4000);
  await save(await page.shot(null), file);
  await page.close?.();
}

async function towardTree(b, width, height, file) {
  const page = await b.page({ width, height, dpr: 1 });
  await page.goto(gameUrl(base, { seed: DEFAULT_SEED }));
  await waitPlay(page);
  if ((await page.evaluate("window.__ws.backend")) !== "WebGPU") throw new Error("not WebGPU");
  const H = hook(page);
  const accent = await H("p.accent()");
  const pois = await H("p.pois()");
  const tree = pois.find((q) => q.kind === "lone-tree") ?? pois[0];
  const ax = accent.pos[0] - tree.pos[0];
  const az = accent.pos[2] - tree.pos[2];
  const al = Math.hypot(ax, az) || 1;
  await H(`p.place(${tree.pos[0] + (ax / al) * 44}, ${tree.pos[2] + (az / al) * 44}, ${Math.atan2(-az, -ax) / DEG})`);
  await sleep(800);
  await H(`p.key("KeyW", true)`);
  await sleep(3000);
  await save(await page.shot(null), file);
  await H("p.release()");
  await page.close?.();
}

const b = await openBrowser();
try {
  await capture(b, 1600, 1000, "still.jpg");
  await capture(b, 1200, 630, "og.jpg");
  await towardTree(b, 780, 1688, "still-tall.jpg");
} finally {
  await b.close();
}
