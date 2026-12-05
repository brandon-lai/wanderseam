import * as THREE from "three/webgpu";

// Per-pass GPU timing for ?perf=1 and __ws.bench().
//
// WebGPU: three's renderer reports every render and compute pass to an inspector with a
// unique id; this one remembers which frame step each id belongs to (a step can hold
// several passes, like the shadow map and its ground mask), and after a frame the
// timestamp queries are resolved and summed per step.
//
// WebGL2 gets no timer queries, because in Chrome on a Mac (ANGLE on Metal) they don't
// time one pass: measured on this scene, every pass read 2.6 to 3.9 ms, rising pass by pass,
// including a 0.02 ms blur. And gl.finish() returns before the GPU is done (0.1 ms for a
// frame that takes about 6 ms), so it can't fence a pass either. On WebGL2 a pass is timed
// by running it N times between two waits on a fence sync object, which gives its
// throughput time; the same method runs on WebGPU as a cross-check of the timestamps.

export type PassTimes = Record<string, number>;

export class PassInspector extends THREE.InspectorBase {
  readonly labels = new Map<string, string>();
  /** The frame step now running; set by labelSteps(). */
  step: string | null = null;

  override beginRender(uid: string, scene: THREE.Object3D | null) {
    this.labels.set(uid, this.step ?? (scene?.name || "render"));
  }

  override beginCompute(uid: string) {
    this.labels.set(uid, this.step ?? "compute");
  }
}

/** Wraps each step so the GPU passes it issues are timed under its label. */
export function labelSteps(steps: Step[], inspector: PassInspector): Step[] {
  return steps.map(([label, run]) => [
    label,
    () => {
      inspector.step = label;
      try {
        run();
      } finally {
        inspector.step = null;
      }
    },
  ]);
}

type Pool = { trackTimestamp?: boolean; timestamps: Map<string, number> } | null;
type BackendWithTimers = {
  trackTimestamp?: boolean;
  timestampQueryPool?: { render: Pool; compute: Pool };
  isWebGPUBackend?: boolean;
  gl?: WebGL2RenderingContext;
};

export function gpuTimersAvailable(renderer: THREE.WebGPURenderer): boolean {
  const b = renderer.backend as unknown as BackendWithTimers;
  const pool = b.timestampQueryPool?.render;
  return !!b.isWebGPUBackend && !!b.trackTimestamp && !!pool && pool.trackTimestamp !== false;
}

/** Resolve outstanding timestamp queries and sum them per pass label. */
export async function collectGpu(renderer: THREE.WebGPURenderer, inspector: PassInspector): Promise<PassTimes> {
  const out: PassTimes = {};
  const b = renderer.backend as unknown as BackendWithTimers;
  if (!b.trackTimestamp) return out;
  await renderer.resolveTimestampsAsync(THREE.TimestampQuery.RENDER);
  await renderer.resolveTimestampsAsync(THREE.TimestampQuery.COMPUTE);
  for (const pool of [b.timestampQueryPool?.render, b.timestampQueryPool?.compute]) {
    if (!pool) continue;
    for (const [uid, ms] of pool.timestamps) {
      const label = inspector.labels.get(uid);
      if (label === undefined) continue; // stale entry from an earlier resolve
      out[label] = (out[label] ?? 0) + ms;
    }
  }
  inspector.labels.clear();
  return out;
}

/** Group pass labels into the PRD's budget lines. */
export function budgetLines(t: PassTimes) {
  let scene = 0;
  let sky = 0;
  let post = 0;
  let other = 0;
  for (const [k, v] of Object.entries(t)) {
    if (k === "world" || k === "flowers:cull" || k === "shadow") scene += v;
    else if (k === "sky") sky += v;
    else if (k.startsWith("post:")) post += v;
    else other += v;
  }
  return { scene, sky, post, other, total: scene + sky + post + other };
}

export function median(xs: number[]): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export type Step = [label: string, run: () => void];

// A fence can only signal between tasks, so the wait yields with a message, which isn't
// clamped the way setTimeout is.
const nextTask = () =>
  new Promise<void>((resolve) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => resolve();
    c.port2.postMessage(0);
  });

/** Waits until the GPU has finished everything submitted so far. */
export async function gpuIdle(renderer: THREE.WebGPURenderer): Promise<void> {
  const b = renderer.backend as unknown as BackendWithTimers & { device?: GPUDevice };
  if (b.isWebGPUBackend && b.device) return b.device.queue.onSubmittedWorkDone();
  const gl = b.gl;
  const sync = gl?.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!gl || !sync) return;
  gl.flush();
  do await nextTask();
  while (gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED);
  gl.deleteSync(sync);
}

/**
 * One frame with the GPU drained between passes, so no pass overlaps the next, timed by
 * GPU timestamps (WebGPU only). A tile-based GPU (every Apple GPU) starts a pass's vertex
 * work while the previous pass is still shading, and pipelined timestamps then charge each
 * pass for the wait.
 */
export async function serialFrame(
  renderer: THREE.WebGPURenderer,
  steps: Step[],
  inspector: PassInspector,
): Promise<PassTimes> {
  await gpuIdle(renderer);
  for (const [, run] of steps) {
    run();
    await gpuIdle(renderer);
  }
  return collectGpu(renderer, inspector);
}

/** Wall time for one pipelined frame: encode, submit and wait for the GPU to finish. */
export async function wallFrame(renderer: THREE.WebGPURenderer, steps: Step[]): Promise<number> {
  await gpuIdle(renderer);
  const t0 = performance.now();
  for (const [, run] of steps) run();
  await gpuIdle(renderer);
  return performance.now() - t0;
}

/** Milliseconds per run of `work`, run n times between two GPU waits; the median of k tries. */
export async function amortized(renderer: THREE.WebGPURenderer, work: () => void, n = 30, k = 5): Promise<number> {
  const b = renderer.backend as unknown as BackendWithTimers;
  const gl = b.isWebGPUBackend ? null : b.gl;
  const tries: number[] = [];
  for (let j = 0; j < k; j++) {
    await gpuIdle(renderer);
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      work();
      // Without a flush, ANGLE merges the repeats of a full-screen pass into one Metal render
      // pass, and the GPU's hidden-surface removal then shades only the last of them.
      gl?.flush();
    }
    await gpuIdle(renderer);
    tries.push((performance.now() - t0) / n);
  }
  return median(tries);
}

/** Each pass's amortized time, summed per label. */
export async function amortizedPasses(renderer: THREE.WebGPURenderer, steps: Step[], n = 30, k = 5): Promise<PassTimes> {
  const out: PassTimes = {};
  for (const [label, run] of steps) out[label] = (out[label] ?? 0) + (await amortized(renderer, run, n, k));
  return out;
}
