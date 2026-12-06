# Phase 2 gate, round 2: FAIL

Run on the gate build 7513e86 (bundle `main-BkHlQRNG.js`), production build served by
`vite preview` on port 5392, headless Chrome at 1440×900, DPR 1, against the
pre-registration at a712c17. The seeds were the same as round 1: S1 1364720543, S2 4261547945,
S3 2877542305 ([seeds.json](../seeds.json)). The sessions ran one at a time from
04:56 to 05:12 UTC on 6 December 2026. The judges were 15 new agents, and none had seen round 1.

## Validity

Valid. The judges caught all 12 planted cuts, and every judge caught every plant. All 15
answers could be scored, so no substitutes were used.

## Judges

**1 real cut was flagged by a majority** (3 of 5): 0 of 20 on S1, 0 of 18 on S2 and 1 of 17
on S3. Round 1 had 16. The pass rule allows none.

| Seed | ID | Cut | Flags |
| --- | --- | --- | --- |
| 2877542305 | 0ba51f | 18, window | 3 |

Two more cuts had 2 flags each: S3's cut 16 (a92168, a window) and S2's cut 18 (9fc0f6, a window).

Real cuts flagged by each judge (S1, S2, S3):

| Judge | Real | Planted |
| --- | --- | --- |
| J1 claude-opus-5.5 | 0, 0, 0 | 12 |
| J2 claude-sonnet-5.5 | 0, 0, 0 | 12 |
| J3 gpt-6.2-sol | 0, 1, 2 | 12 |
| J4 gemini-4-carbon | 0, 0, 1 | 12 |
| J5 grok-4.7 | 5, 8, 8 | 12 |

None of round 1's three causes came back. No judge mentioned a grid, an old rift left over,
or a hidden slash. Every answer is in `answers/<seed>/`, and `score.md` lists every flag
with its reason.

## What the judges saw

The cut flagged by a majority and both cuts with 2 flags have one thing in common. Each is a short window, cut
across the figure's own head on screen and opened just behind it.

- 0ba51f (S3 cut 18), with 3 flags:
  - J3: "The hat hides most of the tiny window."
  - J4: "a tiny speck of an opening cramped behind the figure's straw hat."
  - J5: "the doorway opens on the body, then collapses into a scrap."
- a92168 (S3 cut 16), with 2 flags:
  - J3: "The hat bisects the small window, making it look like two disconnected blue patches."
  - J5: "the opening ... collapses into a scrap on the figure."
- 9fc0f6 (S2 cut 18), with 2 flags:
  - J3: "The tiny window is mostly hidden behind the figure, so it reads as a blue scrap."

The cards bear this out. Cut 18 is a stroke 0.93 m long and nearly level. A window's
half-width is 0.175 m per metre of cut, so this one is only 0.32 m tall, smaller than the
figure's hat and shoulders. The plane sits 2.5 m beyond the figure. From the default camera,
which is far back and low, the plane's middle at head height lies right behind the
figure's head. The whole 4.4 m plane spans only 14% of the screen's width there. The figure
covers half the slit, and what shows reads as a blue scrap stuck to it.

grok-4.7 flagged 21 real cuts across the three seeds, with reasons no other judge gave
("stair-stepped", "lumpy", "a stray blue spike"). On its own it decides nothing, because a
majority needs two more judges.

## Automated checks

Every check passed on all 17 sessions (`automated.txt`, from `tools/gate2-auto.mjs`). Each
20-cut session's `summary.json` and `cuts.json` is in `sessions/`. No tool changed this
round.

| Session | Backend | Frames | Worst frame | Knife p99 / max | Most threads | Load avg (1 min) start, end |
| --- | --- | --- | --- | --- | --- | --- |
| S1 1364720543 | WebGPU | 7,324 | 16.8 ms | 0.3 / 1.7 ms | 1,002 | 8.36, 5.26 |
| S2 4261547945 | WebGPU | 7,216 | 16.8 ms | 0.3 / 2.0 ms | 983 | 8.38, 4.31 |
| S3 2877542305 | WebGPU | 7,060 | 16.8 ms | 0.3 / 2.2 ms | 993 | 3.46, 3.74 |
| WebGL2, S1 | WebGL2 | 7,320 | 16.8 ms | 0.3 / 2.1 ms | 1,002 | 4.16, 3.68 |
| Reduced motion, S2 | WebGPU | 6,245 | 16.8 ms | 0.4 / 1.6 ms | 987 | 3.68, 8.75 |

None of the five sessions had a cut failure, a hook-check failure, a page error, a long task, a
frame over 25 ms, any drift or a non-finite value. No frame was dropped. The lattice now
draws back to a fringe, so the most threads at once fell from about 2,230 to about 1,000.
The reduced-motion session's knife max was 1.6 ms. Round 1's quick cuts there could reach
4.3 ms, and the fix for that held.

## What changes for round 3

The game changes and the test doesn't. Both changes answer the one cause above. I tuned
them on seeds 7, 3 and 11, never on the gate's seeds.

1. **The aim moves over the figure's shoulder.** The plane's centre now sits 1.2 m to the
   figure's right, still 2.5 m ahead (or nearer, against a wall). The aim's shimmer, the
   quick cut's doorway (Space) and the plane's own coordinates all centre there. Measured
   from the default camera, the figure used to cover the plane from u −0.3 to 0.3 m, up to
   1.2–1.5 m above the ground, right where the aim is centred. Now it covers u −1.5 to
   −0.9 m. The walls are found by rays from the feet at three heights, straight ahead as
   before and now also toward the plane's centre, and the nearer hit sets the distance.
   **A tie to the session tool, disclosed:** `tools/cuts.mjs` draws its strokes in the
   plane's coordinates (it turns them into screen points through the hook's `toScreen`),
   so its windows, doorways and follow-up cuts move with the plane, as a player's do when
   they aim at the shimmer. Its stroke plan is unchanged.
2. **A window opens at least 0.44 m wide.** Its half-width is still 0.175 m per metre of
   cut, but now at least 0.22 m (at most 0.6 m, as before). A cut under about 1.26 m
   opens wider than before. Round 2's flagged cut (0.93 m) would open 0.44 m instead of
   0.32 m. Nothing else about windows changed.

Seed 7 (production build, the same 20 cuts) before and after: cut 7
([round 2](fixes/seed7-cut7-round2.jpg), [round 3](fixes/seed7-cut7-round3.jpg)), a 1.1 m
window that used to open on the hat, and cut 12 ([round 2](fixes/seed7-cut12-round2.jpg),
[round 3](fixes/seed7-cut12-round3.jpg)), a 1.0 m upright window. On the round-3 build
seeds 7, 3 and 11 pass every automated check (`tools/gate2-auto.mjs`): worst frame
16.8 ms on seeds 3 and 11 and 33.3 ms on seed 7 (one dropped frame), knife p99 0.3 ms and
max 2.2–2.4 ms, and at most about 1,000 threads. On seed 11 the knife refused once against a wall, and the tool turned away and cut.
