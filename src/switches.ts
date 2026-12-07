// URL switches. All of them are harmless in production: they change what is drawn for
// testing and never unlock anything.
//
//   ?capture=1   the look test: fixed seed (DEFAULT_SEED unless &seed= is given), frozen
//                time, the composed camera pose from &view=N, no camera input
//   &view=N      with capture: composed view 0..3 (0 = the arrival; world/generate.ts captureViews)
//   ?gl=2        force the WebGL2 backend
//   ?perf=1      frame time, per-pass GPU timings, backend and resolution scale
//   &sustain=N   with perf on WebGPU: draw every frame N times (1 to 8, default 6), which
//                saturates the GPU so it holds its full clock, and show GPU time per draw;
//                sustain=1 shows wall time at the live clock (docs/gates/phase-1/perf-overlay.md)
//   &brush=B     brush strength override, 0 (gouache) to 1 (impasto)
//   &painterly=0 the control: plain lit three.js, no painterly pipeline
//   &seed=N      world seed (otherwise each load draws a fresh random one)
//   &next=a,b,…  the seeds the portals lead to, in order (otherwise each is drawn at random,
//                never one already visited this session); past the list, random again
//   &scale=S     internal resolution scale override, 0.25 to 1
//   &still=1     show the still fallback, as if neither WebGPU nor WebGL2 existed
//   &flowers=0   no flowers (budget tests)
//   &flora=0     a planted frame for the Phase 1 gate's judges: no grass and no flowers
//   &hole=x,z,r  a planted frame: a hole of radius r metres in the land at x, z, with the sky
//                showing through it (the land is drawn only; nothing collides differently)
//   &knife=P     a planted strip for the Phase 2 gate's judges: P is none (a cut lands and
//                nothing is drawn), shards (the rift's outline jitters into shards), box (the
//                rift fills its 4 m patch), edge (the torn lip fills the patch, a pale square
//                with hard edges) or residue (every slash and every healed rift's lip stays)
//   &cross=P     a planted fault for the Phase 3 gate (its checks and judges must catch it):
//                early or late (the figure's world swaps a frame before or after it crosses
//                the rift's plane), thread (a line is drawn in the world)

export type Switches = {
  capture: boolean;
  view: number | null;
  gl2: boolean;
  perf: boolean;
  sustain: number;
  brush: number | null;
  painterly: boolean;
  seed: number;
  next: number[];
  scale: number | null;
  still: boolean;
  flowers: number | null;
  flora: boolean;
  hole: [number, number, number] | null;
  knifePlant: "none" | "shards" | "box" | "edge" | "residue" | null;
  crossPlant: CrossPlant | null;
  reducedMotion: boolean;
};

/** Planted faults for the Phase 3 gate (&cross=), each one its measures must catch. */
export const CROSS_PLANTS = ["early", "late", "thread", "clip", "freeze", "high", "sunk", "turn", "mirror", "half", "free", "blank", "slice"] as const;
export type CrossPlant = (typeof CROSS_PLANTS)[number];

export const DEFAULT_SEED = 20251204;

function num(params: URLSearchParams, key: string): number | null {
  const raw = params.get(key);
  if (raw === null || raw.trim() === "") return null;
  const v = Number(raw);
  return Number.isFinite(v) ? v : null;
}

function hole(params: URLSearchParams): [number, number, number] | null {
  const v = (params.get("hole") ?? "").split(",").map(Number);
  if (v.length !== 3 || !v.every(Number.isFinite) || v[2] <= 0) return null;
  return [v[0], v[1], Math.min(v[2], 100)];
}

export function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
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
    sustain: perf ? Math.max(1, Math.min(8, Math.round(sustain ?? 6))) : 1,
    brush: brush === null ? null : Math.max(0, Math.min(1, brush)),
    painterly: params.get("painterly") !== "0",
    seed: seed !== null ? Math.floor(seed) >>> 0 : capture ? DEFAULT_SEED : randomSeed(),
    next: (params.get("next") ?? "")
      .split(",")
      .filter((v) => v.trim() !== "" && Number.isFinite(Number(v)))
      .map((v) => Math.floor(Number(v)) >>> 0),
    scale: scale === null ? null : Math.max(0.25, Math.min(1, scale)),
    still: params.get("still") === "1",
    flowers: flowers === null ? null : Math.max(0, Math.min(2_000_000, Math.floor(flowers))),
    flora: params.get("flora") !== "0",
    hole: hole(params),
    knifePlant: (["none", "shards", "box", "edge", "residue"] as const).find((k) => k === params.get("knife")) ?? null,
    crossPlant: CROSS_PLANTS.find((k) => k === params.get("cross")) ?? null,
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
  };
}
