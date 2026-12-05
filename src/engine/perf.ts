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
  /** Submission order of each pass, so live frames can be laid out on the GPU timeline. */
  readonly order = new Map<string, number>();
  /** The frame step now running; set by labelSteps(). */
  step: string | null = null;
  private seq = 0;

  override beginRender(uid: string, scene: THREE.Object3D | null) {
    this.labels.set(uid, this.step ?? (scene?.name || "render"));
    this.order.set(uid, this.seq++);
  }

  override beginCompute(uid: string) {
    this.labels.set(uid, this.step ?? "compute");
    this.order.set(uid, this.seq++);
  }

  forget(uid: string) {
    this.labels.delete(uid);
    this.order.delete(uid);
  }

  clear() {
    this.labels.clear();
    this.order.clear();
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

type Pool = {
  trackTimestamp?: boolean;
  timestamps: Map<string, number>;
  queryOffsets?: Map<string, number>;
  resultBuffer?: GPUBuffer;
  _resolveQueries?: () => Promise<number>;
} | null;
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

/** One pass on the GPU timeline: its begin and end timestamps, in nanoseconds. */
type Span = { uid: string; start: bigint; end: bigint };

// three's timestamp pool keeps only each pass's duration (end minus begin). The live
// overlay needs the begin and end themselves, so each pool is hooked once: the query
// offsets are copied as its resolve takes them, and the resolved values as it maps them.
const resolved = new WeakMap<object, Span[]>();

function hookPool(pool: Pool): Span[] | null {
  if (!pool) return null;
  const known = resolved.get(pool);
  if (known) return known;
  const rb = pool.resultBuffer;
  const resolve = pool._resolveQueries;
  if (!rb || !resolve || !pool.queryOffsets) return null;
  const out: Span[] = [];
  resolved.set(pool, out);
  let times: BigUint64Array | null = null;
  const getMapped = rb.getMappedRange.bind(rb);
  rb.getMappedRange = (offset?: number, size?: number) => {
    const range = getMapped(offset, size);
    times = new BigUint64Array(range.slice(0));
    return range;
  };
  pool._resolveQueries = async () => {
    const offsets = new Map(pool.queryOffsets);
    times = null;
    const result = await resolve.call(pool);
    const t = times as BigUint64Array | null;
    if (t) for (const [uid, at] of offsets) if (at + 1 < t.length) out.push({ uid, start: t[at], end: t[at + 1] });
    times = null;
    return result;
  };
  return out;
}

/** Resolves both timestamp pools at the same instant and returns every pass they held. */
async function resolveSpans(renderer: THREE.WebGPURenderer): Promise<Span[] | null> {
  const b = renderer.backend as unknown as BackendWithTimers;
  if (!b.trackTimestamp) return [];
  const pools = [b.timestampQueryPool?.render ?? null, b.timestampQueryPool?.compute ?? null];
  const sinks = pools.map(hookPool);
  if (pools.some((p, i) => p && !sinks[i])) return null;
  // Both resolves take their query offsets before their first await, so no frame can fall
  // between the two pools.
  await Promise.all([
    renderer.resolveTimestampsAsync(THREE.TimestampQuery.RENDER),
    renderer.resolveTimestampsAsync(THREE.TimestampQuery.COMPUTE),
  ]);
  const spans: Span[] = [];
  for (const sink of sinks) if (sink) spans.push(...sink.splice(0));
  return spans;
}

/** Resolve outstanding timestamp queries and sum each pass's own duration per label. */
export async function collectGpu(renderer: THREE.WebGPURenderer, inspector: PassInspector): Promise<PassTimes> {
  const out: PassTimes = {};
  const b = renderer.backend as unknown as BackendWithTimers;
  if (!b.trackTimestamp) return out;
  const spans = await resolveSpans(renderer);
  if (spans) {
    for (const { uid, start, end } of spans) {
      const label = inspector.labels.get(uid);
      if (label !== undefined) out[label] = (out[label] ?? 0) + Number(end - start) / 1e6;
    }
  } else {
    for (const pool of [b.timestampQueryPool?.render, b.timestampQueryPool?.compute]) {
      if (!pool) continue;
      for (const [uid, ms] of pool.timestamps) {
        const label = inspector.labels.get(uid);
        if (label === undefined) continue; // stale entry from an earlier resolve
        out[label] = (out[label] ?? 0) + ms;
      }
    }
  }
  inspector.clear();
  return out;
}

/** One live frame on the GPU timeline. */
export type LiveFrame = {
  frame: number;
  /** Draws of this frame (?sustain=N); every time below is per draw. */
  renders: number;
  /** Each pass's exclusive time: the part of it after every earlier pass had finished. */
  passes: PassTimes;
  /** Each pass's own begin-to-end time, which overlaps its neighbours when frames are pipelined. */
  inclusive: PassTimes;
  /** Time the GPU spent on this frame's passes (the sum of the exclusive times). */
  busy: number;
  /** From the frame's first begin to its last end. */
  span: number;
};

/**
 * Live per-pass GPU times while frames are pipelined (?perf=1).
 *
 * A tile-based GPU (every Apple GPU) starts a pass's vertex stage while the previous pass is
 * still shading, and its begin timestamp is taken there; and a frame's first pass can begin
 * while the previous frame is still on the GPU. Summing begin-to-end durations then charges a
 * pass for the work it waited on, which is how the old overlay read post 15 to 20 ms while the
 * frame held 16.7 ms. Here the passes are laid out in submission order on one timeline, and
 * each is charged only the time after everything submitted before it had finished. The sum is
 * the GPU's busy time, and each pass's share is what it adds to the frame.
 *
 * These are wall times at whatever clock the GPU chose. At 60 fps this scene keeps an M3 Pro's
 * GPU about a third busy, and it clocks down until every pass takes about twice as long as in
 * __ws.bench(), which keeps it saturated. So ?perf=1 draws each frame six times
 * (&sustain=N), which saturates the GPU so it holds its full clock, and reports the times
 * per draw; they match the bench. Three draws held it standing still, but after half a
 * minute of walking the clock sagged and every pass read 20 to 40% over the bench, even
 * screen-space post passes whose cost doesn't depend on the view. &sustain=1 shows wall
 * time at the live clock.
 */
export class LiveGpuTimer {
  private cursor = 0n;
  readonly frames: LiveFrame[] = [];
  /** Every frame since the last drain(), for tools that time a whole walk (at most a minute's worth). */
  private log: LiveFrame[] = [];

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly inspector: PassInspector,
    /** Draws per frame (?sustain=N). */
    private readonly renders = 1,
    private readonly keep = 120,
  ) {}

  /** Resolves the queries of every frame drawn since the last call. False if three's pool can't be read. */
  async collect(): Promise<boolean> {
    const spans = await resolveSpans(this.renderer);
    if (!spans) return false;
    const passes = spans
      .map((s) => ({ ...s, seq: this.inspector.order.get(s.uid), label: this.inspector.labels.get(s.uid) }))
      .filter((p): p is Span & { seq: number; label: string } => p.seq !== undefined && p.label !== undefined)
      .sort((a, b) => a.seq - b.seq);
    for (const s of spans) this.inspector.forget(s.uid);
    const byFrame = new Map<number, LiveFrame & { first: bigint; last: bigint }>();
    for (const p of passes) {
      const frame = Number(/:f(\d+)$/.exec(p.uid)?.[1] ?? -1);
      let f = byFrame.get(frame);
      if (!f) {
        f = { frame, renders: this.renders, passes: {}, inclusive: {}, busy: 0, span: 0, first: p.start, last: p.end };
        byFrame.set(frame, f);
      }
      const from = p.start > this.cursor ? p.start : this.cursor;
      const excl = p.end > from ? Number(p.end - from) / 1e6 : 0;
      if (p.end > this.cursor) this.cursor = p.end;
      f.passes[p.label] = (f.passes[p.label] ?? 0) + excl / this.renders;
      f.inclusive[p.label] = (f.inclusive[p.label] ?? 0) + Number(p.end - p.start) / 1e6 / this.renders;
      f.busy += excl / this.renders;
      if (p.start < f.first) f.first = p.start;
      if (p.end > f.last) f.last = p.end;
    }
    for (const { first, last, ...f } of byFrame.values()) {
      f.span = Number(last - first) / 1e6;
      this.frames.push(f);
      this.log.push(f);
    }
    if (this.frames.length > this.keep) this.frames.splice(0, this.frames.length - this.keep);
    if (this.log.length > 3600) this.log.splice(0, this.log.length - 3600);
    // Labels of passes whose queries never resolve (a pool reset by three) must not pile up.
    if (this.inspector.order.size > 4096) this.inspector.clear();
    return true;
  }

  drain(): LiveFrame[] {
    return this.log.splice(0);
  }

  /** Per-label medians over the frames kept, plus the median busy time and span. */
  summary(): { passes: PassTimes; busy: number; span: number; frames: number } {
    const keys = [...new Set(this.frames.flatMap((f) => Object.keys(f.passes)))];
    const passes: PassTimes = {};
    for (const k of keys) passes[k] = median(this.frames.map((f) => f.passes[k] ?? 0));
    return {
      passes,
      busy: median(this.frames.map((f) => f.busy)),
      span: median(this.frames.map((f) => f.span)),
      frames: this.frames.length,
    };
  }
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
