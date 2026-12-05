# The live `?perf=1` overlay, fixed

**The report.** On production at 1440×900 on WebGPU, the overlay read post 14.9 to 19.6 ms
and gpu 19 to 26 ms, in both live and `?capture=1` mode. Meanwhile the frame held 16.7 ms,
and `tools/bench.mjs` on the same URL gave post 0.67 ms.

**The result.** `?perf=1` now reads what the bench reads: within 0.1 ms on the total
standing still, and while walking, within 0.004 ms on the whole frame and 0.03 ms on the
post and sky lines. The evidence is below, and `tools/perf-agree.mjs` reproduces it
(`MODE=walk` for the walking table).

## What was wrong

There were two causes, and they're separate.

**1. Overlapping timestamps: the bug.**
- The overlay summed each pass's begin-to-end time from its timestamp queries.
- On Apple's tile-based GPUs, a pass's begin timestamp is written when its vertex stage
  starts. That happens while the previous pass is still shading. A frame's first pass can
  also begin while the previous frame is still on the GPU.
- So each pass's duration included the wait for all the work queued before it. Each of
  the seven post passes read 2.6 to 3.5 ms, and together they read about 20.9 ms. The
  "old overlay" column below reproduces it.

**2. The GPU's clock: not a bug, but it doubled every number.**
- At 60 fps this scene keeps the M3 Pro's GPU about a third busy, so macOS lowers its
  clock.
- At that clock, each pass takes about twice as long as in the bench. The bench keeps the
  GPU saturated, so it runs at full clock.

## The fix

- **Exclusive time per pass** (`src/engine/perf.ts`, `LiveGpuTimer`):
  - three's query pool keeps only durations, so it is hooked to copy each pass's begin and
    end timestamps;
  - the passes are laid on one GPU timeline in submission order;
  - each pass is charged only the time after every earlier pass had finished.

  The sum is the GPU's busy time for the frame, and each pass's share is what it adds to
  the frame.
- **The clock held up.** `?perf=1` now draws each frame six times, which keeps the GPU at
  its full clock, and reports the time per draw. The overlay says so:
  `frame 16.70 ms (6 draws a frame)` and `gpu 2.65 ms per draw, clock held`.
  - `&sustain=N` sets the number of draws, from 1 to 8.
  - `&sustain=1` draws once and reports wall time "at the live clock".
  - Step D shipped three draws, which held the clock standing still. Walking showed that
    three can sag (below, "While walking"), so the default is now six.
- **`__ws.perfFrames()`** returns every frame's per-pass timeline since the last call. The
  walking measurements read it.
- **WebGL2 is unchanged.** It still has no live per-pass timer, because ANGLE on Metal's
  timer queries don't time one pass (Phase 0). The overlay still shows one fence-timed
  bench taken after load. In capture mode, where that bench never runs, it now says "not
  timed" instead of showing 0.00 ms.

## Evidence

Each round of `node tools/perf-agree.mjs` opens three fresh pages on the same view, one at
a time, at 1440×900:
- `__ws.bench(30)`, as `tools/bench.mjs` calls it;
- the overlay at `&sustain=1`;
- the overlay at `&sustain=3`, which was `?perf=1`'s default at step D (now six; `HELD=3`
  is the tool's default, so it reproduces these tables).

Live readings are medians over 6 s, about 360 frames. Each cell is the median of three
rounds, with each round's value in brackets. Times are in ms.

### Capture mode (`?capture=1&perf=1`), DPR 1

Load averages were 3.35 to 3.67, at 05:06 EST on 5 Dec, on engine 880981d with this fix.

| Pass | Old overlay (begin-to-end sums) | Live clock (`sustain=1`) | Clock held (`?perf=1`, per draw) | bench.mjs | Held − bench |
| --- | --- | --- | --- | --- | --- |
| shadow | 0.691 (0.71, 0.69, 0.66) | 0.618 (0.63, 0.62, 0.60) | 0.270 (0.27, 0.24, 0.27) | 0.277 (0.28, 0.28, 0.28) | −0.007 |
| world | 2.729 (2.73, 2.74, 2.71) | 2.729 (2.73, 2.74, 2.71) | 1.317 (1.32, 1.32, 1.45) | 1.250 (1.25, 1.25, 1.25) | +0.067 |
| sky | 2.597 (2.60, 2.60, 2.55) | 0.738 (0.74, 0.74, 0.73) | 0.359 (0.36, 0.36, 0.37) | 0.360 (0.36, 0.36, 0.36) | −0.001 |
| post:prep | 2.676 (2.68, 2.68, 2.64) | 0.123 (0.12, 0.12, 0.12) | 0.081 (0.08, 0.08, 0.08) | 0.082 (0.08, 0.08, 0.08) | −0.001 |
| post:tensor | 2.718 (2.72, 2.72, 2.68) | 0.054 (0.05, 0.05, 0.05) | 0.027 (0.03, 0.03, 0.03) | 0.031 (0.03, 0.03, 0.03) | −0.004 |
| post:blurH | 2.763 (2.77, 2.76, 2.73) | 0.055 (0.05, 0.06, 0.06) | 0.027 (0.03, 0.03, 0.03) | 0.031 (0.03, 0.03, 0.03) | −0.004 |
| post:blurV | 2.805 (2.81, 2.81, 2.77) | 0.054 (0.05, 0.06, 0.05) | 0.026 (0.03, 0.03, 0.03) | 0.030 (0.03, 0.03, 0.03) | −0.004 |
| post:kuwahara | 3.212 (3.22, 3.21, 3.14) | 0.418 (0.42, 0.42, 0.42) | 0.196 (0.20, 0.20, 0.22) | 0.200 (0.20, 0.20, 0.20) | −0.004 |
| post:cells | 3.211 (3.23, 3.21, 3.14) | 0.026 (0.03, 0.03, 0.03) | 0.016 (0.02, 0.02, 0.02) | 0.018 (0.02, 0.02, 0.02) | −0.002 |
| post:brush | 3.469 (3.53, 3.47, 3.40) | 0.695 (0.69, 0.69, 0.70) | 0.359 (0.36, 0.36, 0.39) | 0.371 (0.37, 0.37, 0.37) | −0.012 |
| flowers:cull | 0.471 (0.49, 0.47, 0.45) | 0.071 (0.07, 0.07, 0.07) | 0.005 (0.00, 0.01, 0.01) | 0.111 (0.11, 0.11, 0.11) | −0.106 |
| **Terrain, foliage and flowers** | 3.904 | 3.430 | 1.587 (1.59, 1.56, 1.73) | 1.639 (1.64, 1.64, 1.64) | −0.052 |
| **Sky** | 2.597 | 0.738 | 0.359 | 0.360 | −0.001 |
| **Post** | **20.854** (20.96, 20.85, 20.48) | 1.425 | 0.731 (0.73, 0.73, 0.79) | 0.764 (0.76, 0.76, 0.76) | −0.033 |
| **Total** | 27.355 | 5.593 | 2.676 (2.68, 2.65, 2.88) | 2.762 (2.77, 2.76, 2.76) | −0.086 |

### The same check in the running game, and at DPR 2

| Budget line | Live game (`?seed=20251204&perf=1`), DPR 1: held / bench | Capture mode, DPR 2: held / bench |
| --- | --- | --- |
| Terrain, foliage and flowers | 1.585 / 1.640 (−0.055) | 1.600 / 1.643 (−0.043) |
| Sky | 0.357 / 0.363 (−0.006) | 0.361 / 0.364 (−0.003) |
| Post | 0.729 / 0.764 (−0.035) | 0.718 / 0.748 (−0.030) |
| Total | 2.671 / 2.766 (−0.095) | 2.677 / 2.754 (−0.077) |
| Old overlay's post, for comparison | 20.808 | 20.437 |
| Load averages | 3.37 to 3.81 | 3.42 to 4.80 |

At DPR 2 the drawing buffer is 1442×901, the same pixel count as at DPR 1, because the
engine caps the scene at 1.3 MP. So the two DPRs agreeing is expected.

### Reading it

- **With the clock held, the readout agrees with the bench.**
  - Every pass is within 0.07 ms, except the flower cull.
  - Every budget line is within 0.06 ms.
  - The total is within 0.1 ms, or 3.5%.
  - This holds at both DPRs, and in both capture mode and the running game.
- **The flower cull** is the one real difference:
  - the bench times it alone, at 0.11 ms;
  - in a pipelined frame, it runs alongside the shadow passes, and adds at most 0.01 ms to
    the frame.

  The live number is what it costs the frame. It makes the live total about 0.1 ms lower
  than the bench's.
- **At the live clock**, every pass takes about twice its bench time: a total of 5.6 ms
  against 2.76 ms. That is wall time, but at a clock the GPU picked because it had time
  to spare.

## The clock, shown

**Inside one three-draw frame, every draw runs at bench speed.** Each frame was split at its
first pass, in capture mode at DPR 1, with a load average of 2.90:

| Draw | GPU busy (ms) |
| --- | --- |
| 1st draw of the frame | 2.78 |
| 2nd | 2.64 |
| 3rd | 2.55 |
| The bench, for comparison | 2.76 to 2.80 |
| The only draw, at one draw a frame | 5.6 |

So warm caches don't explain it: the first draw of a frame is as fast as the rest. It's
the clock state, which depends on how busy the GPU has been. At six draws a frame, the
time per draw was 2.66 ms, the same as at three.

**What this means for the budgets.**
- The budgets are per-frame GPU time on an M1 Air.
- The ×2.7 scaling from this Mac to an M1 Air compares the two GPUs at full clock.
- A GPU that runs at a third of its clock still meets its deadline, and it raises the
  clock as soon as the work needs it.

So per-pass times are read with the clock held, both in the bench and live. Frame time
and dropped frames are measured at one draw a frame, as players get them.

## While walking

**What walking showed.** This phase's speed evidence comes from walking, so the readout was
checked while walking too. At three draws a frame, it didn't always hold.
- The first 10-minute perf walk was on seed 648952733, at three draws a frame, with load
  averages of 1.9 to 4.3.
  - Every pass read 20 to 40% over the bench for the whole walk.
  - That included the screen-space post passes, whose cost doesn't depend on the view.
    Kuwahara read 0.23 to 0.31 ms, minute by minute, against a bench of 0.20 to 0.22.
- In short checks at three draws, the clock stepped down after about 20 s of walking, and
  stayed down after stopping.
- At six draws, the GPU is saturated, at about 21 ms of GPU time a frame. Its clock held in
  every reading.

So `?perf=1` now draws six times. That walk was redone at six draws. The three-draw walk is
kept locally as evidence, in `local/p1/speed-sustain3/`.

**The check.** It's `MODE=walk RUNS=3 node tools/perf-agree.mjs`.
- Each round opens a fresh page at three draws, then one at six, on the default seed.
- The pilot walks 30 s toward the farthest point of interest.
- The readout is taken over the last 6 s of walking, then over 6 s standing where it
  stopped.
- Then `__ws.bench(30)` times that stopping pose.
- The last row compares whole frames: the live GPU busy time per draw, against the bench's
  whole frame run 30 times between two GPU waits.

It ran at 1440×900, DPR 1, on WebGPU, at 19:46 to 19:51 UTC on 5 Dec, with bundle
`main-DBiBfeSY.js`. Load averages were 17.3 to 25.7, because Spotlight was indexing other
projects. That's CPU load; the GPU readings stayed steady from round to round. The raw
results are in `perf-overlay-walk.json`. Times are in ms; each cell is the median of three
rounds, with each round in brackets.

| Pass | sustain 3, walking | sustain 3, standing after | bench at that pose | sustain 6, walking | sustain 6, standing after | bench at that pose | 3 standing − bench | 6 standing − bench |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| shadow | 0.352 (0.35, 0.41, 0.34) | 0.362 (0.36, 0.40, 0.34) | 0.559 (0.56, 0.55, 0.56) | 0.289 (0.29, 0.29, 0.29) | 0.286 (0.29, 0.29, 0.29) | 0.559 (0.56, 0.55, 0.56) | -0.197 | -0.273 |
| world | 2.084 (2.08, 2.56, 2.07) | 2.239 (2.10, 2.59, 2.24) | 2.044 (2.04, 2.04, 2.04) | 2.230 (2.23, 2.23, 2.23) | 2.255 (2.25, 2.25, 2.25) | 2.044 (2.04, 2.04, 2.04) | +0.195 | +0.211 |
| sky | 0.406 (0.41, 0.41, 0.39) | 0.388 (0.38, 0.41, 0.39) | 0.394 (0.40, 0.39, 0.39) | 0.429 (0.43, 0.43, 0.43) | 0.423 (0.42, 0.42, 0.42) | 0.394 (0.40, 0.39, 0.39) | -0.006 | +0.029 |
| post:prep | 0.085 (0.09, 0.09, 0.08) | 0.082 (0.08, 0.08, 0.08) | 0.082 (0.08, 0.08, 0.08) | 0.087 (0.09, 0.09, 0.09) | 0.085 (0.08, 0.09, 0.09) | 0.082 (0.08, 0.08, 0.08) | +0.000 | +0.003 |
| post:tensor | 0.030 (0.03, 0.03, 0.03) | 0.029 (0.03, 0.03, 0.03) | 0.032 (0.03, 0.03, 0.03) | 0.029 (0.03, 0.03, 0.03) | 0.029 (0.03, 0.03, 0.03) | 0.032 (0.03, 0.03, 0.03) | -0.003 | -0.003 |
| post:blurH | 0.029 (0.03, 0.03, 0.03) | 0.029 (0.03, 0.03, 0.03) | 0.032 (0.03, 0.03, 0.03) | 0.029 (0.03, 0.03, 0.03) | 0.029 (0.03, 0.03, 0.03) | 0.032 (0.03, 0.03, 0.03) | -0.003 | -0.003 |
| post:blurV | 0.028 (0.03, 0.03, 0.03) | 0.027 (0.03, 0.03, 0.03) | 0.032 (0.03, 0.03, 0.03) | 0.027 (0.03, 0.03, 0.03) | 0.027 (0.03, 0.03, 0.03) | 0.032 (0.03, 0.03, 0.03) | -0.005 | -0.005 |
| post:kuwahara | 0.204 (0.20, 0.23, 0.20) | 0.202 (0.20, 0.23, 0.20) | 0.207 (0.21, 0.21, 0.21) | 0.201 (0.20, 0.20, 0.20) | 0.201 (0.20, 0.20, 0.20) | 0.207 (0.21, 0.21, 0.21) | -0.005 | -0.006 |
| post:cells | 0.017 (0.02, 0.02, 0.02) | 0.017 (0.02, 0.02, 0.02) | 0.021 (0.02, 0.02, 0.02) | 0.017 (0.02, 0.02, 0.02) | 0.017 (0.02, 0.02, 0.02) | 0.021 (0.02, 0.02, 0.02) | -0.004 | -0.004 |
| post:brush | 0.364 (0.36, 0.41, 0.36) | 0.394 (0.42, 0.39, 0.36) | 0.364 (0.36, 0.37, 0.36) | 0.382 (0.37, 0.38, 0.39) | 0.364 (0.36, 0.36, 0.39) | 0.364 (0.36, 0.37, 0.36) | +0.030 | +0.000 |
| flowers:cull | 0.000 (0.00, 0.00, 0.00) | 0.000 (0.00, 0.00, 0.00) | 0.026 (0.03, 0.03, 0.03) | 0.000 (0.00, 0.00, 0.00) | 0.000 (0.00, 0.00, 0.00) | 0.026 (0.03, 0.03, 0.03) | -0.026 | -0.026 |
| terrain+foliage+flowers | 2.436 (2.44, 2.97, 2.42) | 2.582 (2.46, 2.98, 2.58) | 2.625 (2.62, 2.63, 2.63) | 2.519 (2.52, 2.51, 2.52) | 2.541 (2.54, 2.54, 2.54) | 2.625 (2.62, 2.63, 2.63) | -0.043 | -0.084 |
| sky line | 0.406 (0.41, 0.41, 0.39) | 0.388 (0.38, 0.41, 0.39) | 0.394 (0.40, 0.39, 0.39) | 0.429 (0.43, 0.43, 0.43) | 0.423 (0.42, 0.42, 0.42) | 0.394 (0.40, 0.39, 0.39) | -0.006 | +0.029 |
| post line | 0.756 (0.75, 0.84, 0.76) | 0.809 (0.81, 0.81, 0.74) | 0.771 (0.77, 0.77, 0.77) | 0.771 (0.76, 0.77, 0.78) | 0.750 (0.75, 0.75, 0.77) | 0.771 (0.77, 0.77, 0.77) | +0.038 | -0.021 |
| total | 3.594 (3.59, 4.22, 3.57) | 3.712 (3.65, 4.21, 3.71) | 3.792 (3.79, 3.79, 3.79) | 3.715 (3.70, 3.71, 3.73) | 3.716 (3.71, 3.72, 3.74) | 3.792 (3.79, 3.79, 3.79) | -0.080 | -0.076 |
| whole frame (live: busy per draw; bench: frame amortized) | 3.730 (3.73, 4.29, 3.71) | 3.731 (3.73, 4.28, 3.73) | 3.743 (3.74, 3.74, 3.72) | 3.739 (3.74, 3.73, 3.74) | 3.745 (3.75, 3.75, 3.74) | 3.743 (3.74, 3.74, 3.72) | -0.012 | +0.002 |

**Reading it.**
- **At six draws, the readout agrees with the bench, walking and standing.**
  - The whole frame reads 3.739 ms walking and 3.745 standing, against the bench's 3.743.
  - Every post pass is within 0.006 ms, the post line within 0.021, and the sky within
    0.029.
  - The scene line (terrain, foliage and flowers) is within 0.084 ms, or 3%.
- **At three draws, round 2 sagged.** Its whole frame read 4.29 ms against 3.74, and its
  post passes read high too: brush 0.41 against 0.37. Rounds 1 and 3 held.
- **Inside the scene line, the shadow and the world split differently.** Live, the shadow
  reads about 0.27 ms less than the bench, and the world about 0.21 more.
  - The shadow casters' pass draws depth only, so it is mostly vertex work. In a pipelined
    frame it starts while the previous draw's brush pass is still shading, and runs
    alongside it. The bench drains the GPU before each pass, so nothing can overlap there.
    The live number is what the pass adds to the frame, like the flower cull at step D.
  - Exclusive time charges the world pass with everything the GPU does between the end of
    the pass before it and its own end. That includes the flower cull, which reads 0 live
    and 0.026 in the bench. I haven't separated the rest of the 0.21 ms.
  - Both stay inside the same budget line, which agrees within 3%. The whole frame agrees
    within 0.004 ms walking and 0.002 standing, so the live passes add up to the frame's
    real cost.

**The bench's shadow step is now two steps.**
- Since look fix 9, one frame step drew the shadow casters and then rebuilt the ground
  mask. The bench drains the GPU between steps, but not inside one.
- So the mask pass began while the casters were still drawing, and the bench counted their
  overlap twice: 0.61 ms in capture mode, where the live frame reads 0.27.
- Step D's table shows 0.277, because Phase 1's walls, rocks, tree and figure weren't
  casting yet.
- Splitting the step lets the bench time each pass alone. Both halves keep the label
  `shadow`, and its bench reading is now 0.54 to 0.56.
- The frame draws the same passes in the same order. The capture stills (`tools/stills.mjs`)
  re-rendered pixel-identical.

**What this means for the speed tables.** The perf walks read the live timeline at six
draws a frame. So their scene line counts the shadow by what it adds to the frame. The
bench's sum of passes timed alone is 2% higher (3.79 against 3.72), and the whole frame
agrees.
