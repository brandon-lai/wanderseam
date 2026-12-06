# Phase 2 gate: the knife

**PRD roadmap, Phase 2:** "The knife. Thread fabric, cut, tear, heal. Rift shows a flat
colour." **Gate:** "Cutting still feels good after 20 cuts in a row."
**Live:** https://wanderseam.vercel.app ([production check](#production-check)) ·
**Repo:** https://github.com/brandon-lai/wanderseam

## Verdict: PASS, at round 4

- **Round 1 failed.** 16 real cuts were flagged by a majority of judges (6, 6 and 4 on the
  three seeds). The round was valid, with all 12 planted cuts caught, and every automated
  check passed on all five 20-cut sessions. The flags came down to three causes in the game:
  the lattice reads as a big white grid, the old rift lingers for two seconds beside or over
  the new one, and a slash drawn over an open rift disappears into it.
  [round-1/RESULT.md](phase-2/round-1/RESULT.md)
- **Round 2 changes the game, not the test:** the lattice blooms and draws back to a
  fringe, a new cut seals the old rift in 0.35 s, the slash is drawn in front of an open
  rift's rim, the aim steps aside after a cut, and under reduced motion frames keep coming
  while the knife is drawn. [What changes for round 2](phase-2/round-1/RESULT.md#what-changes-for-round-2)
- **Round 2 failed on one cut.** 1 real cut was flagged by a majority, against 16 in round 1:
  0, 0 and 1 on the three seeds. The round was valid, with all 12 planted cuts caught by
  every judge, and every automated check passed. None of round 1's causes came back. The
  cut was a short window, cut across the figure's head and opened just behind it. It
  was only 0.32 m tall, and the figure covered half of it. The two cuts with 2 flags were
  the same kind. [round-2/RESULT.md](phase-2/round-2/RESULT.md)
- **Round 3 changes the game, not the test:** the aim's centre moves 1.2 m to the
  figure's right, over its shoulder, so the figure no longer stands in front of where you
  cut, and a window opens at least 0.44 m wide.
  [What changes for round 3](phase-2/round-2/RESULT.md#what-changes-for-round-3)
- **Round 3 failed twice over.** 1 real cut was flagged by a majority (0, 0 and 1 on the
  three seeds), and S2's session had one knife frame of 5.1 ms against a limit of 3.0. The
  round was valid, with all 12 planted cuts caught. Round 2's cause didn't come back. The
  flagged cut was a short window cut straight after a quick doorway, which opened inside
  the doorway while the old rift was still zipping shut, so for a quarter of a second it
  couldn't be told from it. The slow frame came in an idle stretch, while the whole
  simulation stalled for 9.5 ms. [round-3/RESULT.md](phase-2/round-3/RESULT.md)
- **Round 4 changes the game, not the test:** a new cut seals the old rift all at once in
  0.15 s instead of zipping it in 0.35 s, the knife's every-frame work allocates almost
  nothing, and its code is compiled in idle time before it's needed. Round 4 is the last
  round allowed. [What changes for round 4](phase-2/round-3/RESULT.md#what-changes-for-round-4)
- **Round 4 passed.** No real cut was flagged by a majority
  (0, 0 and 0 on the three seeds); only one had 2 flags, S3's cut 18, which failed rounds 2
  and 3. The round was valid, with all 12 planted cuts caught by every judge, and every
  automated check passed on all 17 sessions, with the knife's slowest frame at 1.9 ms in the five
  that count. Brandon then played at least twenty cuts in a row and said cutting feels good: "really
  cool, but im not sure i want to show the cut threads".
  [round-4/RESULT.md](phase-2/round-4/RESULT.md)
- **The design was fixed before any gate run:**
  [the pre-registration](phase-2-preregistration.md), commit a712c17 (02:59:32Z, 6 Dec 2026),
  unchanged since. The seeds were drawn after it from a public randomness beacon
  ([seeds.json](phase-2/seeds.json), commit d00aed0).

## Production check

Phase 2 was merged to `main` as 594a37a and deployed by Vercel. Every commit after the gate
SHA d6335bd changes only docs and the README, and production serves the gate build's own
bundle, `main-DfKCYDB5.js`. On 6 December 2026:

- `tools/smoke.sh` passed 49 of 49 against https://wanderseam.vercel.app, its 13 in-browser
  Phase 1 checks included;
- `tools/cuts.mjs` ran a 20-cut session against production on WebGPU (S1, 1364720543) and on
  WebGL2 (S2, 4261547945), and `tools/gate2-auto.mjs` passed every check on both: knife p99
  0.2 ms and max 1.5 and 1.4 ms, one dropped frame (33.3 ms) each, at most 956 threads, and
  nothing left drawn once the last rift healed.
