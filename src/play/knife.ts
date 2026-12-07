// The knife: hold it, draw a cut across the screen, release, and the world tears open along
// the blade onto a flat colour (the other worlds come in Phase 3).
//
// Drawn, the knife aims at an invisible upright plane about 2.5 m ahead of the figure, in
// the direction the camera looks across the ground, centred 1.2 m to its right (over its
// shoulder, so the figure doesn't stand in front of the cut); a soft dab of light on it
// shows where a cut will land. Facing a hill or a wall, the plane comes closer, down to 1 m;
// closer than that the dab flickers and the knife refuses. A stroke is drawn as a
// brushstroke of light, projected onto the plane as it's drawn, and on release smoothed
// into a curve with at most one bend. A long, near-vertical cut becomes a doorway down to
// the ground; anything else a window; a scratch under 0.5 m only flares the dab. The cut
// lands with a 60 ms hit-stop and a small camera kick, and the world tears open along it
// over 0.8 s, its torn lip curling back (the fabric, cloth.ts, shapes the opening; none of
// its threads are drawn, Brandon's call of 6 Dec 2026). One rift at a time: a new cut heals
// the open one, and a rift heals by itself after 20 s or once the figure is 25 m from it,
// zipping shut from both ends.
//
// For Phase 4's sounds the knife emits draw, slash, snap and stitch events (on()).

import * as THREE from "three/webgpu";
import type { Glow, Hole, Lip, Strokes } from "../engine/marks.ts";
import type { Vec3 } from "../world/types.ts";
import { GRID, PATCH, TEAR_S, createFabric, sampleCurve, warmUp as warmFabric, type Fabric, type Shape, type V2 } from "./cloth.ts";
import type { Intent, StrokeEvent } from "./input.ts";
import { SOLID_QUERY, type Physics } from "./physics.ts";

/** The plane's distance ahead of the feet, and the nearest it comes before refusing. */
export const REACH = 2.5;
export const REACH_MIN = 1;
/** The plane's centre sits this far right of the figure, over its shoulder: straight
 *  ahead, the figure (nearer the camera) stands in front of the middle of the plane and
 *  hides what's cut there. */
export const AIM_SIDE = 1.2;
/** The plane stops this short of a wall. */
const WALL_GAP = 0.3;
/** A ray hit facing up more than this (cos 40°) is ground, not a wall. */
const WALKABLE_NY = Math.cos((40 * Math.PI) / 180);
/** The wall rays' heights above the feet. */
const AIM_RAY_UP = [0.5, 1.2, 1.9];
/** Where on the plane strokes can land: u either side of centre, v above the ground. */
const U_MAX = 2.2;
const V_MIN = -0.3;
const V_MAX = 3.6;
/** Cuts: under MIN only shimmer; DOOR_LEN and within DOOR_DEG of vertical make a doorway. */
const MIN_LEN = 0.5;
const DOOR_LEN = 1.8;
const DOOR_DEG = 35;
/** A bend kept only if it's further than this from the chord (metres, or share of it). */
const BEND = 0.12;
/** A window's widest half-width per metre of cut, at least (so a short cut still opens
 *  into more than a slit), and at most. */
const WINDOW_HALF = 0.175;
const WINDOW_HALF_MIN = 0.22;
const WINDOW_HALF_MAX = 0.6;
/** A window fits inside the patch, clear of its fading border. */
const WINDOW_SPAN = 3.0;
/** A doorway: from under the ground (so it's open right down to it) to between these. */
const DOOR_SINK = 0.45;
const DOOR_TOP: [number, number] = [2.3, 3.1];
const DOOR_HALF = 0.5;
/** The hit-stop and the camera's kick after it. */
export const HIT_STOP = 0.06;
const KICK = 0.03;
const KICK_S = 0.15;
/** A rift heals by itself after this long, or with the figure this far away. */
export const HEAL_AGE = 20;
export const HEAL_DIST = 25;
/** Seconds a rift stays open behind a crossing before it zips shut (PRD p.10). */
export const BEHIND_S = 4;
/** Cut before the next world is ready, the tear parts only this share of the way, over
 *  WAIT_RAMP seconds, and holds there (a hairline of lip, its hole still under 4 cm) until
 *  the world is ready; then it tears on from there at its own pace. */
const WAIT_OPEN = 0.1;
const WAIT_RAMP = 4;
/** The aim's dab of light: centred this high above the feet, this wide and tall (metres),
 *  this strong. */
const AIM_HEIGHT = 1.3;
const GLOW_W = 2.0;
const GLOW_H = 2.4;
const GLOW_ALPHA = 0.3;
const PULSE_S = 0.5;
/** How long the landed slash's line takes to fade once the hit-stop lets go. */
const SCAR_S = 0.25;
/** The stroke and the slash are drawn this far toward the camera along its rays (so they
 *  stay where they were drawn on screen), in front of an open rift's curled rim. */
const STROKE_LIFT = 0.35;
/** After a cut the aim steps aside for the rift: gone, then back over AIM_BACK_S from
 *  AIM_AWAY_S, and fainter while a rift is open. */
const AIM_AWAY_S = 1.4;
const AIM_BACK_S = 0.6;
const AIM_OPEN = 0.55;
/** The stroke's width, pixels at a 900-pixel-tall frame, at its widest. */
const PX_STROKE = 3.4;
/** The torn lip's width at its widest (metres), and how strong. */
const LIP_W = 0.09;
const LIP_ALPHA = 0.95;
/** The edge plant's pale square, and how many healed rifts the residue plant keeps. */
const EDGE_ALPHA = 0.8;
const RESIDUE_MAX = 6;

export type RiftKind = "window" | "door";

export type Frame = {
  /** On the ground under the plane's centre. */
  o: Vec3;
  /** Right along the plane, and out of it toward the player (both horizontal, unit). */
  u: [number, number];
  n: [number, number];
  /** How far ahead of the feet. */
  d: number;
};

type Rift = {
  /** The cut that made it (1, 2, ...). */
  id: number;
  fabric: Fabric;
  frame: Frame;
  hole: Hole;
  kind: RiftKind;
  length: number;
  /** Degrees from vertical. */
  angle: number;
  age: number;
  /** The patch's lower-left corner on the plane. */
  u0: number;
  v0: number;
  /** The hole's points as last drawn: plane metres, xyz per point. */
  outline: Float32Array;
  count: number;
  /** The opening's outline as a closed loop, as last drawn: plane metres, u v per point. */
  loop: Float32Array;
  loopN: number;
  /** Seconds left open behind a crossing (Infinity: not behind one). */
  behind: number;
  /** Seconds it has waited for the next world (-1: not waiting). */
  wait: number;
};

/** Planted strips for the Phase 2 gate's judges (src/switches.ts): a cut that draws nothing,
 *  a rift in jittering shards, a rift that fills the patch, a lip that ends in a hard pale
 *  square instead of fading into the paint, and cuts that leave their marks behind. */
export type KnifePlant = "none" | "shards" | "box" | "edge" | "residue" | null;

/** What Phase 4 hangs its sounds on: the knife drawn, a cut landing (a scratch too, as
 *  kind "shimmer"), threads snapping as a rift tears, and the zip's stitches as it heals.
 *  Where (world metres) and how strong (0 to 1). */
export type KnifeEvent = {
  type: "draw" | "slash" | "snap" | "stitch";
  x: number;
  y: number;
  z: number;
  strength: number;
  kind?: RiftKind | "shimmer";
};

export type KnifeDeps = {
  camera: THREE.PerspectiveCamera;
  /** The camera's heading across the ground, atan2(z, x). */
  heading: () => number;
  feet: () => Vec3;
  groundAt: (x: number, z: number) => number;
  physics: () => Physics | null;
  strokes: Strokes;
  lip: Lip;
  glow: Glow;
  holes: [Hole, Hole];
  reduced: boolean;
  /** Pixels per 900 of frame height. */
  pxScale: () => number;
  plant?: KnifePlant;
  /** False while a crossing still needs the open rift (the figure and the camera in
   *  different worlds, or threading it). */
  canStitch?: () => boolean;
  /** Whether the world a rift would show is ready (absent: always). */
  ready?: () => boolean;
};

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export type Knife = ReturnType<typeof createKnife>;

/** A rift as the portal sees it. */
export type RiftView = {
  id: number;
  kind: RiftKind;
  frame: Readonly<Frame>;
  hole: Hole;
  age: number;
  healing: boolean;
  /** Fully open (the tear has run its course). */
  open: boolean;
  /** The hole's points as last drawn (plane metres, xyz each), their count, and its triangles. */
  outline: Float32Array;
  count: number;
  tris: Uint16Array;
  /** The opening's outline as a closed loop (plane metres, u v each) and its point count. */
  loop: Float32Array;
  loopN: number;
  /** Open behind a crossing, for `behind` more seconds (Infinity: not behind one). */
  behind: number;
};

const view = (r: Rift): RiftView => ({
  id: r.id,
  kind: r.kind,
  frame: r.frame,
  hole: r.hole,
  age: r.age,
  healing: r.fabric.healing,
  open: r.fabric.t >= TEAR_S,
  outline: r.outline,
  count: r.count,
  tris: r.fabric.holeIndex,
  loop: r.loop,
  loopN: r.loopN,
  behind: r.behind,
});

export function createKnife(d: KnifeDeps) {
  let drawnW = 0;
  let drawn = false;
  let refused = false;
  let frame: Frame | null = null;
  /** The stroke being drawn, on the plane (frozen while it's drawn). */
  let stroking = false;
  let strokeFrame: Frame | null = null;
  let stroke: V2[] = [];
  let pulse = Infinity;
  let hitStop = 0;
  /** The landed slash, held bright through the hit-stop and fading as the lattice spreads. */
  let scar: { f: Frame; pts: V2[] } | null = null;
  let scarT = 0;
  let kickT = Infinity;
  let kickDir: [number, number] = [0, 0];
  let slash = Infinity;
  /** Seconds since the last cut landed. */
  let sinceCut = Infinity;
  let active: Rift | null = null;
  let healing: Rift | null = null;
  let cuts = 0;
  let lastMs = 0;
  let time = 0;
  /** The last cut asked for, as the knife saw it (for the hook). */
  let last: { kind: RiftKind | "shimmer" | "refused"; length: number; angle: number } | null = null;
  const kick = new THREE.Vector3();
  const ray = new THREE.Vector3();
  const holeBuf = new Float32Array(GRID * GRID * 3);
  const lipBuf = new Float32Array(GRID * GRID * 6);
  const tallyBuf = new Float32Array(6);
  const glowAxes = [new THREE.Vector3(), new THREE.Vector3(0, 1, 0), new THREE.Vector3()];
  const glowBasis = new THREE.Matrix4();
  /** The residue plant's leftovers: every landed slash, and healed rifts. */
  const residueSlashes: { f: Frame; pts: V2[] }[] = [];
  const residueRifts: Rift[] = [];
  const listeners: ((e: KnifeEvent) => void)[] = [];
  /** Events allocate only once something listens. */
  const emit = (type: KnifeEvent["type"], f: Frame, u: number, v: number, w: number, strength: number, kind?: KnifeEvent["kind"]) => {
    if (!listeners.length) return;
    const e: KnifeEvent = { type, x: f.o[0] + f.u[0] * u + f.n[0] * w, y: f.o[1] + v, z: f.o[2] + f.u[1] * u + f.n[1] * w, strength, kind };
    for (const l of listeners) l(e);
  };
  const result = { changed: false, held: false };

  const toWorld = (f: Frame, u: number, v: number, w: number, out: Float32Array, o: number) => {
    out[o] = f.o[0] + f.u[0] * u + f.n[0] * w;
    out[o + 1] = f.o[1] + v;
    out[o + 2] = f.o[2] + f.u[1] * u + f.n[1] * w;
  };

  // The knife's every-frame work allocates nothing (a frame that allocates is one a
  // garbage collection can land in): these are reused, and a frame is copied only where
  // it's kept (a stroke's, a rift's).
  const live: Frame = { o: [0, 0, 0], u: [0, 0], n: [0, 0], d: 0 };
  const keep = (f: Frame): Frame => ({ o: [f.o[0], f.o[1], f.o[2]], u: [f.u[0], f.u[1]], n: [f.n[0], f.n[1]], d: f.d });
  /** One stroke segment for strokes.add: a, b, opacity, width. */
  const p8 = new Float32Array(8);
  const rayOrigin = { x: 0, y: 0, z: 0 };
  const rayDir = { x: 0, y: 0, z: 0 };
  let wallRay: InstanceType<Physics["R"]["Ray"]> | null = null;
  /** The last wall casts: what they were cast from, and what they found. */
  let wallPh: Physics | null = null;
  let wallX = NaN;
  let wallY = NaN;
  let wallZ = NaN;
  let wallH = NaN;
  let wallDist = REACH;

  /** How far ahead the plane can stand: REACH, or short of a wall. The world's solids
   *  don't move, so the rays are cast again only once the figure has moved or turned. */
  const wallAhead = (ph: Physics, feet: Vec3, h: number, fx: number, fz: number) => {
    if (ph === wallPh && feet[0] === wallX && feet[1] === wallY && feet[2] === wallZ && h === wallH) return wallDist;
    if (!wallRay || ph !== wallPh) wallRay = new ph.R.Ray(rayOrigin, rayDir);
    wallPh = ph;
    wallX = feet[0];
    wallY = feet[1];
    wallZ = feet[2];
    wallH = h;
    let dist = REACH;
    // Straight ahead, and from the feet toward the plane's centre (a wall there is in the
    // way too), counting how far ahead each hit is.
    const len = Math.hypot(REACH, AIM_SIDE);
    for (let k = 0; k < 2; k++) {
      const ahead = k === 0 ? 1 : REACH / len;
      rayDir.x = k === 0 ? fx : (fx * REACH - fz * AIM_SIDE) / len;
      rayDir.y = 0;
      rayDir.z = k === 0 ? fz : (fz * REACH + fx * AIM_SIDE) / len;
      for (let j = 0; j < AIM_RAY_UP.length; j++) {
        rayOrigin.x = feet[0];
        rayOrigin.y = feet[1] + AIM_RAY_UP[j];
        rayOrigin.z = feet[2];
        wallRay.origin = rayOrigin;
        wallRay.dir = rayDir;
        const hit = ph.world.castRayAndGetNormal(wallRay, (REACH + WALL_GAP) / ahead, true, undefined, SOLID_QUERY);
        // Ground you could walk up isn't a wall: facing uphill, the low ray meets the slope.
        if (hit && hit.normal.y < WALKABLE_NY) dist = Math.min(dist, hit.timeOfImpact * ahead - WALL_GAP);
      }
    }
    wallDist = dist;
    return dist;
  };

  /** The plane in front of the figure now: square to the camera's heading, pulled in short
   *  of anything solid. Written into one reused frame; keep() it to hold on to it. */
  const aim = (): Frame => {
    const h = d.heading();
    const fx = Math.cos(h);
    const fz = Math.sin(h);
    const feet = d.feet();
    const rx = -fz;
    const rz = fx;
    const ph = d.physics();
    const dist = ph ? wallAhead(ph, feet, h, fx, fz) : REACH;
    // A refused plane still shows, just ahead of the figure.
    const at = Math.max(0.5, dist);
    const ox = feet[0] + fx * at + rx * AIM_SIDE;
    const oz = feet[2] + fz * at + rz * AIM_SIDE;
    live.o[0] = ox;
    live.o[1] = d.groundAt(ox, oz);
    live.o[2] = oz;
    live.u[0] = -fz;
    live.u[1] = fx;
    live.n[0] = -fx;
    live.n[1] = -fz;
    live.d = dist;
    return live;
  };

  /** A screen point (NDC) on the plane, or null if the ray misses it. */
  const project = (f: Frame, x: number, y: number): V2 | null => {
    const cam = d.camera;
    cam.updateMatrixWorld();
    ray.set(x, y, 0.5).unproject(cam).sub(cam.position);
    const c = cam.position;
    const denom = ray.x * f.n[0] + ray.z * f.n[1];
    if (denom > -1e-5) return null;
    const t = ((f.o[0] - c.x) * f.n[0] + (f.o[2] - c.z) * f.n[1]) / denom;
    if (t <= 0) return null;
    const px = c.x + ray.x * t;
    const py = c.y + ray.y * t;
    const pz = c.z + ray.z * t;
    const u = (px - f.o[0]) * f.u[0] + (pz - f.o[2]) * f.u[1];
    const v = py - f.o[1];
    return [Math.max(-U_MAX, Math.min(U_MAX, u)), Math.max(V_MIN, Math.min(V_MAX, v))];
  };

  /** A point on the plane (u, v) to the screen (NDC), for the test hook. */
  const toScreen = (u: number, v: number): [number, number] | null => {
    const f = frame ?? aim();
    const p = new Float32Array(3);
    toWorld(f, u, v, 0, p, 0);
    const cam = d.camera;
    cam.updateMatrixWorld();
    const s = new THREE.Vector3(p[0], p[1], p[2]).project(cam);
    return s.z < 1 ? [s.x, s.y] : null;
  };

  /** The stroke smoothed to a curve with at most one bend: a straight chord, or a
   *  quadratic Bézier through the point furthest from it. */
  const smoothStroke = (pts: V2[]) => {
    const a = pts[0];
    const b = pts[pts.length - 1];
    const cu = b[0] - a[0];
    const cv = b[1] - a[1];
    const chord = Math.hypot(cu, cv);
    let far = 0;
    let fp: V2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (chord > 1e-6) {
      for (const p of pts) {
        const dev = Math.abs((p[0] - a[0]) * cv - (p[1] - a[1]) * cu) / chord;
        if (dev > far) {
          far = dev;
          fp = p;
        }
      }
    }
    const mid: V2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // The control point that puts the curve's middle through the furthest point.
    const c: V2 = far > Math.max(BEND, BEND * chord) ? [2 * fp[0] - mid[0], 2 * fp[1] - mid[1]] : mid;
    return { a, b, c };
  };

  /** Lands a cut on frame f: a curve from a through c to b on the plane. */
  const land = (shown: Frame, a: V2, c: V2, b: V2, drawnPts?: V2[]) => {
    const f = keep(shown);
    const probe: Shape = { kind: "window", a, b, c, x0: 0, half: 0 };
    const length = sampleCurve(probe).total;
    const angle = (Math.atan2(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) * 180) / Math.PI;
    if (length < MIN_LEN) {
      pulse = 0;
      last = { kind: "shimmer", length, angle };
      emit("slash", f, (a[0] + 2 * c[0] + b[0]) / 4, (a[1] + 2 * c[1] + b[1]) / 4, 0, Math.min(1, length / 2.5), "shimmer");
      return;
    }
    let shape: Shape;
    let u0: number;
    let v0: number;
    let kind: RiftKind;
    if (length >= DOOR_LEN && angle <= DOOR_DEG) {
      kind = "door";
      const [lo, hi] = a[1] <= b[1] ? [a, b] : [b, a];
      // The ground under the doorway, against the ground under the plane's centre.
      const mu = (lo[0] + hi[0]) / 2;
      const g = d.groundAt(f.o[0] + f.u[0] * mu, f.o[2] + f.u[1] * mu) - f.o[1];
      const bottom = g - DOOR_SINK;
      const top = g + Math.max(DOOR_TOP[0], Math.min(DOOR_TOP[1], hi[1] - g));
      const span = Math.max(1e-3, hi[1] - lo[1]);
      const remap = (v: number) => bottom + ((v - lo[1]) / span) * (top - bottom);
      const A: V2 = [lo[0], bottom];
      const B: V2 = [hi[0], top];
      const C: V2 = [c[0], remap(c[1])];
      const total = sampleCurve({ kind: "door", a: A, b: B, c: C, x0: 0, half: 0 }).total;
      shape = { kind: "door", a: A, b: B, c: C, x0: DOOR_SINK / total, half: DOOR_HALF };
      u0 = (A[0] + B[0]) / 2 - PATCH / 2;
      v0 = bottom - 0.15;
    } else {
      kind = "window";
      let A = a;
      let B = b;
      let C = c;
      // Fit it inside the patch, and above the ground.
      const minU = Math.min(A[0], B[0], C[0]);
      const maxU = Math.max(A[0], B[0], C[0]);
      const minV = Math.min(A[1], B[1], C[1]);
      const maxV = Math.max(A[1], B[1], C[1]);
      const k = Math.min(1, WINDOW_SPAN / Math.max(maxU - minU, maxV - minV, 1e-6));
      const cu = (minU + maxU) / 2;
      const cv = (minV + maxV) / 2;
      const fit = (p: V2): V2 => [cu + (p[0] - cu) * k, cv + (p[1] - cv) * k];
      A = fit(A);
      B = fit(B);
      C = fit(C);
      const len = sampleCurve({ kind: "window", a: A, b: B, c: C, x0: 0, half: 0 }).total;
      const half = Math.min(WINDOW_HALF_MAX, Math.max(WINDOW_HALF_MIN, WINDOW_HALF * len));
      const low = Math.min(A[1], B[1], (A[1] + 2 * C[1] + B[1]) / 4);
      const lift = Math.max(0, 0.1 + half * 0.5 - low);
      A = [A[0], A[1] + lift];
      B = [B[0], B[1] + lift];
      C = [C[0], C[1] + lift];
      shape = { kind: "window", a: A, b: B, c: C, x0: 0, half };
      u0 = cu - PATCH / 2;
      v0 = cv + lift - PATCH / 2;
    }
    // One rift at a time: the open one heals, and one still healing goes at once.
    if (healing) {
      healing.hole.clear();
      if (d.plant === "residue") residueRifts.push(healing);
      healing = null;
    }
    if (active) {
      active.fabric.heal(true);
      healing = active;
    }
    const hole = healing && healing.hole === d.holes[0] ? d.holes[1] : d.holes[0];
    cuts++;
    const fabric = createFabric(shape, u0, v0, { seed: 0x9e37 + cuts * 7919, reduced: d.reduced });
    hole.setIndex(d.plant === "box" ? [0, 1, 2, 0, 2, 3] : fabric.holeIndex);
    active = { id: cuts, fabric, frame: f, hole, kind, length, angle, age: 0, u0, v0, outline: new Float32Array(holeBuf.length), count: 0, loop: new Float32Array(0), loopN: 0, behind: Infinity, wait: d.ready && !d.ready() ? 0 : -1 };
    last = { kind, length, angle };
    hitStop = HIT_STOP;
    scar = { f, pts: drawnPts && drawnPts.length > 1 ? drawnPts : [a, c, b] };
    scarT = 0;
    if (d.plant === "residue") residueSlashes.push(scar);
    emit("slash", f, (a[0] + 2 * c[0] + b[0]) / 4, (a[1] + 2 * c[1] + b[1]) / 4, 0, Math.min(1, length / 2.5), kind);
    slash = 0.06;
    sinceCut = 0;
    kickDir = [-f.n[0], -f.n[1]];
    kickT = d.reduced ? Infinity : 0;
  };

  /** A rift's torn lip: a ribbon from its outline out over the paint, as wide as the cut
   *  is open there (so a shut cut and a finished zip draw nothing). Projected inline
   *  rather than through toWorld: a call that isn't inlined boxes its numbers. */
  const drawLip = (r: Rift) => {
    const lip = d.lip;
    const L = r.fabric.outline(lipBuf);
    if (r.loop.length < L * 2) r.loop = new Float32Array(L * 2);
    for (let k = 0; k < L; k++) {
      r.loop[k * 2] = lipBuf[k * 6];
      r.loop[k * 2 + 1] = lipBuf[k * 6 + 1];
    }
    r.loopN = L;
    const fr = r.frame;
    const ox = fr.o[0];
    const oy = fr.o[1];
    const oz = fr.o[2];
    const ux = fr.u[0];
    const uz = fr.u[1];
    const nx = fr.n[0];
    const nz = fr.n[1];
    const stuck = d.plant === "residue";
    const edge = d.plant === "edge";
    if (!lip.room(2 * L + (edge ? 4 : 0))) return;
    const base = lip.vertices;
    for (let k = 0; k < L; k++) {
      const o = k * 6;
      const u = lipBuf[o];
      const v = lipBuf[o + 1];
      // Back on the fabric's surface: the hole sits 12 mm behind it.
      const w = lipBuf[o + 2] + 0.014;
      const open = stuck ? Math.max(lipBuf[o + 5], 0.9) : lipBuf[o + 5];
      const wd = LIP_W * open;
      const a = Math.min(1, open * 1.6) * LIP_ALPHA;
      const u2 = u + lipBuf[o + 3] * wd;
      const v2 = v + lipBuf[o + 4] * wd;
      lip.vertex(ox + ux * u + nx * w, oy + v, oz + uz * u + nz * w, a, 0);
      lip.vertex(ox + ux * u2 + nx * w, oy + v2, oz + uz * u2 + nz * w, a, 1);
    }
    for (let k = 0; k < L; k++) {
      const i = base + k * 2;
      const j = base + ((k + 1) % L) * 2;
      lip.tri(i, i + 1, j + 1);
      lip.tri(i, j + 1, j);
    }
    if (edge) {
      // The planted fault: the lifted paint fills the whole patch, a pale square with hard
      // edges behind the opening.
      const w = -0.03;
      for (let q = 0; q < 4; q++) {
        const u = r.u0 + (q === 1 || q === 2 ? PATCH : 0);
        const v = r.v0 + (q >= 2 ? PATCH : 0);
        lip.vertex(ox + ux * u + nx * w, oy + v, oz + uz * u + nz * w, EDGE_ALPHA, 0.36);
      }
      const q0 = base + 2 * L;
      lip.tri(q0, q0 + 1, q0 + 2);
      lip.tri(q0, q0 + 2, q0 + 3);
    }
  };

  const drawRift = (r: Rift) => {
    if (d.plant === "none") return;
    const f = r.fabric;
    const fr = r.frame;
    let n = f.hole(holeBuf);
    r.outline.set(holeBuf.subarray(0, n * 3));
    r.count = n;
    if (d.plant === "box") {
      for (let v = 0; v < 4; v++) {
        holeBuf[v * 3] = r.u0 + (v === 1 || v === 2 ? PATCH : 0);
        holeBuf[v * 3 + 1] = r.v0 + (v >= 2 ? PATCH : 0);
        holeBuf[v * 3 + 2] = 0;
      }
      n = 4;
    } else if (d.plant === "shards") {
      for (let v = 0; v < n; v++) {
        holeBuf[v * 3] += (Math.random() - 0.5) * 1.6;
        holeBuf[v * 3 + 1] += (Math.random() - 0.5) * 1.6;
      }
    }
    for (let v = 0; v < n; v++) toWorld(fr, holeBuf[v * 3], holeBuf[v * 3 + 1], holeBuf[v * 3 + 2], holeBuf, v * 3);
    r.hole.setVertices(holeBuf, n);
    drawLip(r);
  };

  /** The aim: the dab of light placed on the plane, faded with the knife. */
  const drawAim = (f: Frame, w: number) => {
    const cv = d.feet()[1] + AIM_HEIGHT - f.o[1];
    const boost = pulse < PULSE_S ? 1 + 1.6 * (1 - pulse / PULSE_S) : 1;
    const flick = refused ? 0.45 + 0.55 * Math.abs(Math.sin(time * 23)) : 1;
    const back = refused ? 1 : smooth(AIM_AWAY_S, AIM_AWAY_S + AIM_BACK_S, sinceCut) * (active ? AIM_OPEN : 1);
    const a0 = Math.min(0.85, GLOW_ALPHA * w * boost * flick * back);
    const g = d.glow;
    // Its dabs drift slowly, except under reduced motion.
    g.set(a0, d.reduced ? 0 : time);
    if (a0 <= 0.004) return;
    const m = g.mesh;
    m.position.set(f.o[0], f.o[1] + cv, f.o[2]);
    glowAxes[0].set(f.u[0], 0, f.u[1]);
    glowAxes[2].set(f.n[0], 0, f.n[1]);
    glowBasis.makeBasis(glowAxes[0], glowAxes[1], glowAxes[2]);
    m.quaternion.setFromRotationMatrix(glowBasis);
    m.scale.set(GLOW_W, GLOW_H, 1);
  };

  /** A brushstroke along pts: it swells from a thin start over its first quarter metre,
   *  and (once landed, `both`) thins again into its end. */
  const drawStroke = (f: Frame, pts: V2[], alpha: number, px: number, both: boolean) => {
    const p = p8;
    const c = d.camera.position;
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    let at = 0;
    for (let i = 1; i < pts.length; i++) {
      const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      const mid = at + seg / 2;
      at += seg;
      const taper = 0.3 + 0.7 * smooth(0, 0.25, mid) * (both ? smooth(0, 0.25, total - mid) : 1);
      toWorld(f, pts[i - 1][0], pts[i - 1][1], 0, p, 0);
      toWorld(f, pts[i][0], pts[i][1], 0, p, 3);
      // Lifted toward the camera.
      for (let o = 0; o <= 3; o += 3) {
        const dx = c.x - p[o];
        const dy = c.y - p[o + 1];
        const dz = c.z - p[o + 2];
        const k = STROKE_LIFT / (Math.sqrt(dx * dx + dy * dy + dz * dz) || 1);
        p[o] += dx * k;
        p[o + 1] += dy * k;
        p[o + 2] += dz * k;
      }
      p[6] = alpha;
      p[7] = PX_STROKE * px * taper;
      d.strokes.add(p);
    }
  };

  const strokeEvents = (events: StrokeEvent[]) => {
    for (const e of events) {
      if (e.kind === "start") {
        stroking = true;
        strokeFrame = frame && keep(frame);
        stroke = [];
      }
      if (!stroking || !strokeFrame) continue;
      if (e.kind === "cancel") {
        stroking = false;
        stroke = [];
        continue;
      }
      const p = project(strokeFrame, e.x, e.y);
      if (p) {
        const q = stroke[stroke.length - 1];
        if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.01) stroke.push(p);
      }
      if (e.kind === "end") {
        stroking = false;
        if (refused || stroke.length < 2) pulse = 0;
        else {
          const s = smoothStroke(stroke);
          land(strokeFrame, s.a, s.c, s.b, stroke);
        }
        if (refused) last = { kind: "refused", length: 0, angle: 0 };
        stroke = [];
      }
    }
  };

  /**
   * One frame. Returns whether anything the knife draws changed, and whether the world
   * should hold still for the hit-stop.
   */
  const update = (dt: number, intent: Intent) => {
    const t0 = performance.now();
    time += dt;
    const wasDrawn = drawn;
    drawn = intent.knife;
    const want = drawn ? 1 : 0;
    const wasW = drawnW;
    drawnW += (want - drawnW) * (1 - Math.exp(-(want > drawnW ? 10 : 7) * dt));
    if (Math.abs(drawnW - want) < 0.002) drawnW = want;
    // The plane follows the figure while nothing's being drawn on it.
    if (drawn || drawnW > 0) {
      if (!stroking) frame = aim();
      refused = frame!.d < REACH_MIN;
    } else {
      refused = false;
      frame = null;
    }
    if (drawn && !wasDrawn && frame) emit("draw", frame, 0, d.feet()[1] + AIM_HEIGHT - frame.o[1], 0, 1);
    if (drawn && frame) {
      strokeEvents(intent.stroke);
      if (intent.quickCut && !stroking) {
        if (refused) {
          pulse = 0;
          last = { kind: "refused", length: 0, angle: 0 };
        } else {
          const cv = d.feet()[1] + AIM_HEIGHT - frame.o[1];
          const [du, dv] = intent.quickCut.dir;
          const h = intent.quickCut.len / 2;
          land(frame, [-du * h, cv - dv * h], [0, cv], [du * h, cv + dv * h]);
        }
      }
    } else if (stroking) {
      stroking = false;
      stroke = [];
    }

    // Time: the hit-stop holds everything, then the kick, the slash's follow-through, and
    // the rifts.
    const held = hitStop > 0;
    const step = held ? 0 : dt;
    if (held) hitStop -= dt;
    else {
      if (slash < 10) slash += dt;
      if (sinceCut < 10) sinceCut += dt;
      if (kickT < KICK_S) kickT += dt;
      if (scar && (scarT += dt) >= SCAR_S) scar = null;
    }
    if (pulse < PULSE_S) pulse += dt;
    kick.set(0, 0, 0);
    if (!held && kickT < KICK_S) {
      const k = KICK * (1 - kickT / KICK_S) ** 2;
      kick.set(kickDir[0] * k, 0, kickDir[1] * k);
    }
    let moving = held || scar !== null || kickT < KICK_S || stroking || pulse < PULSE_S || drawnW !== wasW;
    const feet = d.feet();
    for (let k = 0; k < 2; k++) {
      const r = k === 0 ? active : healing;
      if (!r) continue;
      r.age += step;
      let cap = 1;
      if (r.wait >= 0) {
        if (d.ready?.() !== false) r.wait = -1;
        else {
          r.wait += step;
          cap = WAIT_OPEN * smooth(0, WAIT_RAMP, r.wait);
        }
      }
      r.fabric.update(step, cap);
      moving ||= r.fabric.moving;
      r.fabric.takeTally(tallyBuf);
      if (tallyBuf[0]) emit("snap", r.frame, tallyBuf[1], tallyBuf[2], 0, Math.min(1, tallyBuf[0] / 4));
      if (tallyBuf[3]) emit("stitch", r.frame, tallyBuf[4], tallyBuf[5], 0, Math.min(1, tallyBuf[3] / 6));
    }
    if (active) {
      const dx = feet[0] - active.frame.o[0];
      const dz = feet[2] - active.frame.o[2];
      // Behind a crossing it stays open BEHIND_S; otherwise it heals when left alone long
      // enough or far enough away. Never while a crossing still needs it (canStitch).
      if (active.behind !== Infinity) active.behind = Math.max(0, active.behind - step);
      const due =
        (active.behind !== Infinity ? active.behind <= 0 : active.age >= HEAL_AGE || dx * dx + dz * dz > HEAL_DIST * HEAL_DIST) && d.canStitch?.() !== false;
      if (due) {
        active.fabric.heal();
        if (healing) healing.hole.clear();
        healing = active;
        active = null;
      }
    }
    if (healing?.fabric.done) {
      healing.hole.clear();
      if (d.plant === "residue") {
        residueRifts.push(healing);
        if (residueRifts.length > RESIDUE_MAX) residueRifts.shift();
      }
      healing = null;
    }

    draw();
    // Frames keep coming while the knife is drawn, even under reduced motion where the aim
    // is still: a quick cut lands on a key press, and on the first frame after the page sat
    // idle (the processor wound down) a landing costs several times what it does otherwise.
    if (drawnW > 0.01) moving = true;
    lastMs = performance.now() - t0;
    result.changed = moving;
    result.held = held;
    return result;
  };

  /** Draws the marks: the aim, the stroke, the rifts and their lips, the scar. */
  const draw = () => {
    const px = d.pxScale();
    d.strokes.begin();
    d.lip.begin();
    if (frame && drawnW > 0.01) drawAim(stroking && strokeFrame ? strokeFrame : frame, drawnW);
    else d.glow.set(0, time);
    if (stroking && strokeFrame) drawStroke(strokeFrame, stroke, 0.9, px, false);
    for (const r of residueRifts) drawLip(r);
    if (healing) drawRift(healing);
    if (active) drawRift(active);
    if (d.plant === "residue") for (const r of residueSlashes) if (r !== scar) drawStroke(r.f, r.pts, 1, px, true);
    if (scar && d.plant !== "none") drawStroke(scar.f, scar.pts, d.plant === "residue" ? 1 : 1 - smooth(0, SCAR_S, scarT), px, true);
    d.strokes.end();
    d.lip.end();
  };

  /** The fabric's warm-up (cloth.ts), with each step's rift and an aim drawn too, so their
   *  loops are compiled before the first time the knife is drawn. What they push never
   *  shows: only end() (in update) sets the counts and uploads, and the aim is put out. */
  const WARM_STROKE: V2[] = [
    [0, 1],
    [0.3, 1.4],
    [0.5, 2],
  ];
  const warmUp = () => {
    const f0: Frame = { o: [0, -50, 0], u: [1, 0], n: [0, 1], d: REACH };
    const hole = { setVertices() {}, clear() {} } as unknown as Hole;
    return warmFabric((fabric, shape) => {
      const r: Rift = { id: 0, fabric, frame: f0, hole, kind: shape.kind, length: 1, angle: 0, age: 0, u0: -PATCH / 2, v0: -0.6, outline: holeBuf, count: 0, loop: new Float32Array(0), loopN: 0, behind: Infinity, wait: -1 };
      d.strokes.begin();
      d.lip.begin();
      drawRift(r);
      drawAim(f0, 1);
      drawStroke(f0, WARM_STROKE, 1, 1, true);
      d.strokes.begin();
      d.lip.begin();
      d.glow.set(0, 0);
    });
  };

  return {
    update,
    warmUp,
    /** The camera's kick this frame (world metres), added for the render only. */
    kick,
    /** For the figure: the knife's arm and blade. */
    get motion() {
      return { knife: drawn ? 1 : 0, slash, refused: drawn && refused };
    },
    get cuts() {
      return cuts;
    },
    /** In the hit-stop: the world holds still. */
    get holding() {
      return hitStop > 0;
    },
    get ms() {
      return lastMs;
    },
    toScreen,
    /** The open rift, and the one healing (its hole still showing), for the portal. */
    get open(): RiftView | null {
      return active && view(active);
    },
    get closing(): RiftView | null {
      return healing && view(healing);
    },
    /** Listens for the knife's events (for Phase 4's sounds); returns a function that stops. */
    on(l: (e: KnifeEvent) => void) {
      listeners.push(l);
      return () => {
        const i = listeners.indexOf(l);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    /**
     * Carries the open rift through itself with the figure: its frame mapped into the world
     * the figure is now in (map: a point there; yaw: azimuths add it) and turned to face
     * the side the figure came out on, which mirrors it through its plane: the outline stays
     * where it was, and the lip and the hole's depth come out toward the figure. It stays
     * open BEHIND_S from now (a crossing back restarts it). Returns false if `id` isn't open.
     */
    carry(id: number, map: (p: Vec3) => Vec3, yaw: number) {
      if (!active || active.id !== id) return false;
      const f = active.frame;
      const c = Math.cos(yaw);
      const sn = Math.sin(yaw);
      f.o = map(f.o);
      f.u = [f.u[0] * c - f.u[1] * sn, f.u[0] * sn + f.u[1] * c];
      f.n = [-(f.n[0] * c - f.n[1] * sn), -(f.n[0] * sn + f.n[1] * c)];
      active.behind = BEHIND_S;
      // A rift still healing stays in the world left behind.
      if (healing && healing !== active) {
        healing.hole.clear();
        healing = null;
      }
      draw();
      return true;
    },
    /** Heals the open rift now (the test hook). */
    heal() {
      if (!active) return;
      active.fabric.heal();
      if (healing) healing.hole.clear();
      healing = active;
      active = null;
    },
    state() {
      const r = (x: Rift | null) =>
        x && {
          kind: x.kind,
          length: x.length,
          angle: x.angle,
          age: x.age,
          width: x.fabric.width(),
          healing: x.fabric.healing,
          cut: x.fabric.cut,
          snapped: x.fabric.snapped,
          waiting: x.wait >= 0 ? x.wait : null,
          opened: x.fabric.opened,
        };
      return {
        drawn,
        refused,
        reach: frame?.d ?? null,
        stroking,
        cuts,
        last,
        active: r(active),
        healing: r(healing),
        marks: d.strokes.count + d.lip.vertices,
        ms: lastMs,
        hitStop: hitStop > 0,
      };
    },
  };
}
