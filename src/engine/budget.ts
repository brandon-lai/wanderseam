// Work spread over frames: a world's warm-up (main.ts) runs a slice of at most `ms` in each
// frame, right after the frame is drawn, so the world on screen keeps every frame. The loop
// calls tick() once a frame; the work awaits slice() inside long pieces and breathe()
// between them. Each step's own time is kept, so the ready report can show the longest.

export type FrameBudget = {
  /** Yields to the next frame once this frame's share is spent, or would be by a next piece
   *  expected to take `nextMs` (a fresh frame always runs it). */
  slice: (nextMs?: number) => Promise<void>;
  /** Always yields to the next frame. */
  breathe: () => Promise<void>;
  /** Names the work since the last lap, for the report. */
  lap: (name: string) => void;
  /** Called by the loop once a frame, after drawing: lets the waiting work run its slice. */
  tick: () => void;
  /** Ends the work (its last stretch counted) and reports: frames waited, the longest
   *  stretch of work in one frame, and by lap its work and its longest stretch. */
  finish: () => {
    frames: number;
    longestMs: number;
    workMs: number;
    /** By lap: name, work ms, longest stretch ms, and ms from the start to the lap's end. */
    laps: [string, number, number, number][];
    /** Every frame's stretch: its p95, and the five longest with the lap each ended in. */
    stretches: { n: number; p95: number; top: [string, number][] };
  };
};

export function frameBudget(ms: number): FrameBudget {
  let waiting: (() => void) | null = null;
  let startT = performance.now();
  const t0 = startT;
  let lapWork = 0;
  let workMs = 0;
  let frames = 0;
  let longestMs = 0;
  let lapLongest = 0;
  const laps: [string, number, number, number][] = [];
  const all: [number, number][] = [];
  const close = () => {
    const d = performance.now() - startT;
    all.push([laps.length, d]);
    longestMs = Math.max(longestMs, d);
    lapLongest = Math.max(lapLongest, d);
    workMs += d;
    lapWork += d;
  };
  const breathe = () =>
    new Promise<void>((resolve) => {
      close();
      waiting = () => {
        frames++;
        startT = performance.now();
        resolve();
      };
    });
  return {
    slice: (nextMs = 0) => {
      const d = performance.now() - startT;
      return d < 0.05 || d + nextMs < ms ? Promise.resolve() : breathe();
    },
    breathe,
    lap: (name) => {
      // A stretch that runs over a lap's end counts whole towards each lap's longest.
      const d = performance.now() - startT;
      laps.push([name, lapWork + d, Math.max(lapLongest, d), performance.now() - t0]);
      lapWork = -d;
      lapLongest = 0;
    },
    tick: () => {
      const w = waiting;
      waiting = null;
      w?.();
    },
    finish: () => {
      close();
      const sorted = all.map((a) => a[1]).sort((a, b) => a - b);
      const top = [...all]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([l, d]): [string, number] => [laps[l]?.[0] ?? "end", d]);
      return { frames, longestMs, workMs, laps, stretches: { n: sorted.length, p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0, top } };
    },
  };
}
