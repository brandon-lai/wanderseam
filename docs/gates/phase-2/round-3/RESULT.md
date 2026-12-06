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
first suspect. S1's planted-box session, not checked, had the same kind of frame,
17.4 ms 1.5 s after its second cut, nearly all of it (17.6 ms of simulation) inside the
knife, and that plant allocates an extra array every frame.

These two frames are rare. Across all 56 sessions recorded for this gate (rounds 1 to 3 and
the tuning runs), 187,199 knife frames, only these two went over 3 ms. Most sessions have
one frame of 2.0 to 2.6 ms: the first frame the knife is drawn (its code is not yet compiled)
or a cut landing. S2, S3, WebGL2 and reduced motion each had one dropped frame (33.3 ms),
within the frames check (at most 3 over 25 ms). Round 2's sessions had none.

Otherwise, none of the five sessions had a cut failure, a hook-check failure, a page error, a
long task, any drift or a non-finite value.
