// Scores one round of the Phase 0 gate under docs/gates/phase-0-preregistration.md.
//
//   node tools/gate-score.mjs <mapping.json> <answers-dir> [out-dir]
//
// <answers-dir> holds one raw answer per judge, named NN-<model>.txt, where NN is the
// judge's prompt number: 01 to 05 are the five pre-registered judges, 06 onward the
// substitutes in their pre-registered order. A judge is singled-out-ing an image if it
// names it in Q1 or answers "no" for it in Q2. An answer can't be scored if a Q2 line is
// missing for any image, if it names a file that isn't in the set, or if it says it
// couldn't view the images; each such judge is replaced by the next substitute. Majority
// is more than half of the valid judges (at least three). The round is valid only if every
// control is singled out by a majority, and passes only if it is valid and no engine
// capture is.

import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const [mappingPath, answersDir, outDir] = process.argv.slice(2);
if (!mappingPath || !answersDir) {
  console.error("usage: node tools/gate-score.mjs <mapping.json> <answers-dir> [out-dir]");
  process.exit(2);
}
const mapping = JSON.parse(readFileSync(mappingPath, "utf8"));
const ids = new Map(mapping.files.map((f) => [f.file.replace(/\.jpg$/, ""), f]));

const HEX = /\b([0-9a-f]{8})(?:\.jpe?g)?\b/gi;

function parse(raw) {
  const text = raw.replace(/```[a-z]*\n?/gi, "").replace(/\*\*/g, "").replace(/`/g, "");
  const problems = [];
  if (/\b(?:can(?:no|')t|unable to|could not|couldn't|was not able to|wasn't able to|did not|didn't)\s+(?:view|open|access|load|display|see)\s+(?:the\s+|any\s+|these\s+|this\s+)?(?:images?|files?|them|it)\b/i.test(text))
    problems.push("says it couldn't view the images");
  const q1i = text.search(/^\s*Q1\s*[:.]/im);
  const q2i = text.search(/^\s*Q2\s*[:.]/im);
  if (q1i < 0 || q2i < 0 || q2i < q1i) return { problems: [...problems, "no Q1/Q2 sections"], q1: new Set(), q2: new Map() };
  const q1Text = text.slice(q1i, q2i).split("\n").slice(1);
  const q2Text = text.slice(q2i).split("\n").slice(1);

  const q1 = new Set();
  for (const line of q1Text) {
    const l = line.trim();
    if (!/^[-*•]/.test(l)) continue;
    const body = l.replace(/^[-*•]\s*/, "");
    if (/^none\b/i.test(body)) continue;
    // "<filename>: <why>": the name is what comes before the first colon after it.
    const head = body.split(/:\s/)[0];
    const names = [...head.matchAll(HEX)].map((m) => m[1].toLowerCase());
    const use = names.length ? names : [...body.matchAll(HEX)].slice(0, 1).map((m) => m[1].toLowerCase());
    for (const n of use) {
      if (!ids.has(n)) problems.push(`Q1 names ${n}, which isn't in the set`);
      else q1.add(n);
    }
  }

  const q2 = new Map();
  for (const line of q2Text) {
    const m = line.match(/\b([0-9a-f]{8})(?:\.jpe?g)?\b\s*[:\-–—]?\s*(yes|no)\b/i);
    if (!m) {
      const stray = [...line.matchAll(HEX)].map((x) => x[1].toLowerCase()).filter((x) => !ids.has(x));
      for (const s of stray) problems.push(`Q2 names ${s}, which isn't in the set`);
      continue;
    }
    const n = m[1].toLowerCase();
    const v = m[2].toLowerCase();
    if (!ids.has(n)) {
      problems.push(`Q2 names ${n}, which isn't in the set`);
      continue;
    }
    if (q2.has(n) && q2.get(n) !== v) problems.push(`Q2 answers ${n} both ways`);
    q2.set(n, q2.has(n) && q2.get(n) === "no" ? "no" : v);
  }
  for (const n of ids.keys()) if (!q2.has(n)) problems.push(`Q2 line missing for ${n}`);
  return { problems, q1, q2 };
}

const answerFiles = readdirSync(answersDir)
  .filter((f) => /^\d\d-.+\.txt$/.test(f))
  .sort();
const judged = answerFiles.map((f) => {
  const raw = readFileSync(join(answersDir, f), "utf8");
  const number = +f.slice(0, 2);
  const model = f.slice(3, -4);
  return { file: f, number, model, ...parse(raw) };
});

// Primaries 1–5; each unscorable primary is replaced by the next scorable substitute.
const primaries = judged.filter((j) => j.number <= 5);
const subs = judged.filter((j) => j.number > 5);
const valid = primaries.filter((j) => j.problems.length === 0);
const replaced = primaries.filter((j) => j.problems.length > 0);
const usedSubs = [];
for (const s of subs) {
  if (valid.length >= 5 || usedSubs.length >= replaced.length) break;
  usedSubs.push(s);
  if (s.problems.length === 0) valid.push(s);
}
const n = valid.length;
const majority = Math.floor(n / 2) + 1;

const rows = mapping.files.map((f) => {
  const id = f.file.replace(/\.jpg$/, "");
  const per = valid.map((j) => ({ judge: j.number, model: j.model, q1: j.q1.has(id), q2: j.q2.get(id) ?? "?" }));
  const count = per.filter((p) => p.q1 || p.q2 === "no").length;
  return { file: f.file, identity: f.identity, kind: f.kind, per, count, majority: n >= 3 && count >= majority };
});
const controls = rows.filter((r) => r.kind === "control");
const engines = rows.filter((r) => r.kind === "engine");
const enough = n >= 3;
const validRound = enough && controls.every((r) => r.majority);
const pass = validRound && engines.every((r) => !r.majority);
const result = !enough ? "REPEAT (fewer than three valid judges)" : !validRound ? "INVALID" : pass ? "PASS" : "FAIL";

const order = { engine: 0, control: 1, reference: 2 };
rows.sort((a, b) => order[a.kind] - order[b.kind] || a.identity.localeCompare(b.identity));
const cell = (p) => (p.q1 && p.q2 === "no" ? "Q1+no" : p.q1 ? "Q1" : p.q2 === "no" ? "no" : "–");
let md = `| Image | File | ${valid.map((j) => `J${j.number} ${j.model}`).join(" | ")} | Singled out | Majority (≥${majority} of ${n}) |\n`;
md += `| --- | --- | ${valid.map(() => "---").join(" | ")} | --- | --- |\n`;
for (const r of rows) md += `| ${r.identity} | ${r.file} | ${r.per.map(cell).join(" | ")} | ${r.count} | ${r.majority ? "**yes**" : "no"} |\n`;
const notes = judged
  .filter((j) => j.problems.length)
  .map((j) => `- Judge ${j.number} (${j.model}) can't be scored: ${[...new Set(j.problems)].join("; ")}.`);
const summary = {
  result,
  validJudges: valid.map((j) => ({ number: j.number, model: j.model })),
  substitutesUsed: usedSubs.map((j) => ({ number: j.number, model: j.model, scorable: j.problems.length === 0 })),
  unscorable: judged.filter((j) => j.problems.length).map((j) => ({ number: j.number, model: j.model, problems: [...new Set(j.problems)] })),
  majority,
  controlsSingledOut: controls.filter((r) => r.majority).length,
  enginesSingledOut: engines.filter((r) => r.majority).map((r) => r.identity),
  referencesSingledOut: rows.filter((r) => r.kind === "reference" && r.majority).map((r) => r.identity),
  rows,
};
const text = `Result: **${result}**\n\nValid judges: ${n}. Majority: ${majority}.\n\n${md}\n${notes.length ? notes.join("\n") + "\n" : ""}\nCells: "Q1" = named in Q1, "no" = answered no in Q2, "–" = neither.\n`;
if (outDir) {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "score.json"), JSON.stringify(summary, null, 2));
  writeFileSync(join(outDir, "score.md"), text);
}
console.log(text);
