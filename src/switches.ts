// URL switches. All of them are harmless in production: they change what is drawn for
// testing and never unlock anything.
//
//   ?capture=1   fixed seed, frozen time, camera pose from &view=N, no orbit input
//   &view=N      camera pose 0..3 (src/views.ts); also works without capture
//   ?gl=2        force the WebGL2 backend
//   ?perf=1      frame time, per-pass GPU timings, backend and resolution scale
//   &sustain=N   with perf on WebGPU: draw every frame N times (1 to 8, default 3), which
//                holds the GPU at its full clock, and show GPU time per draw; sustain=1 shows
//                wall time at the live clock (docs/gates/phase-1/perf-overlay.md)
//   &brush=B     brush strength override, 0 (gouache) to 1 (impasto)
//   &painterly=0 the control: plain lit three.js, no painterly pipeline
//   &seed=N      world seed
//   &scale=S     internal resolution scale override, 0.25 to 1
//   &still=1     show the still fallback, as if neither WebGPU nor WebGL2 existed
//   &flowers=N   flower count override (budget tests)

export type Switches = {
  capture: boolean;
  view: number | null;
  gl2: boolean;
  perf: boolean;
  sustain: number;
  brush: number | null;
  painterly: boolean;
  seed: number;
  scale: number | null;
  still: boolean;
  flowers: number | null;
  reducedMotion: boolean;
};

export const DEFAULT_SEED = 20251204;

function num(params: URLSearchParams, key: string): number | null {
  const raw = params.get(key);
  if (raw === null || raw.trim() === "") return null;
  const v = Number(raw);
  return Number.isFinite(v) ? v : null;
}

export function readSwitches(search = location.search): Switches {
  const params = new URLSearchParams(search);
  const capture = params.get("capture") === "1";
  const view = num(params, "view");
  const brush = num(params, "brush");
  const scale = num(params, "scale");
  const seed = num(params, "seed");
  const flowers = num(params, "flowers");
  const sustain = num(params, "sustain");
  const perf = params.get("perf") === "1";
  return {
    capture,
    view: view === null ? null : Math.max(0, Math.min(3, Math.round(view))),
    gl2: params.get("gl") === "2",
    perf,
    sustain: perf ? Math.max(1, Math.min(8, Math.round(sustain ?? 3))) : 1,
    brush: brush === null ? null : Math.max(0, Math.min(1, brush)),
    painterly: params.get("painterly") !== "0",
    seed: capture || seed === null ? DEFAULT_SEED : Math.floor(seed) >>> 0,
    scale: scale === null ? null : Math.max(0.25, Math.min(1, scale)),
    still: params.get("still") === "1",
    flowers: flowers === null ? null : Math.max(0, Math.min(2_000_000, Math.floor(flowers))),
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
  };
}
