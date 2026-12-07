# Phase 2 gate: the knife

**PRD roadmap, Phase 2:** "The knife. Thread fabric, cut, tear, heal. Rift shows a flat
colour." **Gate:** "Cutting still feels good after 20 cuts in a row."
**Live:** https://wanderseam.vercel.app ([production check](#production-check)) ·
**Repo:** https://github.com/brandon-lai/wanderseam

## Verdict: PASS at round 4, and with the threads hidden, PASS at round 5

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
- **Then the threads were hidden, a change from PRD p.13.** The PRD shows the tear as a
  lattice of threads. After playing round 4's build on 6 Dec 2026 Brandon wrote "really
  cool, but im not sure i want to show the cut threads", and asked to choose, answered
  "Hide them now". Nothing in the knife is drawn as a thread now: the aim is a soft dab of
  light, the stroke a brushstroke, the tear a ragged pale lip round the opening that
  follows the blade and curls open in about 0.8 s, and the heal closes it from both ends in
  about 1.5 s, leaving nothing. The fabric still runs unseen and shapes the opening.
  Round 4 judged the look that's gone, so the gate runs again:
  [round 5's pre-registration](phase-2-round-5-preregistration.md), with three new seeds,
  fresh judges and two planted faults recast for the new look (`edge`, a hard square patch,
  and `residue`, marks left behind, in place of `slab`).
- **Round 5 passed**, on the cut with no visible threads (pre-registration cd6f3f5, seeds
  07a904e from drand round 34594760, gate SHA 07a904e). No real cut was flagged by a
  majority (0, 0 and 0 on the three seeds), and none had more than 1 flag. The round was
  valid, with all 15 planted cuts caught, 14 by all five judges. One judge stopped at an
  image limit, so the first substitute took its place. Every automated check passed on
  the five 20-cut sessions, with the knife's slowest frame at 2.8 ms (reduced motion).
  The real-input cuts landed 80 of 80 on both WebGPU and WebGL2, and seats had 0
  mismatches in 1,134 tries. Brandon then played at least twenty cuts in a row and said
  "Yes, it feels good".
  [round-5/RESULT.md](phase-2/round-5/RESULT.md)
- **The design was fixed before any gate run:**
  [the pre-registration](phase-2-preregistration.md), commit a712c17 (02:59:32Z, 6 Dec 2026),
  unchanged since. The seeds were drawn after it from a public randomness beacon
  ([seeds.json](phase-2/seeds.json), commit d00aed0).

## Production check

Phase 2 shipped with round 5: `phase-2-fixes` was merged to `main` as 25e0245 and deployed
by Vercel (deployment `dpl_6zNfytsxQ47sPdCJkZt6vwhNNado`, READY, from `main` at
25e0245b8352345ebf8115b176b2224dc3b1a287; GitHub's commit status "Vercel: success").
Every commit after the gate SHA 07a904e changes only docs and the README, so production
serves the gate build's own bundle, `main-t-nRBkVk.js`, the one Brandon played.

- On 6 December 2026 at 21:27 EST, `tools/smoke.sh` passed 49 of 49 against
  https://wanderseam.vercel.app, its 13 in-browser Phase 1 checks included.
- After the merge, `tools/cuts.mjs` made 6 cuts on WebGPU (T1, 3485328995) and 6 on WebGL2
  (T2, 2432997042) on production. All 12 opened and healed, and `tools/gate2-auto.mjs`
  passed every check on both.
- Boss's own checks on production, the same evening:
  - all 16 files served are byte-identical to the gate build Brandon played; `/` answers
    200 and a missing page 404;
  - round 5's pre-registration, cd6f3f5, was pushed at 20:06:24Z, and drand round 34594760
    came at 20:07:24Z, the first round 60 s after it; he re-derived the three seeds;
  - no thread is drawn: he cut on both backends (seed 3557318853) and looked at the aim, the
    stroke, the tear and the heal;
  - real input: 40 of 40 cuts landed on the first try with 0 page errors (WebGPU, seed
    1356283952: 10 with the mouse, 10 with a Ctrl-press; WebGL2, seed 1834041329: 10 with
    the mouse, 10 with F and a drag);
  - seats, on the same two seeds: 7 foot seats, 1 bench and 142 of 145 rocks sat on the
    first press of E. The other 3 were his placement, 5 to 13 cm past the rock's reach;
    from inside the reach, all 39 presses sat on the rock.

Round 4's production check (594a37a, serving `main-DfKCYDB5.js`; smoke 49 of 49, a 20-cut
session on each backend) is superseded by this one.

## After the gate: real input, seats and the simulation

Boss's review of the passed gate asked for four more things before Phase 2 counts as done
(branch `phase-2-fixes`).

**How the gate's cuts were input.** `tools/cuts.mjs` drives the knife through the test hook,
which dispatches DOM `PointerEvent`s and `KeyboardEvent`s on the canvas and window (the
right button held, a chorded left drag). They reach the game's own handlers in
`src/play/input.ts`, but not through the browser's input pipeline, so they say nothing
about how a real mouse, trackpad or pad arrives. That is said here plainly; the judged
strips were all made that way.

**Real input.** `tools/knife-input.mjs` makes 20 cuts in a row, alternating doorways and
windows, with Chrome DevTools Protocol mouse and key events (the path a real mouse, trackpad
and keyboard take), and with a pad read through `navigator.getGamepads` (a stand-in pad
connected with `gamepadconnected`). The hook is only read, for where the plane is on
screen. Before and after each mode a plain drag must still turn the camera.

| Way of cutting | WebGPU, S1 1364720543 | WebGL2, S2 4261547945 |
| --- | --- | --- |
| Mouse: right button held, left drag | 20 of 20 | 20 of 20 |
| Trackpad: F held, one-finger drag | 20 of 20 | 20 of 20 |
| Trackpad: Ctrl-press drag | 20 of 20 | 20 of 20 |
| Gamepad: LT held, right-stick flick | 20 of 20 | 20 of 20 |

Every cut landed as what was drawn, no cut was refused, mouse look turned the camera before
and after each mode, and no page logged an error. The first run caught a real bug: a
Ctrl-press lets go of both buttons in one event, so the knife was put away in the frame
the cut was let go and the stroke was dropped (0 of 6). A mouse whose two buttons are
released together lost the cut the same way. The knife now stays drawn for the frame a
stroke ends in.

**Seats.** Boss found 8 of 144 rocks in reach on two seeds that sat you on the grass or did
nothing. The world worker now checks each rock with the sit's own steps from 16 sides
before listing it (README, "A rock is listed as a seat only once the world worker has sat on
it"). `tools/seats.mjs` walks at every listed seat with a held W from three sides and
presses a real E, on 3059416663, 648952733 and the gate's three seeds: 1,134 tries, **no
mismatch**, every seat taken from at least one side. Two tries at one rock on 1364720543
couldn't come within its reach, because a neighbouring rock is in the way, and E there sits
on the grass as it should. Boss's own replay (`ws-replay.mjs`, E from where the route
planner stands you in front of each seat) at first still found 5 rocks giving grass, each
pressed 3 to 10 cm past the new reach; the reach was widened (1.2 m past a rock's widest
point, at least 1.8 m), and it then sat correctly at all 155 seats on its two seeds.

**The simulation.** Phase 1 left the simulation's p95 on its 1 ms line (0.8 ms on this Mac,
1.04 scaled to an M1 Air). Since then:
- a pad is polled only once one has been seen;
- the camera rig's sweep start is cached per update;
- poses with zero weight are skipped.

Phase 1's speed walks were rerun on round 5's gate build, on 6 Dec 2026 from 16:30 to
17:31 EST. The Mac was on its 20 W adapter, the battery read 22% to 25%, the load was 2.8
to 5.8, and no stray Chrome was running.

Simulation p95 (median of three seeds):

| Backend | On this Mac | Scaled ×1.30 |
| --- | --- | --- |
| WebGPU | 0.7 ms | 0.91 |
| WebGL2 | 0.7 ms | 0.91 |

The p95 is under the line, with about 9% to spare, but not well under it: the known risk
Phase 3 starts on, by making room in the simulation first. The knife adds
0.2 ms at p99 while cutting. Details are in
[README, Phase 2's walks](../../README.md#performance-budget) and
[round-5/speed/](phase-2/round-5/speed/).
