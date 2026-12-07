import * as THREE from "three/webgpu";
import type { Ground } from "../world/client.ts";
import { EDGE, type World } from "../world/types.ts";
import type { Intent } from "./input.ts";
import { CAMERA_QUERY, MAX_CLIMB_DEG, type Physics } from "./physics.ts";
import { EL_DEFAULT, FIGURE_HEIGHT, type Rig } from "./rig.ts";
import { RIFT_CHECKS, createRiftChecks, type RiftCheckName, type RiftFrame } from "./riftchecks.ts";
import { STEP, type WalkState } from "./walker.ts";

// The Phase 1 gate's automated checks (docs/gates/phase-1-preregistration.md), run inside
// the page on every physics step and every drawn frame while window.__ws.play.checks is
// on. Off, they cost nothing. Each check counts its failures and keeps the first few
// with what was happening, so a report says where to look.

const DEG = Math.PI / 180;
/** Feet may sit this far under the bilinear ground (the collider is triangles over 1.25 m). */
const FALL_TOLERANCE = 0.1;
/** Held input this long without ever getting STUCK_MOVE metres from where it started is stuck. */
const STUCK_S = 3;
const STUCK_MOVE = 0.3;
/** The climb check's window, and its allowance over tan 35° of the distance walked. */
const CLIMB_S = 1;
const CLIMB_SLACK = 0.15;
/** A slide off steep ground is gentle: never faster down than this (the walker's cap is 2.4). */
const SLIDE_LIMIT = 2.45;
/** A hop taints the climb check for this long after it leaves the ground. */
const HOP_TAINT_S = 1.2;
const KEEP_FIRST = 20;
const KEEP_EACH = 5;

export type CheckName =
  | "nan"
  | "fallThrough"
  | "pastEdge"
  | "stuck"
  | "slopeStand"
  | "slopeTerrain"
  | "slopeClimb"
  | "slopeSlide"
  | "cameraInSolid"
  | "cameraInCanopy"
  | "cameraUnderGround"
  | "figureShare"
  | RiftCheckName;

export type CheckDeps = {
  /** The figure's world (a crossing changes it before the camera's). */
  ground: () => Ground;
  /** The camera's world: its land, tree and colliders. */
  camWorld: () => World;
  camGround: () => Ground;
  camera: THREE.PerspectiveCamera;
  rig: Rig;
  physics: () => Physics | null;
  /** The figure's feet as shown (its root), and whether it's seated. */
  figure: () => { root: [number, number, number]; sitting: boolean; speed: number; grounded: boolean };
  /** The allowed figure share band while walking (fraction of the frame's height); start() can replace it. */
  shareBand: [number, number];
  /** What the frame showed of rifts and worlds (Phase 3 checks, riftchecks.ts). */
  rifts?: () => RiftFrame;
  /** Under reduced motion, the painting is dipped to bare canvas for a cut (nothing shows). */
  hidden?: () => boolean;
  /** Leaning into a window: walking into its pane stops the figure on purpose (not stuck). */
  leaning?: () => boolean;
};

export type Failure = { check: CheckName; t: number; detail: Record<string, unknown> };

export function createChecks(d: CheckDeps) {
  let band: [number, number] = [d.shareBand[0], d.shareBand[1]];
  const N_STUCK = Math.round(STUCK_S / STEP);
  const N_CLIMB = Math.round(CLIMB_S / STEP);
  const RING = Math.max(N_STUCK, N_CLIMB) + 1;
  // Per-step ring: feet, path length so far, and flags.
  const HELD = 1;
  const HOPPED = 2;
  const SEATED = 4;
  const MOVED_BY_HAND = 8;
  const GROUNDED = 16;
  const fx = new Float64Array(RING);
  const fy = new Float64Array(RING);
  const fz = new Float64Array(RING);
  const path = new Float64Array(RING);
  const flags = new Uint8Array(RING);
  let n = 0;
  let on = false;
  let t0 = 0;
  let steps = 0;
  let frames = 0;
  let stuckNow = false;
  let teleported = false;
  let maxEdge = 0;
  let maxGroundDeg = 0;
  let maxTerrainDeg = 0;
  let maxClimbExcess = -Infinity;
  let minSlideVy = 0;
  let minEyeClear = Infinity;
  let minNearClear = Infinity;
  const counts = {} as Record<CheckName, number>;
  const first: Failure[] = [];
  /** The first few of each check, so one busy check doesn't hide the others. */
  const firstEach = new Map<CheckName, Failure[]>();
  const shares: number[] = [];
  const rift = createRiftChecks((check, detail) => fail(check, detail));
  const reset = () => {
    for (const k of ["nan", "fallThrough", "pastEdge", "stuck", "slopeStand", "slopeTerrain", "slopeClimb", "slopeSlide", "cameraInSolid", "cameraInCanopy", "cameraUnderGround", "figureShare", ...RIFT_CHECKS] as CheckName[]) counts[k] = 0;
    rift.reset();
    first.length = 0;
    firstEach.clear();
    shares.length = 0;
    n = steps = frames = 0;
    stuckNow = false;
    maxEdge = maxGroundDeg = maxTerrainDeg = 0;
    maxClimbExcess = -Infinity;
    minSlideVy = 0;
    minEyeClear = minNearClear = Infinity;
    t0 = performance.now();
  };
  reset();
  const fail = (check: CheckName, detail: Record<string, unknown>) => {
    counts[check]++;
    const f = { check, t: Math.round(performance.now() - t0), detail };
    if (first.length < KEEP_FIRST) first.push(f);
    const each = firstEach.get(check) ?? [];
    if (each.length < KEEP_EACH) firstEach.set(check, [...each, f]);
  };
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const at = (k: number) => (((n - 1 - k) % RING) + RING) % RING; // k steps ago

  /** After every physics step. */
  const step = (w: WalkState, intent: Intent, sitting: boolean) => {
    if (!on) return;
    steps++;
    const [x, y, z] = w.feet;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      fail("nan", { feet: w.feet });
      return;
    }
    const g = d.ground().height(x, z);
    if (y < g - FALL_TOLERANCE) fail("fallThrough", { feet: w.feet.map(r3), ground: r3(g) });
    maxEdge = Math.max(maxEdge, w.edge);
    if (w.edge > EDGE.clamp + 0.5) fail("pastEdge", { feet: w.feet.map(r3), edge: r3(w.edge) });
    // Standing ground is never steeper than 35°: the contact the controller stood on, and
    // the land itself where the feet are on it.
    if (w.grounded && Number.isFinite(w.groundDeg)) {
      maxGroundDeg = Math.max(maxGroundDeg, w.groundDeg);
      if (w.groundDeg > MAX_CLIMB_DEG + 0.5) fail("slopeStand", { feet: w.feet.map(r3), deg: r3(w.groundDeg) });
    }
    if (w.grounded && Math.abs(y - g) < 0.05) {
      const deg = d.ground().slope(x, z);
      maxTerrainDeg = Math.max(maxTerrainDeg, deg);
      if (deg > MAX_CLIMB_DEG + 0.5) fail("slopeTerrain", { feet: w.feet.map(r3), deg: r3(deg) });
    }
    if (w.steep) {
      minSlideVy = Math.min(minSlideVy, w.vy);
      if (w.vy < -SLIDE_LIMIT) fail("slopeSlide", { feet: w.feet.map(r3), vy: r3(w.vy) });
    }

    // The ring.
    const i = n % RING;
    const prev = n > 0 ? at(0) : -1;
    fx[i] = x;
    fy[i] = y;
    fz[i] = z;
    path[i] = prev >= 0 ? path[prev] + Math.hypot(x - fx[prev], z - fz[prev]) : 0;
    flags[i] =
      (!sitting && !d.leaning?.() && Math.hypot(intent.move[0], intent.move[1]) > 0.3 ? HELD : 0) |
      (w.sinceHop < HOP_TAINT_S ? HOPPED : 0) |
      (sitting ? SEATED : 0) |
      (teleported ? MOVED_BY_HAND : 0) |
      (w.grounded ? GROUNDED : 0);
    teleported = false;
    n++;

    // Stuck: input held for STUCK_S without ever getting STUCK_MOVE from where the window
    // starts (walking out and back isn't stuck). One failure per episode, however long it lasts.
    if (n > N_STUCK) {
      const a = at(N_STUCK);
      let all = true;
      let moved = 0;
      for (let k = 0; k <= N_STUCK && all; k++) {
        const j = at(k);
        all = (flags[j] & HELD) !== 0 && (flags[j] & MOVED_BY_HAND) === 0;
        moved = Math.max(moved, Math.hypot(fx[j] - fx[a], fz[j] - fz[a]));
      }
      const stuck = all && moved < STUCK_MOVE;
      if (stuck && !stuckNow) fail("stuck", { feet: w.feet.map(r3), moved: r3(moved), seconds: STUCK_S });
      stuckNow = stuck;
    }
    // Climb: grounded at both ends of a CLIMB_S window with no hop, seat or teleport in it,
    // the rise is at most tan 35° of the distance walked (and a little for the capsule's
    // round foot over lips).
    if (n > N_CLIMB && w.grounded) {
      const a = at(N_CLIMB);
      let clean = (flags[a] & GROUNDED) !== 0;
      for (let k = 0; k <= N_CLIMB && clean; k++) clean = (flags[at(k)] & (HOPPED | SEATED | MOVED_BY_HAND)) === 0;
      if (clean) {
        const rise = y - fy[a];
        const walked = path[at(0)] - path[a];
        const excess = rise - (Math.tan(MAX_CLIMB_DEG * DEG) * walked + CLIMB_SLACK);
        maxClimbExcess = Math.max(maxClimbExcess, excess);
        if (excess > 0) fail("slopeClimb", { feet: w.feet.map(r3), rise: r3(rise), walked: r3(walked) });
      }
    }
  };

  // Scratch for the frame checks.
  const corner = new THREE.Vector3();
  const head = new THREE.Vector3();
  const foot = new THREE.Vector3();
  const NO_TURN = { x: 0, y: 0, z: 0, w: 1 };
  let ball: InstanceType<Physics["R"]["Ball"]> | null = null;
  let ballR = 0;

  /** After every drawn frame. Returns the figure's share of the frame height when it was
   *  measured (walking on the follow camera at its defaults), else NaN. */
  const frame = (): number => {
    if (!on) return NaN;
    frames++;
    const cam = d.camera;
    const ph = d.physics();
    const e = cam.position;
    // The near plane's corners: the camera's volume before anything is drawn. A ball round
    // the eye through them must touch nothing solid, and every corner must be above the land.
    const tanV = Math.tan((cam.fov * DEG) / 2);
    const hh = cam.near * tanV;
    const hw = hh * cam.aspect;
    const rNear = Math.hypot(cam.near, hh, hw);
    if (ph) {
      if (!ball || Math.abs(ballR - rNear) > 1e-4) {
        ball = new ph.R.Ball(rNear);
        ballR = rNear;
      }
      const hit = ph.world.intersectionWithShape({ x: e.x, y: e.y, z: e.z }, NO_TURN, ball, undefined, CAMERA_QUERY);
      if (hit) fail("cameraInSolid", { eye: [r3(e.x), r3(e.y), r3(e.z)], r: r3(rNear), mode: d.rig.mode });
    }
    // The canopy's leaf cards reach the clumps' full radius (the camera's collider is 0.85 of it).
    for (const c of d.camWorld().tree.clumps) {
      const dist = Math.hypot(e.x - c.c[0], e.y - c.c[1], e.z - c.c[2]);
      if (dist < c.r) {
        fail("cameraInCanopy", { eye: [r3(e.x), r3(e.y), r3(e.z)], clump: c.c.map(r3), r: r3(c.r), dist: r3(dist), mode: d.rig.mode });
        break;
      }
    }
    minEyeClear = Math.min(minEyeClear, e.y - d.camGround().height(e.x, e.z));
    let lowest = Infinity;
    const corners: [number, number, number][] = [];
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      corner.set(sx * hw, sy * hh, -cam.near).applyMatrix4(cam.matrixWorld);
      lowest = Math.min(lowest, corner.y - d.camGround().height(corner.x, corner.z));
      corners.push([corner.x, corner.y, corner.z]);
    }
    minNearClear = Math.min(minNearClear, lowest);
    if (lowest < 0) fail("cameraUnderGround", { eye: [r3(e.x), r3(e.y), r3(e.z)], below: r3(lowest), mode: d.rig.mode });
    if (d.rifts) rift.frame(d.rifts(), corners);

    // The figure's height in frame while walking, on the follow camera at its defaults (and
    // on screen: a reduced-motion cut moves the camera while the canvas is bare).
    if (d.hidden?.()) return NaN;
    const f = d.figure();
    const st = d.rig.state();
    const measured =
      !f.sitting && f.grounded && f.speed > 0.5 && st.mode === "follow" && d.rig.door === 0 && !st.blending && st.cleared === 0 && Math.abs(st.zoom - 1) < 0.03 && Math.abs(st.el - EL_DEFAULT) < 0.5 * DEG;
    if (!measured) return NaN;
    foot.set(f.root[0], f.root[1], f.root[2]).project(cam);
    head.set(f.root[0], f.root[1] + FIGURE_HEIGHT, f.root[2]).project(cam);
    const share = (head.y - foot.y) / 2;
    shares.push(share);
    if (!(share >= band[0] && share <= band[1])) fail("figureShare", { share: r3(share), feet: f.root.map(r3), distance: r3(st.distance) });
    return share;
  };

  const pct = (xs: number[], p: number) => {
    if (!xs.length) return NaN;
    const s = xs.slice().sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))];
  };

  return {
    step,
    frame,
    /** The walker was put somewhere: the windows don't count across it. */
    teleported() {
      teleported = true;
      rift.teleported();
    },
    /** The figure crossed into another world: its recent feet are carried there by `map`,
     *  so the windows run on across the crossing. */
    carried(map: (p: [number, number, number]) => [number, number, number]) {
      for (let k = 0; k < Math.min(n, RING); k++) {
        const j = at(k);
        [fx[j], fy[j], fz[j]] = map([fx[j], fy[j], fz[j]]);
      }
    },
    start(shareBand?: [number, number]) {
      if (shareBand) band = [shareBand[0], shareBand[1]];
      reset();
      on = true;
    },
    stop() {
      on = false;
    },
    get on() {
      return on;
    },
    report() {
      const total = Object.values(counts).reduce((a, b) => a + b, 0);
      return {
        on,
        seconds: (performance.now() - t0) / 1000,
        steps,
        frames,
        total,
        counts: { ...counts },
        first: first.slice(),
        firstEach: Object.fromEntries(firstEach),
        extremes: {
          maxEdge: r3(maxEdge),
          maxGroundDeg: r3(maxGroundDeg),
          maxTerrainDeg: r3(maxTerrainDeg),
          maxClimbExcess: Number.isFinite(maxClimbExcess) ? r3(maxClimbExcess) : null,
          minSlideVy: r3(minSlideVy),
          minEyeClear: Number.isFinite(minEyeClear) ? r3(minEyeClear) : null,
          minNearClear: Number.isFinite(minNearClear) ? r3(minNearClear) : null,
          ...rift.extremes(),
        },
        share: {
          band,
          n: shares.length,
          min: r3(pct(shares, 0)),
          p1: r3(pct(shares, 1)),
          median: r3(pct(shares, 50)),
          p99: r3(pct(shares, 99)),
          max: r3(pct(shares, 100)),
        },
      };
    },
  };
}

export type Checks = ReturnType<typeof createChecks>;
