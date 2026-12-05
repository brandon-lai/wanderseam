import { atan, atan2, cos, PI, sin, smoothstep, TAU } from "./dmath.ts";
import { EDGE, type CamPose, type Vec3 } from "./types.ts";

// The view scorer. It casts a coarse grid of rays from a candidate camera over the
// generated land and its solid things, and scores the frame the way the PRD's composition
// rules read: foreground framing present, the subject visible (and near a third), the
// horizon in the middle third, light from the side, no bare canvas, no lens inside a rock.
// It picks the arrival view, the idle wide shot, the sit shot and the look test's views;
// in Phase 3 it picks the exit anchor.

export type Scene = {
  height(x: number, z: number): number;
  edge(x: number, z: number): number;
  /** Wildflower density at a point, 0 to 1. */
  flowers(x: number, z: number): number;
  /** Solid things as spheres: cx, cy, cz, r per sphere. */
  spheres: number[];
  sunDir: Vec3;
};

export const DEG = PI / 180;
export const ASPECT = 16 / 9;

/** The follow camera: behind and above the walker, so the figure stands about a tenth of the frame tall. */
export const FOLLOW = { distance: 24, height: 5.6, pitch: -5 * DEG, fov: 40 };

export type Frame = { eye: Vec3; yaw: number; pitch: number; fov: number };

export type Subject = { p: Vec3; r: number; weight: number; /** Wanted on a third (else anywhere in frame). */ thirds: boolean };

export type FrameScore = {
  score: number;
  sky: number;
  horizon: number;
  canvas: number;
  close: number;
  foreground: number;
  subjects: number;
  sun: number;
};

const forward = (yaw: number, pitch: number): Vec3 => [cos(pitch) * cos(yaw), sin(pitch), cos(pitch) * sin(yaw)];

/** Ray against the land and the spheres: distance to the first hit, and what it hit. */
export function cast(scene: Scene, o: Vec3, d: Vec3, tMax = 9000): { t: number; kind: 0 | 1 | 2 } {
  let best = tMax;
  let kind: 0 | 1 | 2 = 0;
  const s = scene.spheres;
  for (let i = 0; i < s.length; i += 4) {
    const ox = o[0] - s[i];
    const oy = o[1] - s[i + 1];
    const oz = o[2] - s[i + 2];
    const b = ox * d[0] + oy * d[1] + oz * d[2];
    const c = ox * ox + oy * oy + oz * oz - s[i + 3] * s[i + 3];
    if (c > 0 && b > 0) continue;
    const disc = b * b - c;
    if (disc < 0) continue;
    const t = -b - Math.sqrt(disc);
    const tt = t > 0 ? t : 0;
    if (tt < best) {
      best = tt;
      kind = 2;
    }
  }
  let t = 0.3;
  let prev = 0;
  while (t < best) {
    const x = o[0] + d[0] * t;
    const y = o[1] + d[1] * t;
    const z = o[2] + d[2] * t;
    if (y > 1400 && d[1] >= 0) break;
    if (y < scene.height(x, z)) {
      let lo = prev;
      let hi = t;
      for (let k = 0; k < 6; k++) {
        const m = (lo + hi) / 2;
        if (o[1] + d[1] * m < scene.height(o[0] + d[0] * m, o[2] + d[2] * m)) hi = m;
        else lo = m;
      }
      return { t: hi, kind: 1 };
    }
    prev = t;
    t += t < 6 ? 0.35 : t * 0.06;
  }
  return { t: best, kind };
}

/** Where a world point lands in the frame: u across, v down, both 0 to 1, and its depth. */
export function project(f: Frame, p: Vec3): { u: number; v: number; z: number } {
  const fw = forward(f.yaw, f.pitch);
  const right: Vec3 = [-sin(f.yaw), 0, cos(f.yaw)];
  const up: Vec3 = [right[1] * fw[2] - right[2] * fw[1], right[2] * fw[0] - right[0] * fw[2], right[0] * fw[1] - right[1] * fw[0]];
  const q: Vec3 = [p[0] - f.eye[0], p[1] - f.eye[1], p[2] - f.eye[2]];
  const z = q[0] * fw[0] + q[1] * fw[1] + q[2] * fw[2];
  const x = q[0] * right[0] + q[1] * right[1] + q[2] * right[2];
  const y = q[0] * up[0] + q[1] * up[1] + q[2] * up[2];
  const th = tanHalf(f.fov);
  const tw = th * ASPECT;
  return { u: 0.5 + (x / z / tw) * 0.5, v: 0.5 - (y / z / th) * 0.5, z };
}

const tanCache = new Map<number, number>();
/** tan(fov/2) for a vertical field of view in degrees, as sin/cos (dmath has no tan). */
export function tanHalf(fovDeg: number): number {
  let t = tanCache.get(fovDeg);
  if (t === undefined) {
    const a = (fovDeg * DEG) / 2;
    t = sin(a) / cos(a);
    tanCache.set(fovDeg, t);
  }
  return t;
}

export function scoreFrame(scene: Scene, f: Frame, subjects: Subject[], cols = 12, rows = 7, figure?: Vec3): FrameScore {
  const fw = forward(f.yaw, f.pitch);
  const right: Vec3 = [-sin(f.yaw), 0, cos(f.yaw)];
  const up: Vec3 = [right[1] * fw[2] - right[2] * fw[1], right[2] * fw[0] - right[0] * fw[2], right[0] * fw[1] - right[1] * fw[0]];
  const th = tanHalf(f.fov);
  const tw = th * ASPECT;
  let sky = 0;
  let canvas = 0;
  let close = 0;
  let fore = 0;
  let inThird = 0;
  const firstHit = new Array<number>(cols).fill(rows);
  for (let r = 0; r < rows; r++) {
    const v = (r + 0.5) / rows;
    const y = (1 - 2 * v) * th;
    for (let c = 0; c < cols; c++) {
      const u = (c + 0.5) / cols;
      const x = (2 * u - 1) * tw;
      const d: Vec3 = [fw[0] + x * right[0] + y * up[0], fw[1] + x * right[1] + y * up[1], fw[2] + x * right[2] + y * up[2]];
      const l = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
      d[0] /= l;
      d[1] /= l;
      d[2] /= l;
      const hit = cast(scene, f.eye, d);
      if (hit.kind === 0) {
        sky++;
        continue;
      }
      if (firstHit[c] === rows) firstHit[c] = r;
      const hx = f.eye[0] + d[0] * hit.t;
      const hz = f.eye[2] + d[2] * hit.t;
      if (hit.kind === 1) {
        const e = scene.edge(hx, hz);
        if (e > 568 && e < 660) canvas++;
      }
      const central = u > 0.2 && u < 0.8 && v > 0.15 && v < 0.85;
      if (central && hit.t < 2.5) close++;
      if (v > 0.66 && hit.t < 25 && (hit.kind === 2 || scene.flowers(hx, hz) > 0.35)) fore++;
    }
  }
  for (let c = 0; c < cols; c++) {
    const v = firstHit[c] / rows;
    if (v > 1 / 3 - 0.5 / rows && v < 2 / 3 + 0.5 / rows) inThird++;
  }
  const n = cols * rows;
  const skyShare = sky / n;
  const horizon = inThird / cols;
  // Subjects: in frame, not hidden, near a third.
  let subj = 0;
  for (const s of subjects) {
    const p = project(f, s.p);
    if (p.z <= 0 || p.u < 0.06 || p.u > 0.94 || p.v < 0.06 || p.v > 0.94) continue;
    const dx = s.p[0] - f.eye[0];
    const dy = s.p[1] - f.eye[1];
    const dz = s.p[2] - f.eye[2];
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const hit = cast(scene, f.eye, [dx / dist, dy / dist, dz / dist], dist);
    if (hit.t < dist - s.r) continue;
    const third = s.thirds ? 1 - Math.min(1, Math.min(Math.abs(p.u - 1 / 3), Math.abs(p.u - 2 / 3)) / 0.2) : 1;
    subj += s.weight * (0.5 + 0.5 * third);
  }
  if (figure) {
    // The walker must be in frame and seen: a hidden or cut-off figure sinks the frame.
    const p = project(f, figure);
    const dx = figure[0] - f.eye[0];
    const dy = figure[1] - f.eye[1];
    const dz = figure[2] - f.eye[2];
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const hit = p.z > 0 ? cast(scene, f.eye, [dx / dist, dy / dist, dz / dist], dist) : { t: 0 };
    if (p.z <= 0 || p.u < 0.08 || p.u > 0.92 || p.v < 0.1 || p.v > 0.92 || hit.t < dist - 0.6) subj -= 6;
  }
  // Light from the side: 70 to 150 degrees between the view and the sun.
  const sunAz = atan2(scene.sunDir[2], scene.sunDir[0]);
  let off = Math.abs(f.yaw - sunAz) % TAU;
  if (off > PI) off = TAU - off;
  const offDeg = off / DEG;
  const sun = smoothstep(40, 70, offDeg) * (1 - smoothstep(150, 175, offDeg));
  const foreground = Math.min(1, fore / 3);
  // Bare canvas only shows to a viewer near the edge (EDGE.unpaint).
  const unpaint = smoothstep(EDGE.unpaint[0], EDGE.unpaint[1], scene.edge(f.eye[0], f.eye[2]));
  const score =
    2 * horizon +
    2 * subj +
    0.6 * foreground +
    0.5 * sun -
    5 * unpaint * (canvas / n) -
    2 * Math.max(0, skyShare - 0.55) -
    2 * Math.max(0, 0.15 - skyShare) -
    10 * (close / n);
  return { score, sky: skyShare, horizon, canvas: canvas / n, close: close / n, foreground, subjects: subj, sun };
}

/** Yaw and pitch that put a point at (u, v) in the frame from `eye`. */
export function aimAt(eye: Vec3, p: Vec3, u: number, v: number, fov: number): { yaw: number; pitch: number } {
  const th = tanHalf(fov);
  const dx = p[0] - eye[0];
  const dz = p[2] - eye[2];
  const bearing = atan2(dz, dx);
  const elev = atan2(p[1] - eye[1], Math.sqrt(dx * dx + dz * dz));
  return { yaw: bearing - atan((2 * u - 1) * th * ASPECT), pitch: elev - atan((1 - 2 * v) * th) };
}

export function toPose(f: Frame, score: number): CamPose {
  const d = forward(f.yaw, f.pitch);
  return { eye: f.eye, target: [f.eye[0] + d[0] * 10, f.eye[1] + d[1] * 10, f.eye[2] + d[2] * 10], fov: f.fov, score };
}

/** The follow camera's frame for a walker at `fig` heading `heading`, kept above the ground. */
export function followFrame(scene: Scene, fig: Vec3, heading: number, distance = FOLLOW.distance): Frame {
  const k = distance / FOLLOW.distance;
  const eye: Vec3 = [fig[0] - cos(heading) * distance, fig[1] + FOLLOW.height * k, fig[2] - sin(heading) * distance];
  const ground = scene.height(eye[0], eye[2]) + 1.2;
  if (eye[1] < ground) eye[1] = ground;
  return { eye, yaw: heading, pitch: FOLLOW.pitch, fov: FOLLOW.fov };
}
