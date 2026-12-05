// Builds one round of the Phase 0 gate, exactly as docs/gates/phase-0-preregistration.md
// fixes it: 17 images (9 references, 4 engine captures, 4 controls), each resized to
// 1170×658 with lanczos3, JPEG quality 90, 4:2:0, no mozjpeg, metadata stripped, named
// with 8 random hex characters, in a new /tmp folder that holds nothing else. The
// filename-to-identity mapping and one prompt per judge (each with its own random order
// of paths) go to a private folder outside the repository.
//
//   node tools/gate-encode.mjs <secret-dir> refs=<dir> engine=<dir> control=<dir> [judges=9] [label=r1]
//
// <engine>/v0..v3.png and <control>/k0..k3.png are the captures. The prompt text is read
// from the pre-registration itself, so it can't drift from the frozen wording.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes, randomInt } from "node:crypto";
import sharp from "sharp";

const [secretDir, ...rest] = process.argv.slice(2);
if (!secretDir) {
  console.error("usage: node tools/gate-encode.mjs <secret-dir> refs=<dir> engine=<dir> control=<dir> [judges=9] [label=r1]");
  process.exit(2);
}
const opt = Object.fromEntries(rest.map((a) => [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]));
const judges = +(opt.judges ?? 9);
const label = opt.label ?? "r";

const REFS = [
  "ref-1-moonlit-lake",
  "ref-2-daisy-stream",
  "ref-3-lotus-pond",
  "ref-4-lone-tree-meadow",
  "ref-5-hydrangea-coast",
  "ref-6-afternoon-shade",
  "ref-7-country-halt",
  "ref-8-red-canoe-lake",
  "ref-9-iris-marsh",
];

const sources = [
  ...REFS.map((r) => ({ identity: `reference:${r.replace(/^ref-\d-/, "")}`, kind: "reference", src: join(opt.refs, `${r}.png`) })),
  ...[0, 1, 2, 3].map((i) => ({ identity: `engine:view${i}`, kind: "engine", src: join(opt.engine, `v${i}.png`) })),
  ...[0, 1, 2, 3].map((i) => ({ identity: `control:view${i}`, kind: "control", src: join(opt.control, `k${i}.png`) })),
];
for (const s of sources) if (!existsSync(s.src)) throw new Error(`missing ${s.src}`);

// The exact prompt, from the pre-registration's "The prompt (exact)" block.
const prereg = readFileSync(new URL("../docs/gates/phase-0-preregistration.md", import.meta.url), "utf8");
const block = prereg.split("## The prompt (exact)")[1].split("```text\n")[1].split("\n```")[0];
const PLACEHOLDER = "<one absolute path per line>";
if (!block.includes(PLACEHOLDER)) throw new Error("prompt placeholder not found in the pre-registration");

const folder = mkdtempSync(`/tmp/ws-gate-${label}-`);
const used = new Set();
const files = [];
for (const s of sources) {
  let name;
  do name = `${randomBytes(4).toString("hex")}.jpg`;
  while (used.has(name));
  used.add(name);
  const out = join(folder, name);
  await sharp(s.src)
    .removeAlpha()
    .resize(1170, 658, { kernel: "lanczos3", fit: "fill" })
    .jpeg({ quality: 90, chromaSubsampling: "4:2:0", mozjpeg: false })
    .toFile(out);
  const m = await sharp(out).metadata();
  if (m.width !== 1170 || m.height !== 658) throw new Error(`${out} is ${m.width}×${m.height}`);
  files.push({ file: name, path: out, identity: s.identity, kind: s.kind, source: resolve(s.src) });
}
if (readdirSync(folder).length !== 17) throw new Error("the round folder must hold exactly the 17 images");

const shuffle = (a) => {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
};

mkdirSync(join(secretDir, "prompts"), { recursive: true });
const prompts = [];
for (let k = 1; k <= judges; k++) {
  const order = shuffle(files.map((f) => f.path));
  const text = block.replace(PLACEHOLDER, order.join("\n"));
  const p = join(secretDir, "prompts", `judge-${String(k).padStart(2, "0")}.txt`);
  writeFileSync(p, text);
  prompts.push({ judge: k, prompt: p, order: order.map((x) => x.split("/").pop()) });
}
const mapping = { created: new Date().toISOString(), folder, sharp: sharp.versions?.sharp ?? null, files, prompts };
writeFileSync(join(secretDir, "mapping.json"), JSON.stringify(mapping, null, 2));
console.log(JSON.stringify({ folder, images: files.length, prompts: prompts.length, secret: resolve(secretDir) }));
