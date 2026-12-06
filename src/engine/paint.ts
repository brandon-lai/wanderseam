import * as THREE from "three/webgpu";
import * as TSL from "three/tsl";
import type { Recipe, Rgb } from "./recipe";
import { CLOUD_THRESHOLD } from "./textures";

// Shared painterly lighting, written once in TSL and used by every surface: soft stepped
// diffuse in three bands, cast-shadow visibility and drifting cloud shadows, the recipe's
// coloured shadow multiplied into albedo (never grey, never black), a little back-light
// through thin foliage, and aerial haze toward the recipe's horizon colour.

// The TSL typings are precise generics; the scene code is node-graph plumbing, so it uses
// the untyped surface.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const T: any = TSL;
export type N = any; // a TSL node

const v3 = (c: Rgb) => new THREE.Vector3(c[0], c[1], c[2]);

export type Shared = ReturnType<typeof createShared>;

export function createShared(recipe: Recipe, opts: { painterly: boolean }) {
  const painterly = opts.painterly;
  const sunDir = new THREE.Vector3(...recipe.sunDir).normalize();
  const u = {
    sunDir: T.uniform(sunDir),
    sun: T.uniform(v3(recipe.sun)),
    shadow: T.uniform(v3(recipe.shadow)),
    haze: T.uniform(v3(recipe.haze)),
    hazeDistance: T.uniform(recipe.hazeDistance),
    skyZenith: T.uniform(v3(recipe.skyZenith)),
    skyMid: T.uniform(v3(recipe.skyMid)),
    skyHorizon: T.uniform(v3(recipe.skyHorizon)),
    /** Seconds of world time; frozen under reduced motion and in capture mode. */
    time: T.uniform(0),
    /** Camera basis in world space, for billboards. */
    camRight: T.uniform(new THREE.Vector3(1, 0, 0)),
    camUp: T.uniform(new THREE.Vector3(0, 1, 0)),
    camForward: T.uniform(new THREE.Vector3(0, 0, -1)),
    /** Pixels per radian-ish: drawing-buffer height / (2 tan(fov/2)). */
    pixelScale: T.uniform(900 / 0.728),
    /** Wind strength (0 when frozen). */
    wind: T.uniform(1),
    /** Where the cloud-shadow field sits at time 0, in tiles; composed per view (main.ts). */
    cloudOffset: T.uniform(new THREE.Vector2()),
  };
  return { recipe, sunDir, u, painterly, clouds: null as CloudShadows | null, noise: null as THREE.Texture | null };
}

// Cloud shadows: large soft patches of shade drifting over the land. One tile of the
// field spans CLOUD_TILE metres; the shadows drift with the wind and freeze with time.
export const CLOUD_TILE = 520;
export const CLOUD_DRIFT: [number, number] = [2.2, 1.1]; // metres per second
// A cloud shadow's edge is a few metres wide and wanders a little (cloudLight), so the
// brush paints it as one broken edge rather than smearing a wide gradient into a band.
const CLOUD_EDGE: [number, number] = [CLOUD_THRESHOLD - 0.025, CLOUD_THRESHOLD + 0.025];
const CLOUD_DEPTH = 0.6;

export type CloudShadows = { texture: THREE.Texture };

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Cloud cover at a ground point, 0 (sun) to 1 (full cloud shadow), on the CPU. */
export function cloudCoverCPU(sample: (u: number, v: number) => number, offset: [number, number], x: number, z: number, time: number) {
  const u = (x - CLOUD_DRIFT[0] * time) / CLOUD_TILE + offset[0];
  const v = (z - CLOUD_DRIFT[1] * time) / CLOUD_TILE + offset[1];
  return smooth(CLOUD_EDGE[0], CLOUD_EDGE[1], sample(u, v));
}

/** Sunlight left after cloud shadows at a world position (1 in full sun). */
export function cloudLight(s: Shared, worldPos: N): N {
  if (!s.clouds) return T.float(1);
  const { u } = s;
  const drift = T.vec2(CLOUD_DRIFT[0], CLOUD_DRIFT[1]).mul(u.time);
  const uv = worldPos.xz.sub(drift).div(CLOUD_TILE).add(u.cloudOffset);
  const raw = T.texture(s.clouds.texture, uv).r;
  const wobble = s.noise ? T.texture(s.noise, worldPos.xz.div(48)).b.sub(0.5).mul(0.05) : T.float(0);
  const cover = T.smoothstep(CLOUD_EDGE[0], CLOUD_EDGE[1], raw.add(wobble));
  return T.float(1).sub(cover.mul(CLOUD_DEPTH));
}

/**
 * A painted cast-shadow edge on the ground. The baked visibility is soft, and the brush
 * smeared its gradient into a wide band, so it goes through a narrow threshold whose
 * position wanders with a world-space noise (cells of about 0.9 m and 0.3 m): one decided,
 * broken edge, and the crown's partial shade breaks into flecks of sun.
 */
export function shapeShadow(s: Shared, vis: N, worldPos: N): N {
  if (!s.noise) return vis;
  const a = T.texture(s.noise, worldPos.xz.div(7)).r;
  const b = T.texture(s.noise, worldPos.xz.div(2.3)).g;
  const n = a.add(b.mul(0.5)).div(1.5).sub(0.5);
  return T.smoothstep(0.3, 0.7, vis.add(n.mul(0.4)));
}

/** Three soft bands: shadow, half-light, light. Returns 0, ~0.58 or 1 with smooth edges. */
export function bands(ndl: N): N {
  const b1 = T.smoothstep(-0.07, 0.07, ndl);
  const b2 = T.smoothstep(0.36, 0.5, ndl);
  return b1.mul(T.float(0.58).add(T.float(0.42).mul(b2)));
}

/**
 * The painterly light for one surface point, as a painter mixes it: one colour for the
 * lit side and one for the shade side, chosen per material, with the shade colour
 * multiplied by the recipe's shadow colour (never grey, never black).
 * lit / shade: albedo in light and in shade (linear). n: world normal (bent for
 * foliage). vis: cast-shadow visibility in [0, 1]. ao: ambient occlusion in [0, 1].
 */
export function paint(
  s: Shared,
  opts: {
    lit: N;
    shade?: N;
    n: N;
    vis?: N;
    ao?: N;
    worldPos: N;
    translucency?: N;
    wrap?: number;
    haze?: boolean;
    form?: number;
    castEdge?: boolean;
    edgeBreak?: N;
  },
): N {
  const { u } = s;
  // edgeBreak moves the terminator with the paint's strokes, so the edge between light and
  // shade is a brushed one, not the clean line of a turned polygon or cylinder.
  const ndlRaw = opts.edgeBreak ? T.dot(opts.n, u.sunDir).add(opts.edgeBreak) : T.dot(opts.n, u.sunDir);
  const wrap = opts.wrap ?? 0;
  const ndl = wrap ? ndlRaw.add(wrap).div(1 + wrap) : ndlRaw;
  const cast = opts.vis && opts.castEdge ? shapeShadow(s, opts.vis, opts.worldPos) : (opts.vis ?? T.float(1));
  const vis = cast.mul(cloudLight(s, opts.worldPos));
  const ao = opts.ao ?? T.float(1);
  const light = bands(ndl).mul(vis);
  let shadeCol = (opts.shade ?? opts.lit).mul(u.shadow).mul(T.mix(T.float(0.6), T.float(1), ao));
  if (opts.form) {
    // A form wholly in cast shadow still turns, as a painter shows it: planes facing the
    // sky stay lighter and planes facing the ground fall darker (up x1+0.8f, down x1-1.2f).
    shadeCol = shadeCol.mul(T.float(1).add(T.float(opts.form).mul(opts.n.y.mul(0.5).add(0.5).sub(0.6)).mul(2)));
  }
  const litCol = opts.lit.mul(u.sun);
  let col = T.mix(shadeCol, litCol, light);
  if (opts.translucency) {
    const toCam = T.normalize(T.cameraPosition.sub(opts.worldPos));
    const back = T.pow(T.max(T.dot(toCam, u.sunDir.negate()), 0), 3.0);
    col = col.add(opts.lit.mul(u.sun).mul(back.mul(opts.translucency).mul(vis)));
  }
  if (opts.haze === false) return col;
  return applyHaze(s, col, opts.worldPos);
}

export function applyHaze(s: Shared, color: N, worldPos: N): N {
  const { u } = s;
  const d = T.length(worldPos.sub(T.cameraPosition));
  const k = T.float(1).sub(T.exp(d.div(u.hazeDistance).negate()));
  // Distance cools and lightens toward the horizon colour, as in aerial perspective.
  return T.mix(color, u.haze, k.mul(0.92));
}

export type SurfaceSpec = {
  name: string;
  /** World-space vertex position (the mesh keeps an identity matrix). */
  position?: N;
  lit: N;
  shade?: N;
  /** World-space normal used for the light. */
  n: N;
  vis?: N;
  ao?: N;
  translucency?: N;
  wrap?: number;
  haze?: boolean;
  /** How strongly the shade side shows the form's turn toward the sky (0 to 0.5). */
  form?: number;
  /** The control's flat base colour (no brush texture); defaults to lit. */
  base?: N;
  /** Supply n to the control's PBR lighting too (cards and bent normals). */
  plainNormal?: boolean;
  opacity?: N;
  alphaTest?: number;
  side?: THREE.Side;
  /** How much the brush should spare this surface's detail (0 to 1), written to the scene's detail mask. */
  detail?: N;
  /** Ground receivers: give the cast shadow a painted edge (shapeShadow). */
  castEdge?: boolean;
  /** An offset to n·L that breaks the terminator with the strokes (about ±0.2). */
  edgeBreak?: N;
};

/**
 * One material for a surface, painterly or plain. The painterly path is unlit three.js
 * with the light computed by paint(); the control (painterly=0) is the same geometry and
 * base colour on a standard PBR material lit by the scene's sun and hemisphere lights.
 */
export function makeSurface(s: Shared, spec: SurfaceSpec): THREE.NodeMaterial {
  let m: THREE.NodeMaterial;
  if (s.painterly) {
    const b = new THREE.MeshBasicNodeMaterial();
    b.colorNode = paint(s, { ...spec, worldPos: T.positionWorld });
    m = b;
  } else {
    const st = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
    st.colorNode = spec.base ?? spec.lit;
    if (spec.plainNormal) st.normalNode = T.normalize(T.cameraViewMatrix.mul(T.vec4(spec.n, 0)).xyz);
    m = st;
  }
  if (spec.position) m.positionNode = spec.position;
  if (spec.opacity) {
    m.opacityNode = spec.opacity;
    m.alphaTest = spec.alphaTest ?? 0.4;
    // The control is stock three.js: a hard alpha test, so it writes alpha 1 like any opaque
    // material (three's WebGL canvas always has alpha, and soft coverage edges would show the page).
    m.alphaToCoverage = s.painterly;
  }
  if (spec.detail && s.painterly) m.mrtNode = T.mrt({ detail: spec.detail });
  m.side = spec.side ?? THREE.FrontSide;
  m.fog = false;
  m.name = spec.name;
  return m;
}

/** Integer-ish hash of a float seed to [0, 1). */
/**
 * The colour a wildflower drift shows from a distance: each patch of about ten metres
 * favours one colour by the same rule as the flower sprites (flowers.ts), mixed 3:2 with
 * the meadow's overall mix. `vertex` reads the noise at level 0 (no derivatives there).
 */
export function driftTint(s: Shared, xz: N, vertex = false): N {
  const pal = s.recipe.flowers;
  const c = (rgb: number[]) => T.vec3(rgb[0], rgb[1], rgb[2]);
  const drift = vertex ? T.textureLevel(s.noise, xz.div(96), 0) : T.texture(s.noise, xz.div(96));
  const patch = T.select(
    drift.g.lessThan(0.532),
    c(pal[0]),
    T.select(drift.g.lessThan(0.663), c(pal[3]), T.select(drift.b.lessThan(0.5), c(pal[1]), c(pal[4]))),
  );
  const mean = c(pal[0]).mul(0.56).add(c(pal[1]).mul(0.14)).add(c(pal[3]).mul(0.2)).add(c(pal[4]).mul(0.1));
  return T.mix(mean, patch, 0.8);
}

export function hash11(x: N): N {
  return T.fract(T.sin(x.mul(127.1).add(311.7)).mul(43758.5453));
}

export function hash21(p: N): N {
  return T.fract(T.sin(T.dot(p, T.vec2(127.1, 311.7))).mul(43758.5453123));
}

/** Rotate a 2D vector by angle a. */
export function rot2(p: N, a: N): N {
  const c = T.cos(a);
  const sn = T.sin(a);
  return T.vec2(p.x.mul(c).sub(p.y.mul(sn)), p.x.mul(sn).add(p.y.mul(c)));
}

/**
 * Pick the cloud field's phase for a seed so the arrival view opens like a composed
 * painting: its near foreground under cloud shadow, its subjects (keepLit) in sun.
 * `time` is the world time the arrival is first shown at.
 */
export function composeCloudShadows(
  sample: (u: number, v: number) => number,
  eye: [number, number],
  look: [number, number],
  keepLit: [number, number][],
  time: number,
): [number, number] {
  const len = Math.hypot(look[0] - eye[0], look[1] - eye[1]) || 1;
  const dir = [(look[0] - eye[0]) / len, (look[1] - eye[1]) / len];
  const side = [-dir[1], dir[0]];
  const fg: [number, number][] = [];
  for (const d of [4, 8, 13]) for (const o of [-6, 0, 6]) fg.push([eye[0] + dir[0] * d + side[0] * o, eye[1] + dir[1] * d + side[1] * o]);
  let best: [number, number] = [0, 0];
  let bestScore = -Infinity;
  const N = 48;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const off: [number, number] = [i / N, j / N];
      let shade = 0;
      for (const p of fg) shade += cloudCoverCPU(sample, off, p[0], p[1], time);
      let lit = 0;
      for (const p of keepLit) lit = Math.max(lit, cloudCoverCPU(sample, off, p[0], p[1], time));
      const score = shade / fg.length - 2 * lit;
      if (score > bestScore) {
        bestScore = score;
        best = off;
      }
    }
  }
  return best;
}
