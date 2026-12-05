#!/usr/bin/env node
// Determinism check for the world generator.
//
//   node tools/world-hash.mjs [seed ...] [--jsc]
//
// Builds each seed twice in this Node process (V8) and checks the two layout hashes match,
// printing generation time per stage. With --jsc it also bundles the generator with Vite
// and runs the same seeds in JavaScriptCore (Safari's engine), and checks V8 and JSC agree
// to the byte. The browser check on both rendering backends reads window.__ws.world().hash.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir, loadavg } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const useJsc = args.includes("--jsc");
const seeds = args.filter((a) => /^\d+$/.test(a)).map(Number);
if (!seeds.length) seeds.push(1, 2, 3, 0x5eed, 4242424242);

const { generate } = await import(join(root, "src/world/generate.ts"));

const v8 = {};
let ok = true;
console.log(`load ${loadavg().map((l) => l.toFixed(2)).join(" ")}`);
for (const seed of seeds) {
  const a = generate(seed).world;
  const b = generate(seed).world;
  v8[seed] = a.hash;
  const same = a.hash === b.hash;
  ok &&= same;
  const stages = Object.entries(b.stageMs)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  console.log(
    `seed ${seed}: ${a.hash} ${same ? "==" : "!="} ${b.hash}  gen ${a.genMs} ms / ${b.genMs} ms  (${stages})  pois ${a.pois.map((p) => p.kind).join(",")}  rocks ${a.rocks.length}  seats ${a.seats.length}  walls ${a.walls.length}  path ${a.path.length / 3}  woods ${a.woods.length / 6}`,
  );
}

if (useJsc) {
  const jsc = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc";
  if (!existsSync(jsc)) throw new Error("no jsc at " + jsc);
  const dir = mkdtempSync(join(tmpdir(), "world-hash-"));
  try {
    const entry = join(dir, "entry.ts");
    writeFileSync(
      entry,
      `import { generate } from ${JSON.stringify(join(root, "src/world/generate.ts"))};
const out = typeof print === "function" ? print : console.log;
for (const seed of ${JSON.stringify(seeds)}) {
  const { world } = generate(seed);
  out(JSON.stringify({ seed, hash: world.hash, genMs: world.genMs }));
}
`,
    );
    const { build } = await import("vite");
    await build({
      configFile: false,
      root: dir,
      logLevel: "silent",
      build: { lib: { entry, formats: ["es"], fileName: () => "bundle.js" }, outDir: join(dir, "out"), minify: false, emptyOutDir: true },
    });
    const text = execFileSync(jsc, ["-m", join(dir, "out", "bundle.js")], { encoding: "utf8" });
    for (const line of text.trim().split("\n")) {
      const r = JSON.parse(line);
      const same = r.hash === v8[r.seed];
      ok &&= same;
      console.log(`jsc seed ${r.seed}: ${r.hash} ${same ? "== V8" : "!= V8 " + v8[r.seed]}  gen ${r.genMs} ms`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(ok ? "DETERMINISTIC" : "MISMATCH");
process.exit(ok ? 0 : 1);
