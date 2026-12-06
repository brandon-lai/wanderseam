#!/usr/bin/env node
// The Phase 2 gate's judges, exactly as docs/gates/phase-2-preregistration.md fixes them
// (rounds 1 to 4) or docs/gates/phase-2-round-5-preregistration.md (round 5 on, the cut with
// no visible threads: --prereg= that file and --plants=none,shards,box,edge,residue).
//
//   node tools/gate2-judge.mjs encode <secret-dir> --label=r1 --run=<seed>:<dir> [--run=…] [--judges=9]
//        [--prereg=docs/gates/…md] [--plants=a,b,…]
//   node tools/gate2-judge.mjs score <secret-dir> <answers-dir> [out-dir]
//   node tools/gate2-judge.mjs record <secret-dir> <out-dir>
//
// encode: a seed's cards are its 20-cut session's cuts (<dir>/session/cuts.json), every one
// but the scratches (which are meant to draw nothing), and one planted cut from each of its
// planted sessions (<dir>/plant-<P>/cuts.json), picked at random among that session's
// non-scratch cuts. A card is one cut: its strip's five frames (at release and 60, 200, 500
// and 1200 ms after) each cropped round the knife's plane as it stood at release (16:10, at
// least 480 px wide, with 10% to spare), and the whole frame at 1200 ms; six 640×400 cells
// (lanczos3), 3×2, each labelled with its time, and the card's random 6-hex ID in a strip
// along the bottom; JPEG q90 with a random 8-hex name. For each judge the seed's cards go
// in a fresh random order into a new /tmp folder holding only that judge's cards. The
// prompt is the pre-registration's exact text with the card list filled in. The
// ID-to-card mapping and the prompts go to <secret-dir>, outside the repository, until
// every judge has answered.
//
// score: <answers-dir>/<seed>/NN-<model>.txt, one raw answer per judge (01 to 05 the five
// pre-registered judges, 06 onward the substitutes in order). A card is flagged by a judge
// whose line for it says "broken" or "ugly". Unscorable answers, substitutes and the
// majority are as in Phase 1 (tools/gate1-judge.mjs).
//
// record: the committed record: per seed, every card in cut order, labelled with what it is.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, existsSync, copyFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes, randomInt } from "node:crypto";
import sharp from "sharp";

const [cmd, ...argv] = process.argv.slice(2);
const flags = Object.fromEntries(argv.filter((a) => a.startsWith("--") && !a.startsWith("--run=")).map((a) => [a.slice(2, a.includes("=") ? a.indexOf("=") : undefined), a.includes("=") ? a.slice(a.indexOf("=") + 1) : true]));
const pos = argv.filter((a) => !a.startsWith("--"));

const FRAME = { w: 1440, h: 900 };
const STRIP_MS = [0, 60, 200, 500, 1200];
const CELL = { w: 640, h: 400, label: 30, gap: 6 };
const ID_STRIP = 44;
const CARD = { w: 3 * CELL.w + 4 * CELL.gap, h: 2 * (CELL.h + CELL.label) + 3 * CELL.gap + ID_STRIP };
const GUTTER = { r: 128, g: 128, b: 128 };
const PLANTS = typeof flags.plants === "string" ? flags.plants.split(",") : ["none", "slab", "shards", "box"];
const PREREG = typeof flags.prereg === "string" ? resolve(flags.prereg) : new URL("../docs/gates/phase-2-preregistration.md", import.meta.url);

const shuffle = (a) => {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
};
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const strip = (w, h, text, size) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#1e1e1e"/><text x="12" y="${Math.round(h * 0.72)}" font-family="Menlo, Courier New, monospace" font-size="${size}" fill="#f2f2f2">${esc(text)}</text></svg>`);

/** The crop round the plane's reach at release, in frame pixels: 16:10, at least 480 wide,
 *  10% to spare, inside the frame (the whole frame if it doesn't fit, or the plane was
 *  behind the camera). */
export function cropOf(box) {
  if (!box || box.some((p) => !p)) return { left: 0, top: 0, width: FRAME.w, height: FRAME.h };
  const xs = box.map(([x]) => ((x + 1) / 2) * FRAME.w);
  const ys = box.map(([, y]) => ((1 - y) / 2) * FRAME.h);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  let w = Math.max((x1 - x0) * 1.1, (y1 - y0) * 1.1 * 1.6, 480);
  let h = w / 1.6;
  if (w >= FRAME.w || h >= FRAME.h) return { left: 0, top: 0, width: FRAME.w, height: FRAME.h };
  w = Math.round(w);
  h = Math.round(h);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const left = Math.round(Math.max(0, Math.min(FRAME.w - w, cx - w / 2)));
  const top = Math.round(Math.max(0, Math.min(FRAME.h - h, cy - h / 2)));
  return { left, top, width: w, height: h };
}

/** A seed's cards: its session's cuts (not the scratches) and one cut per planted session. */
function cardsOf(seed, dir) {
  const cards = [];
  const tag = (i) => String(i).padStart(2, "0");
  const strips = (d, i) => STRIP_MS.map((ms) => resolve(d, "strips", `${tag(i)}-${ms}.jpg`));
  const sd = join(dir, "session");
  const cuts = JSON.parse(readFileSync(join(sd, "cuts.json"), "utf8"));
  for (const c of cuts) {
    if (c.expect === null) continue;
    cards.push({ kind: "cut", what: `cut ${c.i} ${c.type} -> ${c.landed ? c.last?.kind : "nothing"}`, i: c.i, box: c.box, frames: strips(sd, c.i) });
  }
  for (const p of PLANTS) {
    const pd = join(dir, `plant-${p}`);
    const pc = JSON.parse(readFileSync(join(pd, "cuts.json"), "utf8")).filter((c) => c.expect !== null);
    if (!pc.length) throw new Error(`seed ${seed}: plant ${p} has no cut to show`);
    const c = pc[randomInt(pc.length)];
    cards.push({ kind: "plant", plant: p, what: `plant ${p} (cut ${c.i} ${c.type})`, i: c.i, box: c.box, frames: strips(pd, c.i) });
  }
  for (const c of cards) for (const f of c.frames) if (!existsSync(f)) throw new Error(`missing ${f}`);
  return cards;
}

const LABELS = ["at release", "+60 ms", "+200 ms", "+500 ms", "+1200 ms", "+1200 ms, whole screen"];

async function card(c, file, idText) {
  const crop = cropOf(c.box);
  const comp = [];
  const srcs = [...c.frames, c.frames[4]];
  for (let k = 0; k < 6; k++) {
    const x = CELL.gap + (k % 3) * (CELL.w + CELL.gap);
    const y = CELL.gap + Math.floor(k / 3) * (CELL.h + CELL.label + CELL.gap);
    let img = sharp(srcs[k]).removeAlpha();
    if (k < 5) img = img.extract(crop);
    comp.push({ input: await img.resize(CELL.w, CELL.h, { kernel: "lanczos3", fit: "fill" }).toBuffer(), left: x, top: y });
    comp.push({ input: strip(CELL.w, CELL.label, LABELS[k], 18), left: x, top: y + CELL.h });
  }
  comp.push({ input: strip(CARD.w, ID_STRIP, idText, 26), left: 0, top: CARD.h - ID_STRIP });
  await sharp({ create: { width: CARD.w, height: CARD.h, channels: 3, background: GUTTER } })
    .composite(comp)
    .jpeg({ quality: 90, chromaSubsampling: "4:2:0", mozjpeg: false })
    .toFile(file);
  return crop;
}

/** The exact prompt from the pre-registration's "The prompt (exact)" block. */
const PLACEHOLDER = "<one line per card: its path, then its ID>";
function promptBlock() {
  const prereg = readFileSync(PREREG, "utf8");
  const block = prereg.split("## The prompt (exact)")[1].split("```text\n")[1].split("\n```")[0];
  if (!block.includes(PLACEHOLDER)) throw new Error("prompt placeholder not found in the pre-registration");
  return block;
}

async function encode() {
  const secretDir = pos[0];
  const runs = argv.filter((a) => a.startsWith("--run=")).map((a) => a.slice(6));
  if (!secretDir || !runs.length) throw new Error("usage: encode <secret-dir> --label=r1 --run=<seed>:<dir> …");
  const judges = Number(flags.judges ?? 9);
  const label = flags.label ?? "r";
  const block = promptBlock();
  const used = new Set();
  const mapping = { created: new Date().toISOString(), label, prereg: String(PREREG), plants: PLANTS, cell: CELL, card: CARD, seeds: {} };
  mkdirSync(join(secretDir, "prompts"), { recursive: true });
  for (const run of runs) {
    const seed = run.slice(0, run.indexOf(":"));
    const dir = run.slice(run.indexOf(":") + 1);
    const cards = cardsOf(seed, dir);
    for (const c of cards) {
      let id;
      do id = randomBytes(3).toString("hex");
      while (used.has(id));
      used.add(id);
      c.id = id;
      c.crop = cropOf(c.box);
    }
    const seedMap = { dir: resolve(dir), cards, judges: [] };
    for (let n = 1; n <= judges; n++) {
      const folder = mkdtempSync(`/tmp/ws-gate2-${label}-${seed}-j${String(n).padStart(2, "0")}-`);
      const order = shuffle(cards);
      const list = [];
      for (const c of order) {
        let name;
        do name = `${randomBytes(4).toString("hex")}.jpg`;
        while (used.has(name));
        used.add(name);
        const file = join(folder, name);
        await card(c, file, c.id);
        list.push({ file, id: c.id });
      }
      if (readdirSync(folder).length !== list.length) throw new Error(`${folder} must hold only its cards`);
      const text = block.replace(PLACEHOLDER, list.map((s) => `${s.file}  ${s.id}`).join("\n"));
      const prompt = join(secretDir, "prompts", `${seed}-judge-${String(n).padStart(2, "0")}.txt`);
      writeFileSync(prompt, text);
      seedMap.judges.push({ n, folder, prompt, cards: list });
    }
    mapping.seeds[seed] = seedMap;
    console.error(`seed ${seed}: ${cards.length} cards (${cards.filter((c) => c.kind === "cut").length} cuts, ${PLANTS.length} planted), ${judges} judges`);
  }
  mapping.sharp = sharp.versions?.sharp ?? null;
  writeFileSync(join(secretDir, "mapping.json"), JSON.stringify(mapping, null, 1));
  console.log(JSON.stringify({ secret: resolve(secretDir), seeds: Object.keys(mapping.seeds), prompts: join(resolve(secretDir), "prompts") }));
}

const CANT_VIEW = /\b(?:can(?:no|')t|unable to|could not|couldn't|was not able to|wasn't able to|did not|didn't)\s+(?:view|open|access|load|display|see)\s+(?:the\s+|any\s+|these\s+|this\s+)?(?:images?|files?|cards?|frames?|them|it)\b/i;
const FLAG = new Set(["broken", "ugly"]);

export function parse(raw, ids) {
  const text = raw.replace(/```[a-z]*\n?/gi, "").replace(/\*\*/g, "").replace(/`/g, "");
  const problems = [];
  const verdicts = new Map();
  for (const line of text.split("\n")) {
    const m = line.match(/\b([0-9a-f]{6})\b\s*[:\-–—]\s*(ok|broken|ugly)\b\s*(?:[-–—:]\s*)?(.*)$/i);
    if (!m) {
      if (CANT_VIEW.test(line)) problems.push("says it couldn't view the cards");
      for (const x of line.matchAll(/\b([0-9a-f]{6})\b/gi)) if (!ids.has(x[1].toLowerCase()) && /[0-9]/.test(x[1]) && /[a-f]/i.test(x[1])) problems.push(`names ${x[1].toLowerCase()}, which isn't on its cards`);
      continue;
    }
    const id = m[1].toLowerCase();
    const v = m[2].toLowerCase();
    if (!ids.has(id)) {
      problems.push(`names ${id}, which isn't on its cards`);
      continue;
    }
    if (verdicts.has(id) && verdicts.get(id).v !== v) problems.push(`gives ${id} two verdicts`);
    verdicts.set(id, { v, why: m[3].trim() });
  }
  for (const id of ids) if (!verdicts.has(id)) problems.push(`no line for ${id}`);
  return { problems, verdicts };
}

function score() {
  const [secretDir, answersDir, outDir] = pos;
  if (!secretDir || !answersDir) throw new Error("usage: score <secret-dir> <answers-dir> [out-dir]");
  const mapping = JSON.parse(readFileSync(join(secretDir, "mapping.json"), "utf8"));
  const result = { label: mapping.label, seeds: {}, valid: true, flaggedReal: [] };
  let md = "";
  for (const [seed, sm] of Object.entries(mapping.seeds)) {
    const ids = new Set(sm.cards.map((c) => c.id));
    const dir = join(answersDir, seed);
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d\d-.+\.txt$/.test(f)).sort() : [];
    const judged = files.map((f) => ({ file: f, number: +f.slice(0, 2), model: f.slice(3, -4), ...parse(readFileSync(join(dir, f), "utf8"), ids) }));
    const valid = judged.filter((j) => j.number <= 5 && !j.problems.length);
    const usedSubs = [];
    for (const s of judged.filter((j) => j.number > 5)) {
      if (valid.length >= 5) break;
      usedSubs.push(s);
      if (!s.problems.length) valid.push(s);
    }
    const n = valid.length;
    const majority = Math.floor(n / 2) + 1;
    const rows = sm.cards.map((c) => {
      const per = valid.map((j) => ({ judge: j.number, model: j.model, ...j.verdicts.get(c.id) }));
      const fl = per.filter((p) => FLAG.has(p.v));
      return { id: c.id, kind: c.kind, plant: c.plant ?? null, what: c.what, i: c.i, flags: fl.length, flagged: n >= 3 && fl.length >= majority, per };
    });
    const plants = rows.filter((r) => r.kind === "plant");
    const caught = plants.filter((r) => r.flagged).length;
    const real = rows.filter((r) => r.kind !== "plant");
    const flaggedReal = real.filter((r) => r.flagged);
    // Valid when all but one of the seed's planted cards are caught (3 of 4, or 4 of 5).
    const need = plants.length - 1;
    if (!(n >= 3 && caught >= need)) result.valid = false;
    result.flaggedReal.push(...flaggedReal.map((r) => ({ seed, id: r.id, what: r.what, flags: r.flags, per: r.per })));
    const perJudge = valid.map((j) => ({ number: j.number, model: j.model, real: real.filter((r) => FLAG.has(r.per.find((p) => p.judge === j.number)?.v)).length, plants: plants.filter((r) => FLAG.has(r.per.find((p) => p.judge === j.number)?.v)).length }));
    const unscorable = judged.filter((j) => j.problems.length).map((j) => ({ number: j.number, model: j.model, problems: [...new Set(j.problems)].slice(0, 12) }));
    result.seeds[seed] = { validJudges: valid.map((j) => ({ number: j.number, model: j.model })), substitutesUsed: usedSubs.map((j) => ({ number: j.number, model: j.model, scorable: !j.problems.length })), unscorable, majority, enough: n >= 3, plantsCaught: caught, realCards: real.length, realFlaggedByMajority: flaggedReal.length, realFlaggedByAny: real.filter((r) => r.flags > 0).length, perJudge, rows };
    md += `## Seed ${seed}\n\nValid judges: ${n} (${valid.map((j) => `J${j.number} ${j.model}`).join(", ")}). Majority: ${majority}.`;
    if (usedSubs.length) md += ` Substitutes used: ${usedSubs.map((j) => `J${j.number} ${j.model}${j.problems.length ? " (unscorable)" : ""}`).join(", ")}.`;
    md += "\n\n";
    for (const u of unscorable) md += `- J${u.number} (${u.model}) can't be scored: ${u.problems.join("; ")}.\n`;
    if (unscorable.length) md += "\n";
    md += `**Planted cuts caught: ${caught} of ${plants.length}** (the seed is valid at ${need} or more).\n\n`;
    md += `| Planted cut | ID | ${valid.map((j) => `J${j.number}`).join(" | ")} | Flags | Caught |\n| --- | --- | ${valid.map(() => "---").join(" | ")} | --- | --- |\n`;
    for (const r of plants) md += `| ${r.plant} | ${r.id} | ${r.per.map((p) => p.v ?? "?").join(" | ")} | ${r.flags} | ${r.flagged ? "**yes**" : "no"} |\n`;
    md += `\n**Real cuts flagged by a majority: ${flaggedReal.length} of ${real.length}.** Flagged by at least one judge: ${result.seeds[seed].realFlaggedByAny}.\n\n`;
    md += `| Judge | Real cuts flagged | Planted cuts flagged |\n| --- | --- | --- |\n`;
    for (const p of perJudge) md += `| J${p.number} ${p.model} | ${p.real} | ${p.plants} |\n`;
    const any = real.filter((r) => r.flags > 0).sort((a, b) => b.flags - a.flags || a.i - b.i);
    if (any.length) {
      md += `\nEvery real cut any judge flagged, most flags first:\n\n| ID | Cut | Flags | Why (each flagging judge) |\n| --- | --- | --- | --- |\n`;
      for (const r of any) md += `| ${r.id} | ${r.what} | ${r.flags}${r.flagged ? " **majority**" : ""} | ${r.per.filter((p) => FLAG.has(p.v)).map((p) => `J${p.judge} ${p.v}: ${esc(p.why).replace(/\|/g, "/")}`).join("<br>")} |\n`;
    }
    md += "\n";
  }
  result.judgesPass = result.valid && result.flaggedReal.length === 0;
  const head = `Judges' result: **${!result.valid ? "INVALID" : result.judgesPass ? "no real cut flagged by a majority, and the planted cuts were caught" : `${result.flaggedReal.length} real cut(s) flagged by a majority`}**\n\n(The gate also needs every automated check to pass; see the sessions.)\n\n`;
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "score.json"), JSON.stringify(result, null, 1));
    writeFileSync(join(outDir, "score.md"), head + md);
  }
  console.log(head + md);
}

async function record() {
  const [secretDir, outDir] = pos;
  if (!secretDir || !outDir) throw new Error("usage: record <secret-dir> <out-dir>");
  const mapping = JSON.parse(readFileSync(join(secretDir, "mapping.json"), "utf8"));
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "mapping.json"), JSON.stringify(mapping, null, 1));
  for (const [seed, sm] of Object.entries(mapping.seeds)) {
    const dir = join(outDir, String(seed), "cards");
    mkdirSync(dir, { recursive: true });
    const ordered = [...sm.cards.filter((c) => c.kind === "cut").sort((a, b) => a.i - b.i), ...sm.cards.filter((c) => c.kind === "plant")];
    for (const c of ordered) {
      const name = c.kind === "plant" ? `plant-${c.plant}-${c.id}` : `cut-${String(c.i).padStart(2, "0")}-${c.id}`;
      const file = join(dir, `${name}.jpg`);
      await card(c, file, `${c.id}  ${c.what}`);
      writeFileSync(file, await sharp(file).resize(Math.round(CARD.w / 2)).jpeg({ quality: 80 }).toBuffer());
    }
    const answers = join(outDir, String(seed), "prompts");
    mkdirSync(answers, { recursive: true });
    for (const j of sm.judges) if (existsSync(j.prompt)) copyFileSync(j.prompt, join(answers, j.prompt.split("/").pop()));
    console.error(`seed ${seed}: ${ordered.length} cards in ${dir}`);
  }
}

if (cmd === "encode") await encode();
else if (cmd === "score") score();
else if (cmd === "record") await record();
else if (cmd === "card") {
  // A single card for a look: card <session-dir> <cut-number> <out.jpg>
  const [d, i, out] = pos;
  const c = JSON.parse(readFileSync(join(d, "cuts.json"), "utf8")).find((x) => x.i === Number(i));
  const t = String(c.i).padStart(2, "0");
  await card({ box: c.box, frames: STRIP_MS.map((ms) => resolve(d, "strips", `${t}-${ms}.jpg`)) }, out, `cut ${c.i} ${c.type}`);
} else {
  console.error("usage: node tools/gate2-judge.mjs encode|score|record|card …");
  process.exit(2);
}
