#!/usr/bin/env node
// The Phase 1 gate's judges, exactly as docs/gates/phase-1-preregistration.md fixes them.
//
//   node tools/gate1-judge.mjs encode <secret-dir> --label=r1 --run=<seed>:<dir> [--run=…] [--judges=9]
//   node tools/gate1-judge.mjs score <secret-dir> <answers-dir> [out-dir]
//   node tools/gate1-judge.mjs record <secret-dir> <out-dir>
//   node tools/gate1-judge.mjs collect <secret-dir> <answers-dir> <out-dir>   (after score)
//
// encode: a seed's frames are its walk's samples (<dir>/walk/samples.json), its sweep
// (<dir>/views/sweep.json) and its four planted frames (<dir>/views/plants.json). Each frame
// gets a random 6-hex ID, new every round. For each judge, the seed's frames go in a fresh
// random order, four to a 2×2 contact sheet: each frame 720×450 (lanczos3) with its ID in a
// strip beneath, the sheet JPEG q90, in a new /tmp folder holding only that judge's sheets.
// The prompt is the pre-registration's exact text with the sheet list filled in. The
// ID-to-frame mapping and the prompts go to <secret-dir>, outside the repository, until
// every judge has answered.
//
// score: <answers-dir>/<seed>/NN-<model>.txt, one raw answer per judge, where NN is the
// judge's prompt number: 01 to 05 are the five pre-registered judges, 06 onward the
// substitutes in their pre-registered order. A frame is flagged by a judge whose line for
// it says "ugly" or "empty". An answer can't be scored if a line is missing for any of its
// frames, if it names an ID that isn't on its sheets, gives one ID two different verdicts,
// or says (outside its verdict lines) it couldn't view the sheets; each such judge,
// substitutes included, is replaced by the next substitute.
// Majority is more than half of the valid judges (at least three).
//
// record: the committed record of what was judged: per seed, every frame in time order on
// 3×3 sheets at 480×300 with its ID and what it is.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes, randomInt } from "node:crypto";
import sharp from "sharp";

const [cmd, ...argv] = process.argv.slice(2);
const flags = Object.fromEntries(argv.filter((a) => a.startsWith("--") && !a.startsWith("--run=")).map((a) => [a.slice(2, a.includes("=") ? a.indexOf("=") : undefined), a.includes("=") ? a.slice(a.indexOf("=") + 1) : true]));
const pos = argv.filter((a) => !a.startsWith("--"));

const CELL = { w: 720, h: 450, strip: 40, gap: 6 };
const SHEET = { w: 2 * CELL.w + 3 * CELL.gap, h: 2 * (CELL.h + CELL.strip) + 3 * CELL.gap };
const GUTTER = { r: 128, g: 128, b: 128 };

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
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#1e1e1e"/><text x="14" y="${Math.round(h * 0.72)}" font-family="Menlo, Courier New, monospace" font-size="${size}" fill="#f2f2f2">${esc(text)}</text></svg>`);

/** A seed's frames: walk samples, sweep views, planted frames, each with its source file. */
function framesOf(seed, dir) {
  const frames = [];
  const walk = JSON.parse(readFileSync(join(dir, "walk", "samples.json"), "utf8"));
  for (const s of walk) frames.push({ kind: "walk", what: `walk t=${s.t.toFixed(1)} s`, t: s.t, i: s.i, source: resolve(dir, "walk", s.file) });
  const sweep = JSON.parse(readFileSync(join(dir, "views", "sweep.json"), "utf8"));
  for (const v of sweep) frames.push({ kind: "sweep", what: `sweep ${v.i} ${v.kind} at ${v.at.join(",")} facing ${v.facing}`, i: v.i, source: resolve(dir, "views", v.file) });
  const plants = JSON.parse(readFileSync(join(dir, "views", "plants.json"), "utf8"));
  if (plants.length !== 4 || plants.some((p) => !p.file)) throw new Error(`seed ${seed}: four planted frames needed, got ${plants.map((p) => p.kind + (p.file ? "" : " (missing)")).join(", ")}`);
  for (const p of plants) frames.push({ kind: "plant", plant: p.kind, what: `plant ${p.kind}`, source: resolve(dir, "views", p.file) });
  for (const f of frames) if (!existsSync(f.source)) throw new Error(`missing ${f.source}`);
  return frames;
}

/** The exact prompt from the pre-registration's "The prompt (exact)" block. */
function promptBlock() {
  const prereg = readFileSync(new URL("../docs/gates/phase-1-preregistration.md", import.meta.url), "utf8");
  const block = prereg.split("## The prompt (exact)")[1].split("```text\n")[1].split("\n```")[0];
  if (!block.includes(PLACEHOLDER)) throw new Error("prompt placeholder not found in the pre-registration");
  return block;
}
const PLACEHOLDER = "<one line per sheet: its path, then its frame IDs>";

async function sheet(cells, file) {
  const comp = [];
  for (let k = 0; k < 4; k++) {
    const x = CELL.gap + (k % 2) * (CELL.w + CELL.gap);
    const y = CELL.gap + Math.floor(k / 2) * (CELL.h + CELL.strip + CELL.gap);
    const c = cells[k];
    if (c) {
      comp.push({ input: await sharp(c.source).removeAlpha().resize(CELL.w, CELL.h, { kernel: "lanczos3", fit: "fill" }).toBuffer(), left: x, top: y });
      comp.push({ input: strip(CELL.w, CELL.strip, c.id, 26), left: x, top: y + CELL.h });
    } else comp.push({ input: strip(CELL.w, CELL.h + CELL.strip, "(no frame)", 26), left: x, top: y });
  }
  await sharp({ create: { width: SHEET.w, height: SHEET.h, channels: 3, background: GUTTER } })
    .composite(comp)
    .jpeg({ quality: 90, chromaSubsampling: "4:2:0", mozjpeg: false })
    .toFile(file);
}

async function encode() {
  const secretDir = pos[0];
  const runs = argv.filter((a) => a.startsWith("--run=")).map((a) => a.slice(6));
  if (!secretDir || !runs.length) throw new Error("usage: encode <secret-dir> --label=r1 --run=<seed>:<dir> …");
  const judges = Number(flags.judges ?? 9);
  const label = flags.label ?? "r";
  const block = promptBlock();
  const used = new Set();
  const mapping = { created: new Date().toISOString(), label, cell: CELL, sheet: SHEET, seeds: {} };
  mkdirSync(join(secretDir, "prompts"), { recursive: true });
  for (const run of runs) {
    const seed = run.slice(0, run.indexOf(":"));
    const dir = run.slice(run.indexOf(":") + 1);
    const frames = framesOf(seed, dir);
    for (const f of frames) {
      let id;
      do id = randomBytes(3).toString("hex");
      while (used.has(id));
      used.add(id);
      f.id = id;
    }
    const seedMap = { dir: resolve(dir), frames, judges: [] };
    for (let n = 1; n <= judges; n++) {
      const folder = mkdtempSync(`/tmp/ws-gate1-${label}-${seed}-j${String(n).padStart(2, "0")}-`);
      const order = shuffle(frames);
      const sheets = [];
      for (let s = 0; s * 4 < order.length; s++) {
        const cells = order.slice(s * 4, s * 4 + 4);
        let name;
        do name = `${randomBytes(4).toString("hex")}.jpg`;
        while (used.has(name));
        used.add(name);
        const file = join(folder, name);
        await sheet(cells, file);
        sheets.push({ file, ids: cells.map((c) => c.id) });
      }
      if (readdirSync(folder).length !== sheets.length) throw new Error(`${folder} must hold only its sheets`);
      const text = block.replace(PLACEHOLDER, sheets.map((s) => `${s.file}  ${s.ids.join(" ")}`).join("\n"));
      const prompt = join(secretDir, "prompts", `${seed}-judge-${String(n).padStart(2, "0")}.txt`);
      writeFileSync(prompt, text);
      seedMap.judges.push({ n, folder, prompt, sheets });
    }
    mapping.seeds[seed] = seedMap;
    console.error(`seed ${seed}: ${frames.length} frames (${frames.filter((f) => f.kind === "walk").length} walk, ${frames.filter((f) => f.kind === "sweep").length} sweep, 4 planted), ${judges} judges × ${seedMap.judges[0].sheets.length} sheets`);
  }
  mapping.sharp = sharp.versions?.sharp ?? null;
  writeFileSync(join(secretDir, "mapping.json"), JSON.stringify(mapping, null, 1));
  console.log(JSON.stringify({ secret: resolve(secretDir), seeds: Object.keys(mapping.seeds), prompts: join(resolve(secretDir), "prompts") }));
}

const CANT_VIEW = /\b(?:can(?:no|')t|unable to|could not|couldn't|was not able to|wasn't able to|did not|didn't)\s+(?:view|open|access|load|display|see)\s+(?:the\s+|any\s+|these\s+|this\s+)?(?:images?|files?|sheets?|frames?|them|it)\b/i;

function parse(raw, ids) {
  const text = raw.replace(/```[a-z]*\n?/gi, "").replace(/\*\*/g, "").replace(/`/g, "");
  const problems = [];
  const verdicts = new Map();
  for (const line of text.split("\n")) {
    const m = line.match(/\b([0-9a-f]{6})\b\s*[:\-–—]\s*(ok|ugly|empty)\b\s*(?:[-–—:]\s*)?(.*)$/i);
    if (!m) {
      // Only outside the verdict lines: a reason like "can't see it" is a judgement, not a
      // failure to open the sheets.
      if (CANT_VIEW.test(line)) problems.push("says it couldn't view the sheets");
      for (const x of line.matchAll(/\b([0-9a-f]{6})\b/gi)) if (!ids.has(x[1].toLowerCase()) && /[0-9]/.test(x[1]) && /[a-f]/i.test(x[1])) problems.push(`names ${x[1].toLowerCase()}, which isn't on its sheets`);
      continue;
    }
    const id = m[1].toLowerCase();
    const v = m[2].toLowerCase();
    if (!ids.has(id)) {
      problems.push(`names ${id}, which isn't on its sheets`);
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
    const ids = new Set(sm.frames.map((f) => f.id));
    const dir = join(answersDir, seed);
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d\d-.+\.txt$/.test(f)).sort() : [];
    const judged = files.map((f) => ({ file: f, number: +f.slice(0, 2), model: f.slice(3, -4), ...parse(readFileSync(join(dir, f), "utf8"), ids) }));
    const primaries = judged.filter((j) => j.number <= 5);
    const subs = judged.filter((j) => j.number > 5);
    // Each judge that can't be scored, substitutes included, is replaced by the next
    // substitute in order, until five are valid or the substitutes run out.
    const valid = primaries.filter((j) => !j.problems.length);
    const usedSubs = [];
    for (const s of subs) {
      if (valid.length >= 5) break;
      usedSubs.push(s);
      if (!s.problems.length) valid.push(s);
    }
    const n = valid.length;
    const majority = Math.floor(n / 2) + 1;
    const rows = sm.frames.map((f) => {
      const per = valid.map((j) => ({ judge: j.number, model: j.model, ...j.verdicts.get(f.id) }));
      const flags = per.filter((p) => p.v === "ugly" || p.v === "empty");
      return { id: f.id, kind: f.kind, plant: f.plant ?? null, what: f.what, source: f.source, flags: flags.length, flagged: n >= 3 && flags.length >= majority, per };
    });
    const plants = rows.filter((r) => r.kind === "plant");
    const caught = plants.filter((r) => r.flagged).length;
    const real = rows.filter((r) => r.kind !== "plant");
    const flaggedReal = real.filter((r) => r.flagged);
    const seedValid = n >= 3 && caught >= 3;
    if (!seedValid) result.valid = false;
    result.flaggedReal.push(...flaggedReal.map((r) => ({ seed, id: r.id, what: r.what, source: r.source, flags: r.flags, per: r.per })));
    result.seeds[seed] = {
      validJudges: valid.map((j) => ({ number: j.number, model: j.model })),
      substitutesUsed: usedSubs.map((j) => ({ number: j.number, model: j.model, scorable: !j.problems.length })),
      unscorable: judged.filter((j) => j.problems.length).map((j) => ({ number: j.number, model: j.model, problems: [...new Set(j.problems)].slice(0, 12), more: Math.max(0, new Set(j.problems).size - 12) })),
      majority,
      enough: n >= 3,
      plantsCaught: caught,
      plants: plants.map((r) => ({ plant: r.plant, id: r.id, flags: r.flags, flagged: r.flagged, per: r.per })),
      realFrames: real.length,
      realFlaggedByMajority: flaggedReal.length,
      realFlaggedByAny: real.filter((r) => r.flags > 0).length,
      perJudgeFlags: valid.map((j) => ({ number: j.number, model: j.model, real: real.filter((r) => r.per.find((p) => p.judge === j.number && (p.v === "ugly" || p.v === "empty"))).length, plants: plants.filter((r) => r.per.find((p) => p.judge === j.number && (p.v === "ugly" || p.v === "empty"))).length })),
      rows,
    };
    const S = result.seeds[seed];
    md += `## Seed ${seed}\n\n`;
    md += `Valid judges: ${n} (${S.validJudges.map((j) => `J${j.number} ${j.model}`).join(", ")}). Majority: ${majority}.`;
    if (S.substitutesUsed.length) md += ` Substitutes used: ${S.substitutesUsed.map((j) => `J${j.number} ${j.model}${j.scorable ? "" : " (unscorable)"}`).join(", ")}.`;
    md += "\n\n";
    for (const u of S.unscorable) md += `- J${u.number} (${u.model}) can't be scored: ${u.problems.join("; ")}${u.more ? `; and ${u.more} more` : ""}.\n`;
    if (S.unscorable.length) md += "\n";
    md += `**Planted frames caught: ${caught} of 4** (the seed is valid at 3 or more).\n\n`;
    md += `| Planted frame | ID | ${valid.map((j) => `J${j.number}`).join(" | ")} | Flags | Caught |\n| --- | --- | ${valid.map(() => "---").join(" | ")} | --- | --- |\n`;
    for (const r of plants) md += `| ${r.plant} | ${r.id} | ${r.per.map((p) => p.v ?? "?").join(" | ")} | ${r.flags} | ${r.flagged ? "**yes**" : "no"} |\n`;
    md += `\n**Real frames flagged by a majority: ${flaggedReal.length} of ${real.length}.** Flagged by at least one judge: ${S.realFlaggedByAny}.\n\n`;
    md += `| Judge | Real frames flagged | Planted frames flagged |\n| --- | --- | --- |\n`;
    for (const p of S.perJudgeFlags) md += `| J${p.number} ${p.model} | ${p.real} | ${p.plants} |\n`;
    const any = real.filter((r) => r.flags > 0).sort((a, b) => b.flags - a.flags);
    if (any.length) {
      md += `\nEvery real frame any judge flagged, most flags first:\n\n| ID | Frame | Flags | Why (each flagging judge) |\n| --- | --- | --- | --- |\n`;
      for (const r of any) md += `| ${r.id} | ${r.what} | ${r.flags}${r.flagged ? " **majority**" : ""} | ${r.per.filter((p) => p.v === "ugly" || p.v === "empty").map((p) => `J${p.judge} ${p.v}: ${esc(p.why).replace(/\|/g, "/")}`).join("<br>")} |\n`;
    }
    md += "\n";
  }
  result.judgesPass = result.valid && result.flaggedReal.length === 0;
  const head = `Judges' result: **${!result.valid ? "INVALID" : result.judgesPass ? "no real frame flagged by a majority, and the planted frames were caught" : `${result.flaggedReal.length} real frame(s) flagged by a majority`}**\n\n(The gate also needs zero automated-check failures; see the check results.)\n\n`;
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "score.json"), JSON.stringify(result, null, 1));
    writeFileSync(join(outDir, "score.md"), head + md);
  }
  console.log(head + md);
}

async function record() {
  const [secretDir, outDir] = pos;
  const mapping = JSON.parse(readFileSync(join(secretDir, "mapping.json"), "utf8"));
  const W = 480;
  const Hh = 300;
  const ST = 30;
  const G = 4;
  for (const [seed, sm] of Object.entries(mapping.seeds)) {
    const dir = join(outDir, String(seed));
    mkdirSync(dir, { recursive: true });
    const frames = sm.frames;
    let k = 0;
    for (let s = 0; s * 9 < frames.length; s++) {
      const comp = [];
      const cells = frames.slice(s * 9, s * 9 + 9);
      for (let c = 0; c < cells.length; c++) {
        const x = G + (c % 3) * (W + G);
        const y = G + Math.floor(c / 3) * (Hh + ST + G);
        comp.push({ input: await sharp(cells[c].source).resize(W, Hh, { kernel: "lanczos3", fit: "fill" }).toBuffer(), left: x, top: y });
        comp.push({ input: strip(W, ST, `${cells[c].id}  ${cells[c].what}`, 16), left: x, top: y + Hh });
      }
      const rowsN = Math.ceil(cells.length / 3);
      await sharp({ create: { width: 3 * W + 4 * G, height: rowsN * (Hh + ST + G) + G, channels: 3, background: GUTTER } })
        .composite(comp)
        .jpeg({ quality: 80 })
        .toFile(join(dir, `sheet-${String(s + 1).padStart(2, "0")}.jpg`));
      k++;
    }
    console.error(`seed ${seed}: ${k} record sheets in ${dir}`);
  }
}

/** The rest of the committed record, once every judge has answered: the raw answers and
 *  prompts, the ID-to-frame mapping, every real frame any judge flagged and the planted
 *  frames at full size, each run's check results and automated-failure frames, and the
 *  path maps (tools/world-map.mjs: the walk's path and where the sweep stood). */
async function collect() {
  const [secretDir, answersDir, outDir] = pos;
  if (!secretDir || !answersDir || !outDir) throw new Error("usage: collect <secret-dir> <answers-dir> <out-dir>");
  const mapping = JSON.parse(readFileSync(join(secretDir, "mapping.json"), "utf8"));
  const score = JSON.parse(readFileSync(join(outDir, "score.json"), "utf8"));
  const { copyFileSync } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  // A minus sign on a number becomes "m" (sweep 19 at -200,-200 is "at-m200,m200"): the
  // separator rule below would otherwise swallow it and name the wrong spot.
  const slug = (s) => s.replace(/(^|[^0-9.])-(?=\d)/g, "$1m").replace(/[^a-z0-9.,-]+/gi, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  writeFileSync(join(outDir, "mapping.json"), JSON.stringify(mapping, null, 1));
  for (const [seed, sm] of Object.entries(mapping.seeds)) {
    const out = join(outDir, String(seed));
    for (const sub of ["answers", "prompts", "frames", "walk", "views"]) mkdirSync(join(out, sub), { recursive: true });
    for (const f of readdirSync(join(answersDir, seed)).filter((f) => f.endsWith(".txt"))) copyFileSync(join(answersDir, seed, f), join(out, "answers", f));
    const answered = new Set(readdirSync(join(out, "answers")).map((f) => Number(f.slice(0, 2))));
    for (const j of sm.judges) if (answered.has(j.n)) copyFileSync(j.prompt, join(out, "prompts", j.prompt.split("/").pop()));
    const rows = score.seeds[seed].rows.filter((r) => r.plant || r.flags > 0);
    for (const r of rows) copyFileSync(r.source, join(out, "frames", `${r.id}-${slug(r.plant ? `plant-${r.plant}` : r.what)}.jpg`));
    for (const f of ["summary.json", "checks.json", "images.json", "actions.json"]) copyFileSync(join(sm.dir, "walk", f), join(out, "walk", f));
    if (existsSync(join(sm.dir, "walk", "fails"))) {
      mkdirSync(join(out, "walk", "fails"), { recursive: true });
      for (const f of readdirSync(join(sm.dir, "walk", "fails"))) copyFileSync(join(sm.dir, "walk", "fails", f), join(out, "walk", "fails", f));
    }
    for (const f of ["sweep-checks.json", "views-summary.json"]) copyFileSync(join(sm.dir, "views", f), join(out, "views", f));
    const path = JSON.parse(readFileSync(join(sm.dir, "walk", "path.json"), "utf8"));
    const paths = join(out, "walk", "path-map.json");
    writeFileSync(paths, JSON.stringify([{ name: `walk ${seed}`, points: path, color: [200, 40, 40] }]));
    const spacing = JSON.parse(readFileSync(join(sm.dir, "views", "views-summary.json"), "utf8")).spacing;
    execFileSync("node", [new URL("./world-map.mjs", import.meta.url).pathname, seed, join(out, "path-map.png"), paths, `--sweep=${spacing}`, `--views=${join(sm.dir, "views", "sweep.json")}`], { stdio: ["ignore", "ignore", "inherit"] });
    console.error(`seed ${seed}: ${rows.length} frames (${rows.filter((r) => r.plant).length} planted), checks, path map in ${out}`);
  }
}

if (cmd === "encode") await encode();
else if (cmd === "score") score();
else if (cmd === "record") await record();
else if (cmd === "collect") await collect();
else {
  console.error("usage: node tools/gate1-judge.mjs encode|score|record|collect …");
  process.exit(2);
}
