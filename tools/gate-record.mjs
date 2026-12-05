// Copies one finished round of the Phase 0 gate into the repository, as the
// pre-registration's "Records" section asks: the engine and control JPEGs exactly as
// judged, every judge's raw answer with its model, the prompts each judge was given, the
// filename-to-identity mapping with the references by name only, and the score table.
// Reference images and their source paths never leave the private folder.
//
//   node tools/gate-record.mjs <secret-dir> <out-dir>
//
// <secret-dir> holds mapping.json, prompts/, answers/ and score/ (gate-encode.mjs and
// gate-score.mjs write them). Run it only after every judge in the round has answered.

import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [secretDir, outDir] = process.argv.slice(2);
if (!secretDir || !outDir) {
  console.error("usage: node tools/gate-record.mjs <secret-dir> <out-dir>");
  process.exit(2);
}

const mapping = JSON.parse(readFileSync(join(secretDir, "mapping.json"), "utf8"));
const answers = readdirSync(join(secretDir, "answers")).filter((f) => f.endsWith(".txt")).sort();
const used = new Set(answers.map((f) => Number(f.slice(0, 2))));

mkdirSync(join(outDir, "answers"), { recursive: true });
mkdirSync(join(outDir, "prompts"), { recursive: true });

const files = [];
for (const f of mapping.files) {
  const entry = { file: f.file, identity: f.identity, kind: f.kind };
  if (f.kind !== "reference") {
    entry.recordedAs = `${f.identity.replace(":", "-")}-${f.file}`;
    copyFileSync(f.path, join(outDir, entry.recordedAs));
  }
  files.push(entry);
}
files.sort((a, b) => a.identity.localeCompare(b.identity));

writeFileSync(
  join(outDir, "mapping.json"),
  JSON.stringify(
    {
      created: mapping.created,
      sharp: mapping.sharp,
      encoding: "1170×658, lanczos3, JPEG quality 90, 4:2:0, no mozjpeg, metadata stripped",
      note: "Reference images and their source paths are not recorded; references appear by name only.",
      files,
      prompts: mapping.prompts.filter((p) => used.has(p.judge)).map((p) => ({ judge: p.judge, order: p.order })),
    },
    null,
    2,
  ) + "\n",
);

for (const a of answers) copyFileSync(join(secretDir, "answers", a), join(outDir, "answers", a));
for (const p of mapping.prompts.filter((p) => used.has(p.judge))) {
  const name = `judge-${String(p.judge).padStart(2, "0")}.txt`;
  copyFileSync(join(secretDir, "prompts", name), join(outDir, "prompts", name));
}
for (const s of ["score.md", "score.json"]) copyFileSync(join(secretDir, "score", s), join(outDir, s));

const leaked = [outDir, join(outDir, "answers"), join(outDir, "prompts")]
  .flatMap((d) => readdirSync(d, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(d, e.name)))
  .filter((p) => !p.endsWith(".jpg"))
  .filter((p) => /\/Users\/|local\/ref|ref-\d-/.test(readFileSync(p, "utf8")));
if (leaked.length) {
  console.error("private paths found in:", leaked);
  process.exit(1);
}
console.log(`recorded ${files.filter((f) => f.recordedAs).length} images, ${answers.length} answers in ${outDir}`);
