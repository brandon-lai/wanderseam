# Speed while walking

Build: every walk loaded main-DBiBfeSY.js from dist/ (built 2026-12-05T19:43:21Z; the first walk started 2026-12-05T19:53:52Z). Each walk records the checkout's HEAD when it started: 55ff93e, 500ba76, 2852c6e, de7e5d6, 34e7909. The commits between them changed only tools and docs.

Seeds 648952733, 3775892196, 1890345785; one 10-minute walk per seed and config (tools/walk.mjs's gate itinerary), at 1440×900. Each cell is the median over the seeds' walks, then each walk's value in seed order. Times in ms.

## Frame time and the main thread

Dropped frames are frames over 25 ms. "Sim" is the main thread's simulation, physics and logic per frame (the hook's sim ms). Load is each frame walk's 1-minute load average, lowest to highest.

| Config | Frame median | Frame p95 | Dropped | Dropped % | Sim median | Sim p95 | Load (min–max) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| WebGPU, DPR 1 | 16.70 (16.70, 16.70, 16.70) | 16.70 (16.70, 16.70, 16.70) | 0.00 (0.00, 0.00, 0.00) | 0.00 (0.00, 0.00, 0.00) | 0.50 (0.50, 0.60, 0.50) | 0.80 (0.80, 0.90, 0.80) | 18.86–26.83, 15.79–27.6, 8.71–19.72 |
| WebGPU, DPR 2 | 16.70 (16.70, 16.70, 16.70) | 16.70 (16.70, 16.70, 16.70) | 0.00 (0.00, 0.00, 0.00) | 0.00 (0.00, 0.00, 0.00) | 0.50 (0.50, 0.60, 0.50) | 0.80 (0.80, 0.80, 0.80) | 18.67–29.65, 13.08–23.97, 5.25–23.4 |
| WebGL2, DPR 1 | 16.70 (16.70, 16.70, 16.70) | 16.70 (16.70, 16.70, 16.70) | 1.00 (1.00, 1.00, 0.00) | 0.00 (0.00, 0.00, 0.00) | 0.30 (0.30, 0.30, 0.30) | 0.70 (0.70, 0.80, 0.70) | 19.35–31.88, 3.2–4.35, 2.24–4.99 |
| WebGL2, DPR 2 | 16.70 (16.70, 16.70, 16.70) | 16.70 (16.70, 16.70, 16.70) | 0.00 (1.00, 0.00, 0.00) | 0.00 (0.00, 0.00, 0.00) | 0.30 (0.30, 0.30, 0.30) | 0.70 (0.70, 0.80, 0.70) | 2.59–4.56, 2.98–4.63, 2.84–4.82 |

On an M1 Air the simulation would take ×1.3 (Geekbench 7 single-core, this Mac's M3 Pro 2804 against the M1 Air's 2165, from the Mac Benchmark Chart at browser.geekbench.com/mac-benchmarks; the GPU's ×2.7 doesn't carry over): 0.52 ms median and 1.04 ms p95 over all 12 walks, against a budget of 1 ms.

## GPU time per pass

### WebGPU, DPR 1: GPU time per pass (live timeline, ?perf=1&sustain=6, per draw)

Load averages (1-minute) through the perf walks: 18.69–29.58, 18.92–30.37, 11.64–31.56.

| Pass | Median | p95 |
| --- | --- | --- |
| shadow | 0.24 (0.24, 0.25, 0.24) | 0.32 (0.32, 0.31, 0.32) |
| flowers:cull | 0.00 (0.00, 0.00, 0.00) | 0.00 (0.00, 0.00, 0.00) |
| world | 1.82 (1.82, 1.63, 1.95) | 2.32 (2.48, 2.17, 2.32) |
| sky | 0.42 (0.42, 0.42, 0.42) | 0.49 (0.49, 0.49, 0.49) |
| post:prep | 0.09 (0.09, 0.09, 0.09) | 0.10 (0.10, 0.11, 0.10) |
| post:tensor | 0.03 (0.03, 0.03, 0.03) | 0.04 (0.04, 0.05, 0.04) |
| post:blurH | 0.03 (0.03, 0.03, 0.03) | 0.04 (0.04, 0.04, 0.04) |
| post:blurV | 0.03 (0.03, 0.03, 0.03) | 0.03 (0.03, 0.03, 0.03) |
| post:kuwahara | 0.20 (0.20, 0.20, 0.20) | 0.23 (0.23, 0.24, 0.23) |
| post:cells | 0.02 (0.02, 0.02, 0.02) | 0.05 (0.05, 0.05, 0.05) |
| post:brush | 0.36 (0.36, 0.37, 0.36) | 0.43 (0.43, 0.44, 0.42) |
| **Terrain, foliage and flowers** (shadow, world, flowers:cull) | 2.08 (2.08, 1.88, 2.21) | 2.58 (2.74, 2.43, 2.58); ×2.7 for an M1 Air: 5.62 median, 6.96 p95, budget 6 |
| **Water and sky** | 0.42 (0.42, 0.42, 0.42) | 0.49 (0.49, 0.49, 0.49); ×2.7 for an M1 Air: 1.13 median, 1.33 p95, budget 2 |
| **Post** | 0.76 (0.76, 0.79, 0.76) | 0.85 (0.85, 0.87, 0.84); ×2.7 for an M1 Air: 2.05 median, 2.30 p95, budget 3 |
| **All passes** (the GPU's busy time per draw) | 3.29 (3.29, 3.08, 3.40) | 3.78 (3.95, 3.66, 3.78) |

Where each walk's slowest 5% of frames on the terrain, foliage and flowers line fall (cut at 2.74, 2.43, 2.58 ms), by itinerary step over the 3 walks: the step's share of its own frames in the slowest 5%, and its share of all of them.

| Step | Frames | In the slowest 5% | Share of the slowest |
| --- | --- | --- | --- |
| poi:boulder | 1848 | 35.8% | 14.7% |
| wander | 8877 | 9.8% | 19.3% |
| hop-onto-rock | 6104 | 9.4% | 12.7% |
| between | 223 | 8.1% | 0.4% |
| orbit | 1574 | 5.0% | 1.7% |
| poi (other) | 40159 | 4.3% | 38.6% |
| edge | 11004 | 2.6% | 6.4% |
| idle-wide | 2061 | 2.4% | 1.1% |
| poi:lone-tree | 5568 | 1.8% | 2.2% |
| open-ground | 7399 | 1.5% | 2.5% |
| zoom | 1419 | 1.1% | 0.4% |
| arrival-idle | 1219 | 0.0% | 0.0% |
| sit | 2481 | 0.0% | 0.0% |

### WebGPU, DPR 2: GPU time per pass (live timeline, ?perf=1&sustain=6, per draw)

Load averages (1-minute) through the perf walks: 18.36–28, 11.69–21.1, 3.3–7.59.

| Pass | Median | p95 |
| --- | --- | --- |
| shadow | 0.24 (0.24, 0.24, 0.26) | 0.32 (0.32, 0.31, 0.32) |
| flowers:cull | 0.00 (0.00, 0.00, 0.00) | 0.00 (0.00, 0.00, 0.00) |
| world | 1.83 (1.83, 1.61, 1.98) | 2.35 (2.48, 2.14, 2.35) |
| sky | 0.41 (0.43, 0.41, 0.41) | 0.49 (0.51, 0.49, 0.48) |
| post:prep | 0.09 (0.09, 0.09, 0.08) | 0.10 (0.10, 0.10, 0.10) |
| post:tensor | 0.03 (0.03, 0.03, 0.03) | 0.05 (0.05, 0.05, 0.05) |
| post:blurH | 0.03 (0.03, 0.03, 0.03) | 0.04 (0.04, 0.04, 0.04) |
| post:blurV | 0.03 (0.03, 0.03, 0.03) | 0.03 (0.03, 0.03, 0.03) |
| post:kuwahara | 0.20 (0.20, 0.20, 0.20) | 0.23 (0.23, 0.24, 0.23) |
| post:cells | 0.02 (0.02, 0.02, 0.02) | 0.05 (0.06, 0.05, 0.05) |
| post:brush | 0.34 (0.34, 0.34, 0.35) | 0.41 (0.41, 0.41, 0.41) |
| **Terrain, foliage and flowers** (shadow, world, flowers:cull) | 2.09 (2.09, 1.86, 2.24) | 2.61 (2.74, 2.40, 2.61); ×2.7 for an M1 Air: 5.64 median, 7.04 p95, budget 6 |
| **Water and sky** | 0.41 (0.43, 0.41, 0.41) | 0.49 (0.51, 0.49, 0.48); ×2.7 for an M1 Air: 1.12 median, 1.32 p95, budget 2 |
| **Post** | 0.75 (0.75, 0.75, 0.77) | 0.84 (0.84, 0.84, 0.83); ×2.7 for an M1 Air: 2.02 median, 2.26 p95, budget 3 |
| **All passes** (the GPU's busy time per draw) | 3.30 (3.30, 3.05, 3.42) | 3.78 (3.94, 3.59, 3.78) |

Where each walk's slowest 5% of frames on the terrain, foliage and flowers line fall (cut at 2.74, 2.40, 2.61 ms), by itinerary step over the 3 walks: the step's share of its own frames in the slowest 5%, and its share of all of them.

| Step | Frames | In the slowest 5% | Share of the slowest |
| --- | --- | --- | --- |
| poi:boulder | 1859 | 32.6% | 13.4% |
| wander | 8904 | 9.8% | 19.2% |
| hop-onto-rock | 6140 | 9.1% | 12.3% |
| orbit | 1580 | 4.7% | 1.7% |
| between | 225 | 4.4% | 0.2% |
| poi (other) | 40323 | 4.4% | 39.2% |
| poi:lone-tree | 5579 | 2.8% | 3.4% |
| idle-wide | 2066 | 2.7% | 1.2% |
| zoom | 1424 | 2.3% | 0.7% |
| edge | 11056 | 2.3% | 5.6% |
| open-ground | 7408 | 1.9% | 3.0% |
| arrival-idle | 1228 | 0.0% | 0.0% |
| sit | 2484 | 0.0% | 0.0% |

### WebGL2, DPR 1: GPU time per pass (fence-amortized bench at 24 poses from each walk)

Load averages (1-minute) at the start and end of each sampling: 24.69–20.2, 4.19–4.06, 3.96–4.52.

WebGL2 has no GPU timestamps here, so each time is wall time per repeat between GPU waits: the larger of the GPU's work and the command encoding in Chrome's GPU process. That bounds the GPU's time from above.

| Pass | Median | p95 |
| --- | --- | --- |
| shadow | 0.54 (0.54, 0.49, 0.56) | 0.66 (0.90, 0.66, 0.66) |
| world | 3.13 (3.13, 2.90, 3.15) | 3.43 (3.70, 3.43, 3.43) |
| post:prep | 0.14 (0.15, 0.14, 0.14) | 0.20 (0.20, 0.35, 0.18) |
| post:tensor | 0.06 (0.06, 0.06, 0.06) | 0.08 (0.20, 0.06, 0.08) |
| post:blurH | 0.06 (0.06, 0.06, 0.06) | 0.07 (0.19, 0.07, 0.07) |
| post:blurV | 0.06 (0.06, 0.06, 0.06) | 0.07 (0.07, 0.07, 0.07) |
| post:kuwahara | 0.22 (0.23, 0.22, 0.22) | 0.25 (0.47, 0.25, 0.24) |
| post:cells | 0.04 (0.04, 0.04, 0.04) | 0.19 (0.19, 0.06, 0.23) |
| post:brush | 0.42 (0.42, 0.42, 0.42) | 0.48 (0.50, 0.44, 0.48) |
| sky | 0.01 (0.00, 0.01, 0.01) | 0.08 (0.11, 0.08, 0.06) |
| **Terrain, foliage and flowers** (shadow, world, flowers:cull) | 3.72 (3.77, 3.38, 3.72) | 4.08 (4.45, 4.05, 4.08); ×2.7 for an M1 Air: 10.04 median, 11.02 p95, budget 6 |
| **Water and sky** | 0.01 (0.00, 0.01, 0.01) | 0.08 (0.11, 0.08, 0.06); ×2.7 for an M1 Air: 0.01 median, 0.22 p95, budget 2 |
| **Post** | 1.01 (1.01, 1.00, 1.01) | 1.47 (1.61, 1.46, 1.47); ×2.7 for an M1 Air: 2.73 median, 3.97 p95, budget 3 |
| **All passes** (each timed alone, so each also pays its own store and flush) | 4.75 (4.79, 4.38, 4.75) | 6.31 (6.67, 6.31, 5.98) |
| **Whole frame** (fence-amortized, the frame run 30 times between GPU waits) | 5.05 (5.05, 4.71, 5.05) | 5.52 (5.70, 5.38, 5.52) |

Does a line's spread show in the whole frame? Across each walk's 24 poses, the correlation of the line with the whole frame timed at the same pose: terrain, foliage and flowers r = 0.57, 0.57, 0.48; post r = 0.06, 0.13, 0.18. At the two poses where post is highest in each walk (post ms, whole frame ms): 2.95, 5.08 and 1.61, 5.19 (the walk's median frame 5.05); 2.64, 4.99 and 1.46, 4.88 (the walk's median frame 4.71); 2.69, 5.31 and 1.47, 5.01 (the walk's median frame 5.05).

### WebGL2, DPR 2: GPU time per pass (fence-amortized bench at 24 poses from each walk)

Load averages (1-minute) at the start and end of each sampling: 3.46–3.57, 4.33–4.8, 2.95–3.86.

WebGL2 has no GPU timestamps here, so each time is wall time per repeat between GPU waits: the larger of the GPU's work and the command encoding in Chrome's GPU process. That bounds the GPU's time from above.

| Pass | Median | p95 |
| --- | --- | --- |
| shadow | 0.56 (0.57, 0.49, 0.56) | 0.70 (0.76, 0.66, 0.70) |
| world | 3.08 (3.08, 2.91, 3.13) | 3.43 (3.71, 3.43, 3.40) |
| post:prep | 0.14 (0.14, 0.15, 0.14) | 0.20 (0.20, 0.24, 0.20) |
| post:tensor | 0.06 (0.06, 0.06, 0.06) | 0.07 (0.07, 0.07, 0.20) |
| post:blurH | 0.06 (0.06, 0.06, 0.06) | 0.19 (0.07, 0.19, 0.19) |
| post:blurV | 0.06 (0.06, 0.06, 0.06) | 0.19 (0.07, 0.19, 0.20) |
| post:kuwahara | 0.23 (0.23, 0.23, 0.23) | 0.27 (0.24, 0.27, 0.28) |
| post:cells | 0.04 (0.04, 0.04, 0.04) | 0.19 (0.19, 0.19, 0.19) |
| post:brush | 0.40 (0.40, 0.40, 0.40) | 0.43 (0.43, 0.48, 0.42) |
| sky | 0.00 (0.00, 0.00, 0.00) | 0.07 (0.10, 0.07, 0.07) |
| **Terrain, foliage and flowers** (shadow, world, flowers:cull) | 3.69 (3.76, 3.38, 3.69) | 4.07 (4.46, 3.88, 4.07); ×2.7 for an M1 Air: 9.95 median, 10.98 p95, budget 6 |
| **Water and sky** | 0.00 (0.00, 0.00, 0.00) | 0.07 (0.10, 0.07, 0.07); ×2.7 for an M1 Air: 0.01 median, 0.20 p95, budget 2 |
| **Post** | 1.00 (1.00, 1.00, 0.99) | 1.70 (1.66, 1.87, 1.70); ×2.7 for an M1 Air: 2.69 median, 4.60 p95, budget 3 |
| **All passes** (each timed alone, so each also pays its own store and flush) | 4.72 (4.76, 4.37, 4.72) | 5.79 (5.79, 6.55, 5.60) |
| **Whole frame** (fence-amortized, the frame run 30 times between GPU waits) | 4.99 (4.99, 4.68, 5.04) | 5.48 (5.94, 5.32, 5.48) |

Does a line's spread show in the whole frame? Across each walk's 24 poses, the correlation of the line with the whole frame timed at the same pose: terrain, foliage and flowers r = 0.67, 0.91, 0.25; post r = -0.02, 0.45, -0.06. At the two poses where post is highest in each walk (post ms, whole frame ms): 1.67, 4.65 and 1.66, 5.29 (the walk's median frame 4.99); 2.67, 5.32 and 1.87, 4.96 (the walk's median frame 4.68); 2.07, 5.03 and 1.70, 5.03 (the walk's median frame 5.04).

## Generation and handover

Over 12 page loads: generation in the worker median 737.20 ms (min 722.90, max 760.90); the longest main-thread task while the world is handed over median 121.50 ms (max 128.00).

Generation per seed, median of its loads: 648952733 743.80 ms (4 loads), 3775892196 725.95 ms (4 loads), 1890345785 737.20 ms (4 loads).

The handover's main-thread laps, median over the loads. Each lap is synchronous work except compile, which includes its waits for the shader compiler; yields split the handover into several tasks, so the laps don't add up to the longest one: sky+post+setup 111.20, props 107.45, shadow 71.40, compile 56.65, warm 3 frames 46.45, tree 40.35, look+ground 10.00, terrain 4.40, character 4.35, woods 0.80, grass 0.50, flowers 0.50, maps 0.10, overlay+hook 0.10. Their sum is 459.65 ms, plus the collider jobs. The world reaches play 582.25 ms after it arrives (median); the colliders build on the main thread in small jobs that yield between them, the longest 31.35 ms (median of each load's longest).
