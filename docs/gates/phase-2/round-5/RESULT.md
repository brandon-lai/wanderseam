# Phase 2 gate, round 5: PASS

Round 5 judges the cut with no visible threads, the look Brandon chose after round 4 (see
the [pre-registration](../../phase-2-round-5-preregistration.md), commit cd6f3f5).

**Setup**
- **Build:** gate SHA 07a904e (bundle `main-t-nRBkVk.js`), the production build served by
  `vite preview` on port 5392, in headless Chrome at 1440×900, DPR 1.
- **Seeds:** three new seeds drawn from drand quicknet round 34594760: T1 3485328995,
  T2 2432997042 and T3 1978550516 ([seeds.json](seeds.json)).
- **Sessions:** 20 in all, run one at a time from 15:07 to 15:25 EST on 6 December 2026
  (`run.txt`): a 20-cut session and five planted sessions per seed, then WebGL2 on T1 and
  reduced motion on T2.
- **Conditions:** the Mac was on a 20 W adapter, the battery went from 17% to 15% (reading
  "charging"), and no leftover ws-cdp Chrome was running.
- **Judges:** 15 new agents on the same five models, none of which had seen an earlier
  round.

Round 5 passes: it is valid, no real cut was flagged by a majority of judges, and every
automated check passed. Then, as the pre-registration says, came the speed walks (below),
and Brandon played the gate build, at least twenty cuts in a row, and said cutting feels
good (below).

## Validity

The round is valid: the judges caught all 15 planted cuts, 5 per seed against the needed 4.
Fourteen were flagged by all five judges. T3's `edge` was flagged by four: J5 called it ok,
and J1 called it ugly because "the pale torn lip can't be seen".

**One substitute.** On T2, J4 (gemini-4-carbon) stopped after 10 of its 22 cards because it
hit a limit of 10 images per session. Its answer can't be scored (12 lines missing), so the
first substitute, J6 gpt-6.1-sol, took its place, as the pre-registration says. J4's
partial answer is kept in `answers/2432997042/`. Of its 10 lines, it flagged one real cut,
29dae6. Even had that counted, the cut would have had 1 flag.

## Judges

**No real cut was flagged by a majority:** 0 of 15 on T1, 0 of 17 on T2 and 0 of 19 on T3.
No real cut had more than 1 flag. Every answer is in `answers/<seed>/`, and `score.md`
lists every flag with its reason.

Real cuts flagged by each judge (T1, T2, T3):

| Judge | Real | Planted |
| --- | --- | --- |
| J1 claude-opus-5.5 | 0, 0, 2 | 15 |
| J2 claude-sonnet-5.5 | 0, 0, 0 | 15 |
| J3 gpt-6.2-sol | 0, 0, 0 | 15 |
| J4 gemini-4-carbon (T2: J6 gpt-6.1-sol) | 0, 0, 0 | 15 |
| J5 grok-4.7 | 6, 2, 3 | 14 |

**grok-4.7** flagged 11 real cuts, against 14 in round 4. No other judge agreed with any of
them.

**J1** made the only other flags, both "ugly" and both on T3:
- cut 13: "the window opens right over the figure's head and hat";
- cut 15: "a stiff, flat-sided diamond … more like a pasted patch than torn cloth".

**No judge mentioned threads, or anything missing where threads used to be.**

## Automated checks

Every check passed on the five sessions the gate checks (`automated.txt`, from
`tools/gate2-auto.mjs`). Each one's `summary.json` and `cuts.json` is in `sessions/`.

| Session | Backend | Frames | Worst frame | Knife p99 / max | Most marks | Load avg (1 min) start, end |
| --- | --- | --- | --- | --- | --- | --- |
| T1 3485328995 | WebGPU | 6,845 | 16.8 ms | 0.2 / 1.5 ms | 180 | 2.06, 4.40 |
| T2 2432997042 | WebGPU | 7,336 | 16.8 ms | 0.2 / 1.5 ms | 209 | 6.22, 4.70 |
| T3 1978550516 | WebGPU | 6,585 | 16.8 ms | 0.2 / 1.4 ms | 193 | 4.15, 4.62 |
| WebGL2, T1 | WebGL2 | 6,845 | 16.8 ms | 0.2 / 1.5 ms | 180 | 5.77, 5.24 |
| Reduced motion, T2 | WebGPU | 6,357 | 16.8 ms | 0.2 / 2.8 ms | 209 | 5.24, 4.77 |

- **Frames and failures:** no session dropped a frame. None had a cut failure, a hook-check
  failure, a page error, a long task, any drift or a non-finite value.
- **End state:** each ended with no rift and no mark.
- **Marks:** the most in any frame was 209, against the 2,048 limit.
- **Knife cost:** the 2.8 ms knife frame under reduced motion is within the 3 ms limit.

**Planted sessions.** The checks also ran on the 15 planted sessions, which the gate
doesn't check:
- 12 pass;
- the three `residue` sessions fail "the end" (342, 185 and 272 marks left), because that
  plant never clears what the knife draws. The check catches the planted fault, as it
  should.

## Real input and seats

Both ran on the gate build, from 15:27 EST (`input/`, `seats.json`).

- **Real-input cuts** (`tools/knife-input.mjs`):
  - 80 of 80 cuts landed as drawn on WebGPU, and 80 of 80 on WebGL2: 20 each with the
    mouse, with F and a trackpad drag, with a Ctrl-press drag, and with a pad's left
    trigger and right-stick flick;
  - in every mode, a plain drag still turned the camera, from 102.45° to 30.25°, with
    0 page errors.
- **Seats** (`tools/seats.mjs`):
  - five seeds, every seat from three sides, each with a real E: 1,134 tries and
    **0 mismatches**;
  - 2 tries didn't reach their seat. Both were seed 1364720543's seat 31 from two sides,
    blocked by a neighbouring rock, the same as before. Its third side reached it.

## Tools

No tool changed after the pre-registration.

## Speed walks

Phase 1's speed walks then ran on this build, on 6 Dec 2026 from 16:30 to 17:31 EST: three
seeds for 10 minutes each at DPR 1, on WebGPU and then WebGL2. The Mac was on a 20 W
adapter, the battery read 22% to 25% and charging, the load was 2.8 to 5.8, and no stray
Chrome was running. Each walk's summary and the power log are in `speed/`.

| Line | WebGPU | WebGL2 |
| --- | --- | --- |
| Simulation median / p95, this Mac → scaled ×1.30 | 0.5 / 0.7 → 0.65 / **0.91** | 0.4 / 0.7 → 0.52 / **0.91** |
| Frames: median / max, dropped | 16.7 / 16.8, 0 in 108,275 | 16.7 / 50, 2 in 108,272 |

**The known risk Phase 3 starts on.** The simulation's p95 scales to 0.91 ms against its
1 ms line, about 9% headroom. That meets the pre-registered budget (the fabric inside the
1 ms line once scaled), but it isn't well under it. Phase 1 was at 1.04. The knife adds
0.2 ms at p99 while cutting. Changing the build now would mean judging a build that
doesn't ship, so Phase 3 begins by making room in the simulation before the portals add
to it.

## Brandon's play

Brandon played the gate build, at least twenty cuts in a row, and answered at 8:40 pm EST
on 6 Dec 2026. He played a byte-for-byte copy of this round's `dist` (bundle
`main-t-nRBkVk.js`, same hash) that Boss served on port 5392 from outside the repo, because
the session's own preview had stopped. Asked whether cutting still feels good after twenty
cuts, he said, in his words:

> Yes, it feels good

That is a pass.
