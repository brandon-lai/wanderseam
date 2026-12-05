#!/usr/bin/env node
// Labelled contact sheets of a tools/p1-captures.mjs run, small enough to commit, so the
// review can see every state at every width without the 60 full-size captures.
//
//   node tools/contact-sheets.mjs <captures-dir> <out-dir>
//
// One sheet per backend and width (all ten shots, in the order the capture tool takes them),
// plus one of the WebGL-off still and the 404 page at each width, if the PNGs are there
// (still-<w>.png and 404-<w>.png from tools/stills.mjs and tools/shoot.mjs).

import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const [dir, out] = process.argv.slice(2);
if (!dir || !out) {
  console.error("usage: node tools/contact-sheets.mjs <captures-dir> <out-dir>");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const caps = JSON.parse(readFileSync(join(dir, "captures.json"), "utf8"));
const ORDER = ["arrival", "walk", "poi", "accent", "sit", "wide", "edge", "reduced-arrival", "reduced-walk", "reduced-sit"];
const NAME = { webgpu: "WebGPU", webgl2: "WebGL2" };
// Tile size per capture width: half size for the 1440 frames (as the gate's judges saw them),
// half for 768, full size for 390, so each sheet stays under about 2,000 px wide.
const TILE = { 1440: [720, 450, 2], 768: [384, 512, 5], 390: [390, 844, 5] };
const G = 6, ST = 26;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const strip = (w, text) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${ST}"><rect width="${w}" height="${ST}" fill="#1e1e1e"/><text x="8" y="18" font-family="Menlo, Courier New, monospace" font-size="13" fill="#f2f2f2">${esc(text)}</text></svg>`);

// Rows of `cols` cells, each row packed left to right at the cells' own widths.
async function sheet(file, cells, cols) {
  const rows = Math.ceil(cells.length / cols);
  const ch = Math.max(...cells.map((c) => c.h));
  const comp = [];
  let width = 0;
  for (let r = 0; r < rows; r++) {
    let x = G;
    const y = G + r * (ch + ST + G);
    for (const c of cells.slice(r * cols, (r + 1) * cols)) {
      comp.push({ input: await sharp(c.src).resize(c.w, c.h, { kernel: "lanczos3", fit: "fill" }).toBuffer(), left: x, top: y });
      comp.push({ input: strip(c.w, c.label), left: x, top: y + c.h });
      x += c.w + G;
    }
    width = Math.max(width, x);
  }
  await sharp({ create: { width, height: G + rows * (ch + ST + G), channels: 3, background: { r: 128, g: 128, b: 128 } } })
    .composite(comp)
    .jpeg({ quality: 80 })
    .toFile(join(out, file));
  console.log(file, cells.length);
}

const groups = new Map();
for (const s of caps.shots) {
  const k = `${s.backend}-${s.width}`;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(s);
}
for (const [k, shots] of groups) {
  const [backend, width] = k.split("-");
  const [w, h, cols] = TILE[width];
  shots.sort((a, b) => ORDER.indexOf(a.file.slice(k.length + 1, -4)) - ORDER.indexOf(b.file.slice(k.length + 1, -4)));
  const cells = shots.map((s) => {
    const shot = s.file.slice(k.length + 1, -4);
    return { src: join(dir, s.file), w, h, label: `${NAME[backend]} ${width} · ${shot} · ${s.mode}${s.via === "screencast" ? "" : " · " + s.via}` };
  });
  await sheet(`${k}.jpg`, cells, cols);
}

const fixed = [];
for (const kind of ["still", "404"]) {
  for (const width of [1440, 768, 390]) {
    const src = join(dir, `${kind}-${width}.png`);
    if (!existsSync(src)) continue;
    const m = await sharp(src).metadata();
    const h = 450, w = Math.round((m.width / m.height) * h);
    fixed.push({ src, w, h, label: `${kind === "still" ? "WebGL off: still" : "404"} ${width}` });
  }
}
if (fixed.length) await sheet("still-and-404.jpg", fixed, 3);
