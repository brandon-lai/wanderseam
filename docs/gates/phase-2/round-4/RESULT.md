# Phase 2 gate, round 4: PASS

Run on the gate build d6335bd (bundle `main-DfKCYDB5.js`), production build served by
`vite preview` on port 5392, headless Chrome at 1440×900, DPR 1, against the
pre-registration at a712c17. The seeds were the same as rounds 1 to 3: S1 1364720543,
S2 4261547945, S3 2877542305 ([seeds.json](../seeds.json)). The sessions ran one at a time
from 07:31 to 07:47 UTC on 6 December 2026 (`run.txt`). The judges were 15 new agents, and
none had seen an earlier round.

Round 4 passes. It is valid, no real cut was flagged by a majority of judges, and every
automated check passed on all five 20-cut sessions. Then, as the pre-registration says
("After a passing round"), Brandon played the gate SHA's production build, at least twenty
cuts in a row, and said cutting feels good (below).

## Validity

Valid. Every judge flagged all 4 planted cuts on its seed, so all 12 plants were caught
5 of 5 times. All 15 answers could be scored, so no substitutes were used.

## Judges

**No real cut was flagged by a majority**: 0 of 20 on S1, 0 of 18 on S2 and 0 of 17 on S3.
No real cut had more than 2 flags, and only one had 2: S3's cut 18 (0c7363, a window).
Every answer is in `answers/<seed>/`, and `score.md` lists every flag with its reason.

Real cuts flagged by each judge (S1, S2, S3):

| Judge | Real | Planted |
| --- | --- | --- |
| J1 claude-opus-5.5 | 0, 0, 0 | 12 |
| J2 claude-sonnet-5.5 | 0, 0, 0 | 12 |
| J3 gpt-6.2-sol | 0, 0, 1 | 12 |
| J4 gemini-4-carbon | 0, 0, 0 | 12 |
| J5 grok-4.7 | 2, 6, 6 | 12 |

The other four judges flagged one real cut between them, against 12 in round 3. grok-4.7
flagged 14 (28, 21 and 9 in rounds 1 to 3), and no other judge agreed with any of them but
S3's cut 18. Its reasons don't share a cause: a doorway "shreds into a ragged, uneven
tear", "the slash stays detached", "lumpy and asymmetric", "a soft blue puddle".

## What the judges saw

S3's cut 18 is the cut that failed rounds 2 and 3: a short upright stroke cut straight
after cut 17, a quick doorway, so the new window opens where the doorway still stands. In
round 3 the doorway was still full size at +200 ms and four judges flagged it. On this
round's [card](2877542305/cards/cut-18-0c7363.jpg) the doorway is full size at release and
+60 ms (the hit-stop holds the world still), sealed to a seam by +200 ms with the new
window opening above it, and gone by +500 ms. Two judges still flagged it:

- J3 ugly: "The old doorway hides most of the new slash, making the little window hard to read."
- J5 broken: "the thread grid detaches while the opening collapses to a speck."

J1, J2 and J4 called it ok. The two cuts that had 2 flags in round 3 (S2's cuts 16 and 18)
had 0 this round.

## Automated checks

All 17 sessions passed every check (`automated.txt`, from `tools/gate2-auto.mjs`), the
twelve planted sessions as well as the five the gate checks. Each 20-cut session's
`summary.json` and `cuts.json` is in `sessions/`. No tool changed this round.

| Session | Backend | Frames | Worst frame | Knife p99 / max | Most threads | Load avg (1 min) start, end |
| --- | --- | --- | --- | --- | --- | --- |
| S1 1364720543 | WebGPU | 7,322 | 33.3 ms | 0.2 / 1.5 ms | 956 | 2.69, 3.35 |
| S2 4261547945 | WebGPU | 7,219 | 16.8 ms | 0.2 / 1.6 ms | 952 | 4.10, 3.12 |
| S3 2877542305 | WebGPU | 7,059 | 33.3 ms | 0.2 / 1.6 ms | 958 | 3.38, 3.71 |
| WebGL2, S1 | WebGL2 | 7,323 | 16.8 ms | 0.2 / 1.5 ms | 956 | 4.57, 3.53 |
| Reduced motion, S2 | WebGPU | 6,247 | 16.8 ms | 0.2 / 1.9 ms | 940 | 3.53, 4.51 |

No knife frame in the five sessions went over 1.9 ms, against round 3's 5.1 ms, and its
p99 fell from 0.3–0.4 ms to 0.2. The slowest knife frame in any session was 2.4 ms, in one of S3's
planted sessions, which the gate doesn't check. S1 and S3 each had one dropped frame
(33.3 ms), within the frames check (at most 3 over 25 ms). None of the five sessions had a
cut failure, a hook-check failure, a page error, a long task, any drift or a non-finite
value. The cause of round 3's 5.1 ms stall was never pinned down (see
[round 3](../round-3/RESULT.md#what-changes-for-round-4)). This round shows the knife
doesn't hit it in these five sessions. It doesn't show the stall can't happen.

## Brandon's play

Brandon played the gate build (d6335bd, bundle `main-DfKCYDB5.js`, the same `vite preview`
on port 5392 the sessions ran against), cutting as he liked, at least twenty cuts in a row.
Asked whether cutting still feels good after twenty cuts, he answered **yes**, and said, in
his words:

> really cool, but im not sure i want to show the cut threads

That is a pass. Whether the threads stay on show is a design question for later. It doesn't
change this round.
