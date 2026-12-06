#!/usr/bin/env node
// Draws a gate's three seeds, as docs/gates/phase-1-preregistration.md fixes it (and the
// Phase 2 pre-registration reuses, with --prereg and --skip):
// drand's quicknet beacon, the first round whose time is at least 60 s after the commit
// that added the pre-registration (its committer time). seed_i is the first four bytes of
// SHA-256("<randomness hex>:<i>") as an unsigned big-endian integer, for i = 1, 2, 3, …,
// skipping 0, any seed used in development, and repeats, until there are three.
//
//   node tools/gate1-seeds.mjs [<commit>] [--prereg=docs/gates/phase-N-preregistration.md] [--skip=a,b,…]
//   (the commit defaults to the one that added the pre-registration; --skip adds seeds to
//   pass over, beyond 0 and the development seeds)
//
// Prints the round, its randomness and signature, and the seeds, as JSON.

import { execSync } from "node:child_process";
import { createHash } from "node:crypto";

const CHAIN = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971";
const API = `https://api.drand.sh/${CHAIN}`;
const DEV_SEEDS = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 20251204]);
const sh = (c) => execSync(c, { cwd: new URL("..", import.meta.url).pathname }).toString().trim();

const opt = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const prereg = opt("prereg") ?? "docs/gates/phase-1-preregistration.md";
for (const s of (opt("skip") ?? "").split(",").filter(Boolean)) DEV_SEEDS.add(Number(s));
const commit = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? sh(`git log --diff-filter=A --format=%H -- ${prereg}`).split("\n").pop();
if (!commit) throw new Error("the pre-registration isn't committed yet");
const committed = Number(sh(`git show -s --format=%ct ${commit}`));
const info = await (await fetch(`${API}/info`)).json();
if (info.hash !== CHAIN) throw new Error("wrong chain");
const round = Math.ceil((committed + 60 - info.genesis_time) / info.period) + 1;
const roundTime = info.genesis_time + (round - 1) * info.period;
while (Date.now() / 1000 < roundTime + 2) await new Promise((r) => setTimeout(r, 1000));
const beacon = await (await fetch(`${API}/public/${round}`)).json();
if (beacon.round !== round || !/^[0-9a-f]{64}$/.test(beacon.randomness)) throw new Error(`bad beacon ${JSON.stringify(beacon)}`);
// quicknet is unchained: randomness = SHA-256(signature).
if (createHash("sha256").update(Buffer.from(beacon.signature, "hex")).digest("hex") !== beacon.randomness) throw new Error("randomness isn't SHA-256 of the signature");

const seeds = [];
const skipped = [];
for (let i = 1; seeds.length < 3; i++) {
  const s = createHash("sha256").update(`${beacon.randomness}:${i}`).digest().readUInt32BE(0);
  if (s === 0 || DEV_SEEDS.has(s) || seeds.includes(s)) skipped.push({ i, s });
  else seeds.push(s);
}
console.log(
  JSON.stringify(
    {
      prereg,
      commit,
      committedAt: new Date(committed * 1000).toISOString(),
      chain: CHAIN,
      round,
      roundTime: new Date(roundTime * 1000).toISOString(),
      randomness: beacon.randomness,
      signature: beacon.signature,
      seeds,
      skipped,
      drawnAt: new Date().toISOString(),
    },
    null,
    1,
  ),
);
