# The live `?perf=1` overlay, fixed

**The report.** On production at 1440×900 on WebGPU, the overlay read post 14.9 to 19.6 ms
and gpu 19 to 26 ms, in both live and `?capture=1` mode. Meanwhile the frame held 16.7 ms,
and `tools/bench.mjs` on the same URL gave post 0.67 ms.

**The result.** `?perf=1` now reads what the bench reads, within 0.1 ms on the total. The
evidence is below, and `tools/perf-agree.mjs` reproduces it.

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
- **The clock held up.** `?perf=1` now draws each frame three times, which keeps the GPU at
  its full clock, and reports the time per draw. The overlay says so:
  `frame 16.70 ms (3 draws a frame)` and `gpu 2.65 ms per draw, clock held`.
  - `&sustain=N` sets the number of draws, from 1 to 8.
  - `&sustain=1` draws once and reports wall time "at the live clock".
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
- the overlay at `&sustain=3`, which is what `?perf=1` shows by default.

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
