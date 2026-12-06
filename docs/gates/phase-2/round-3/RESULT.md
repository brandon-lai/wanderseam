# Phase 2 gate, round 3: FAIL

Run on the gate build 53e3330 (bundle `main-CXIVll5R.js`), production build served by
`vite preview` on port 5392, headless Chrome at 1440×900, DPR 1, against the
pre-registration at a712c17. The seeds were the same as rounds 1 and 2: S1 1364720543,
S2 4261547945, S3 2877542305 ([seeds.json](../seeds.json)). The sessions ran one at a time
from 05:40 to 05:56 UTC on 6 December 2026 (`run.txt`). The judges were 15 new agents, and
none had seen an earlier round.

Round 3 fails twice over. An automated check failed: S2's session had one knife frame of
5.1 ms, where the limit is 3.0 ms. One real cut was also flagged by a majority of judges.
Every session completed, so none could be rerun. The judges were still asked, as the
pre-registration has them be, and their answers decide what changes for round 4.

## Validity

Valid. The judges caught all 12 planted cuts: S1 4 of 4, S2 4 of 4 and S3 4 of 4. gemini-4-carbon
passed S3's slab as "ok", so that plant had 4 flags instead of 5. All 15 answers could be
scored, so no substitutes were used.

## Judges

**1 real cut was flagged by a majority** (3 of 5): 0 of 20 on S1, 0 of 18 on S2 and 1 of 17
on S3. The pass rule allows none.

| Seed | ID | Cut | Flags |
| --- | --- | --- | --- |
| 2877542305 | 81b430 | 18, window | 4 |

No other real cut had more than 2 flags. Two had 2: S2's cut 16 (b019e3, a window) and its
cut 18 (7e4186, a window). Every answer is in `answers/<seed>/`, and `score.md` lists every flag
with its reason.

Real cuts flagged by each judge (S1, S2, S3):

| Judge | Real | Planted |
| --- | --- | --- |
| J1 claude-opus-5.5 | 0, 0, 1 | 12 |
| J2 claude-sonnet-5.5 | 0, 1, 1 | 12 |
| J3 gpt-6.2-sol | 3, 1, 2 | 12 |
| J4 gemini-4-carbon | 0, 0, 3 | 11 |
| J5 grok-4.7 | 3, 4, 2 | 12 |

Round 2's cause did not come back. No judge said a window was hidden by the figure or stuck
to the hat. Only one flag (J3 on S1's cut 15, "the bright rim crowds the straw hat") so much
as mentions the figure.

## What the judges saw

S3's cut 18 is the same cut that failed round 2, for a different reason. It is a short
upright stroke (0.93 m, 88°) cut straight after cut 17, a quick doorway (Space), with no walk
between them. So the plane hadn't moved, and the new window opened inside the doorway that was
still standing open:

- J1: "the cut line is barely visible, and the small window sits squashed and lumpy on the path"
- J2: "no new cut or opening appears; only the older door shrinks away"
- J3: "The closing doorway hides most of the new slash, then its ghost lattice clutters the small window."
- J5: "the portal collapses and leaves a detached thread lattice instead of tearing open"

The card bears them out. At release, +60 ms and +200 ms the old doorway is still full size,
and the new slash and window are drawn over its blue, in its lattice, and can't be told apart
from it. Only at +500 ms is the doorway gone and the small window showing, with the old
lattice still faint around it. Sealing zipped the old rift from both ends to the middle in
0.35 s. A doorway's widest part is its middle, so it stayed open almost to the end, and with
the 60 ms hit-stop first and the springs lagging the zip, it read as full size for about a
quarter of a second. Its lattice then took 1.1 s to fade.

Overlap also accounts for several single flags, none of them a majority: "the overlapping grids make the new
tear hard to distinguish from the old one" (S1 cut 12), "the stacked rims briefly look like a
glowing wire basket" (S1 cut 13), "the old window and new slit briefly form a cluttered
cross" (S3 cut 8) and "the cut crosses the old hole into a glitchy cross" (S1 cut 9).

## Automated checks

16 of 17 sessions passed every check. Two failed the knife-cost check (`automated.txt`, from
`tools/gate2-auto.mjs`): S2's 20-cut session, which the gate checks, and S1's planted-box
session, which it doesn't. Each 20-cut session's `summary.json` and `cuts.json` is in
`sessions/`. No tool changed this round.

| Session | Backend | Frames | Worst frame | Knife p99 / max | Most threads | Load avg (1 min) start, end |
| --- | --- | --- | --- | --- | --- | --- |
| S1 1364720543 | WebGPU | 7,323 | 16.8 ms | 0.3 / 1.8 ms | 1,002 | 2.98, 3.96 |
| S2 4261547945 | WebGPU | 7,218 | 33.3 ms | 0.4 / **5.1 ms** | 986 | 3.74, 3.90 |
| S3 2877542305 | WebGPU | 7,061 | 33.3 ms | 0.3 / 1.8 ms | 993 | 4.28, 3.26 |
| WebGL2, S1 | WebGL2 | 7,322 | 33.2 ms | 0.3 / 1.8 ms | 1,000 | 4.00, 4.17 |
| Reduced motion, S2 | WebGPU | 6,244 | 33.3 ms | 0.4 / 1.6 ms | 986 | 4.17, 3.10 |

**The failure.** S2's 5.1 ms knife frame came 11.1 s after the last cut, while the tool waited
for the last rift to heal by itself. The knife was sheathed, so all it did that frame was step
the open rift and redraw it. Its frames on either side cost 0.1 ms. In that same frame the
simulation as a whole (which includes the knife) took 9.5 ms against its usual 0.3, so the
main thread stalled. The frame was still on time (16.7 ms). The knife's every frame allocated
small objects (an array to loop over the rifts, closures, update ranges, and while it is drawn
about a thousand points for the aim's grid). An allocation is where JavaScript's garbage
collector can step in, so a collection that started inside the knife's timed code was the
first suspect. Tracing after the round made it a weaker one (below). S1's planted-box session, not checked, had the same kind of frame,
17.4 ms 1.5 s after its second cut, nearly all of it (17.6 ms of simulation) inside the
knife, and that plant allocates an extra array every frame.

These two frames are rare. Across all 56 sessions recorded for this gate (rounds 1 to 3 and
the tuning runs), 187,199 knife frames, only these two went over 3 ms. Most sessions have
one frame of 2.0 to 2.6 ms: the first frame the knife is drawn (its code is not yet compiled)
or a cut landing. S2, S3, WebGL2 and reduced motion each had one dropped frame (33.3 ms),
within the frames check (at most 3 over 25 ms). Round 2's sessions had none.

Otherwise, none of the five sessions had a cut failure, a hook-check failure, a page error, a
long task, any drift or a non-finite value.

## What changes for round 4

The game changes and the test doesn't. Each change answers one of the two causes above. I
tuned them on seeds 7, 3, 9, 11 and 12, never on the gate's seeds. Round 4 is the last
round the pre-registration allows.

1. **A new cut seals the old rift all at once, fast.** In round 3 the old rift zipped shut
   from both ends to the middle in 0.35 s, its springs pulling at 6 Hz. Now it closes all
   along its length at once, in 0.15 s with an ease-out, at 9 Hz, and its lattice fades
   from the start of the seal over 1.2 s as (1 − x)¹², so it is mostly gone in 0.3 s. On
   the fabric alone (a doorway open 3 s, then sealed), 133 ms after the seal starts, about
   when the +200 ms frame is taken after the 60 ms hit-stop, round 3 left 59% of the hole
   open and the lattice at 0.91 of full strength; round 4 leaves 1% and 0.24. Seed 9's
   cuts 8 and 15 are windows cut inside a doorway still open, as S3's cut 18 was. Built
   from the round-3 commit and from round 4 (production builds, the same 20 cuts): cut 8
   ([round 3](fixes/seed9-cut8-round3.jpg), [round 4](fixes/seed9-cut8-round4.jpg)) and
   cut 15 ([round 3](fixes/seed9-cut15-round3.jpg),
   [round 4](fixes/seed9-cut15-round4.jpg)). At +200 ms round 3 still shows the whole
   doorway; round 4 shows a closing seam and, on cut 15, the new window opening.
   **A tie to the session tool, disclosed:** `tools/cuts.mjs` checks that the old rift is
   still healing 1 s after a cut seals it. The sealed patch is removed at 1.2 s, so that
   still holds.
2. **The knife's every-frame work allocates almost nothing.** The aim's grid, scratch
   points, update ranges and the frame the knife returns are reused, a thread is handed to
   the renderer as one typed array instead of eight numbers, the wall rays are cast again
   only once the figure moves or turns, and the loops that run per thread or per point
   (the aim, a rift's threads, the fabric's targets and fade) work their projection and
   easing out inline. Chrome's sampling heap profiler had the aim alone allocating about
   1.4 MB a second with the knife drawn; now the knife and fabric allocate about a tenth of
   what they did with the knife drawn, and a sixth while cutting.
3. **The knife's code is compiled before it is needed.** In idle time after play starts,
   six fabrics, windows and doorways, are torn and sealed or healed off screen, and the knife
   draws each one's threads and an aim at every step (round 3 warmed two fabrics and drew
   nothing). Inlining had made the first frames with the knife drawn cost 3.8 to 4.8 ms in
   one tuning session while the engine compiled the bigger functions, and each new
   fabric's closures make the engine throw compiled code away once more; one landing frame
   cost 3.6 ms with only two fabrics warmed.

**What tracing found about the stall.** Six sessions on the allocation-free build were logged
with V8's GC trace. During play no collection paused for more than 1.5 ms inside a frame's
work (the few of 3 to 4.3 ms finish as tasks of their own, between frames' work), and no frame
in those sessions stalled by 3 ms or more outside the knife. A collection alone doesn't
account for 5.1 ms, so the cause of round 3's stall is not settled. What the knife can do is
spend less time where a stall can land and none of it in uncompiled code: it now averages
0.09 ms a frame, 36% of the simulation's time. On the round-4 build, nine tuning sessions
(seeds 3, 7, 9, 11 and 12, with WebGL2 on 7 and 11 and reduced motion on 3 and 11; 58,021
frames) pass every automated check (`tools/gate2-auto.mjs`): knife p99 0.2 to 0.3 ms and max
1.5 to 1.8 ms, with no knife frame over 2.0 ms where most earlier sessions had one of 2.0 to
2.6 ms, and worst frame 16.8 ms in eight of them (one dropped frame, 33.3 ms, under reduced
motion on seed 11).
