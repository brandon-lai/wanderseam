import * as THREE from "three/webgpu";
import * as TSL from "three/tsl";
import type { Recipe, Rgb } from "./recipe";

// Shared painterly lighting, written once in TSL and used by every surface: soft stepped
// diffuse in three bands, cast-shadow visibility, the recipe's coloured shadow multiplied
// into albedo (never grey, never black), a little back-light through thin foliage, and
// aerial haze toward the recipe's horizon colour.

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
  };
  return { recipe, sunDir, u, painterly };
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
  },
): N {
  const { u } = s;
  const ndlRaw = T.dot(opts.n, u.sunDir);
  const wrap = opts.wrap ?? 0;
  const ndl = wrap ? ndlRaw.add(wrap).div(1 + wrap) : ndlRaw;
  const vis = opts.vis ?? T.float(1);
  const ao = opts.ao ?? T.float(1);
  const light = bands(ndl).mul(vis);
  const shadeCol = (opts.shade ?? opts.lit).mul(u.shadow).mul(T.mix(T.float(0.6), T.float(1), ao));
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
  /** The control's flat base colour (no brush texture); defaults to lit. */
  base?: N;
  /** Supply n to the control's PBR lighting too (cards and bent normals). */
  plainNormal?: boolean;
  opacity?: N;
  alphaTest?: number;
  side?: THREE.Side;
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
    m.alphaToCoverage = true;
  }
  m.side = spec.side ?? THREE.FrontSide;
  m.fog = false;
  m.name = spec.name;
  return m;
}

/** Integer-ish hash of a float seed to [0, 1). */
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
