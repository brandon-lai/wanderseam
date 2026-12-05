import * as THREE from "three/webgpu";

// Per-pass GPU timing for ?perf=1. three's renderer reports every render and compute
// pass to an inspector with a unique id; this one remembers which pass each id belongs
// to (by the scene's or quad's name), and after a frame the timestamp queries are
// resolved and summed per pass. When the backend has no timer queries (WebGL2 without
// EXT_disjoint_timer_query_webgl2), bench() falls back to gl.finish() around each pass,
// which also counts driver submission, so it reads a little high.

export type PassTimes = Record<string, number>;

export class PassInspector extends THREE.InspectorBase {
  readonly labels = new Map<string, string>();

  override beginRender(uid: string, scene: THREE.Object3D | null) {
    this.labels.set(uid, scene?.name || "render");
  }

  override beginCompute(uid: string) {
    this.labels.set(uid, "flowers:cull");
  }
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
  return !!b.trackTimestamp && !!pool && pool.trackTimestamp !== false;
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
    if (k === "world" || k === "flowers:cull") scene += v;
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

/** Waits until the GPU has finished everything submitted so far. */
export async function gpuIdle(renderer: THREE.WebGPURenderer): Promise<void> {
  const b = renderer.backend as unknown as BackendWithTimers & { device?: GPUDevice };
  if (b.isWebGPUBackend && b.device) await b.device.queue.onSubmittedWorkDone();
  else b.gl?.finish();
}

/**
 * One frame with the GPU drained between passes, so no pass overlaps the next. A
 * tile-based GPU (every Apple GPU) starts a pass's vertex work while the previous pass
 * is still shading, and pipelined timestamps then charge each pass for the wait. With
 * timer queries the times are GPU timestamps; without them (WebGL2 with no
 * EXT_disjoint_timer_query_webgl2) they are wall time around gl.finish(), which also
 * counts driver submission and so reads a little high.
 */
export async function serialFrame(
  renderer: THREE.WebGPURenderer,
  steps: Step[],
  inspector: PassInspector,
  timestamps: boolean,
): Promise<PassTimes> {
  const out: PassTimes = {};
  await gpuIdle(renderer);
  for (const [label, run] of steps) {
    const t0 = performance.now();
    run();
    await gpuIdle(renderer);
    if (!timestamps) out[label] = (out[label] ?? 0) + performance.now() - t0;
  }
  return timestamps ? collectGpu(renderer, inspector) : out;
}

/** Wall time for one pipelined frame: encode, submit and wait for the GPU to finish. */
export async function wallFrame(renderer: THREE.WebGPURenderer, steps: Step[]): Promise<number> {
  await gpuIdle(renderer);
  const t0 = performance.now();
  for (const [, run] of steps) run();
  await gpuIdle(renderer);
  return performance.now() - t0;
}
