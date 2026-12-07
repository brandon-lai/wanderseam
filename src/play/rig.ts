import * as THREE from "three/webgpu";
import { CAMERA_QUERY, isCanopy, type Physics } from "./physics.ts";
import type { CamPose, Vec3 } from "../world/types.ts";

// The camera: third person, behind and above the walker, with a soft lag. At the default
// zoom the figure stands about a tenth of the frame's height; the mouse or the right stick
// orbits, and the wheel zooms between a close follow and a wide view. Composed shots (the
// arrival, the idle wide shot, the sit shot) come from the view scorer in the world worker;
// the rig drifts into them and eases back to the follow when you move.
//
// It never clips into the land, the tree or the rocks. The follow keeps its distance where
// it can: when a rock, a wall or the rise of the land comes between it and the figure it
// climbs over them, and under the canopy it ducks lower, so you look out from under the
// tree. Where neither clears the view (the trunk, behind a figure with its back to it), it
// swings round the side. Only when none of that works does it close in along the line to
// the figure, and never to within CLOSE_MIN of it past a solid: a wall you run along or the
// rock you stand up from makes it rise at once instead. It keeps a 0.42 m ball around the
// eye clear in every mode, which holds the whole near plane out of everything.

const DEG = Math.PI / 180;

/** The follow camera's vertical field of view at 16:9. A tall frame widens it (fitFov). */
export const BASE_FOV = 40;
/** The walker's height as a share of the frame's at the default zoom. */
export const FRAME_SHARE = 0.1;
export const FIGURE_HEIGHT = 1.74;

/** The narrowest horizontal field of view a frame keeps, in degrees. */
const MIN_HFOV = 28;
/** How far a tall frame may widen its vertical field of view to keep MIN_HFOV. */
const MAX_VFOV = 60;
/** Landscape frames keep the composed field of view; a tall one widens to keep MIN_HFOV across. */
export function fitFov(fov: number, aspect: number): number {
  const keep = (2 * Math.atan(Math.tan((MIN_HFOV / 2) * DEG) / aspect)) / DEG;
  return Math.max(fov, Math.min(keep, MAX_VFOV));
}

/** The aspect the world worker's view scorer composes every shot for (scorer.ts ASPECT). */
const COMPOSED_ASPECT = 16 / 9;
/** A composed shot starts turning toward the figure below this aspect, fully at RECOMPOSE_FULL. */
const RECOMPOSE_FROM = 1.3;
const RECOMPOSE_FULL = 1.0;
const rcFwd = new THREE.Vector3();
const rcTo = new THREE.Vector3();
const rcQ = new THREE.Quaternion();
const Y_UP = new THREE.Vector3(0, 1, 0);

/**
 * A tall frame keeps a composed shot's height and loses most of its width, so a figure the
 * scorer put on a third of 16:9 lands at the edge of a phone held upright, or past it. There
 * the shot turns about its eye until the figure stands as far across the tall frame as it
 * stood across the composed one: landmarks crop before the figure does. Landscape frames
 * (aspect 1.3 and up, so every desktop window) keep the shot exactly as composed.
 */
export function recompose(c: { quat: THREE.Quaternion; eye: THREE.Vector3; fov: number }, figure: THREE.Vector3, composedFov: number, aspect: number) {
  const w = Math.min(1, (RECOMPOSE_FROM - aspect) / (RECOMPOSE_FROM - RECOMPOSE_FULL));
  if (!(w > 0)) return;
  rcFwd.set(0, 0, -1).applyQuaternion(c.quat);
  rcTo.subVectors(figure, c.eye);
  // Yaw about +Y as three counts it: turning (0, 0, -1) by θ gives (-sin θ, 0, -cos θ).
  const off = Math.atan2(-rcTo.x, -rcTo.z) - Math.atan2(-rcFwd.x, -rcFwd.z);
  const a = Math.atan2(Math.sin(off), Math.cos(off));
  if (Math.abs(a) >= Math.PI / 2) return;
  const across = (Math.tan((c.fov / 2) * DEG) * aspect) / (Math.tan((composedFov / 2) * DEG) * COMPOSED_ASPECT);
  const want = Math.atan(Math.tan(a) * across);
  c.quat.premultiply(rcQ.setFromAxisAngle(Y_UP, (a - want) * w));
}

/** What the follow camera turns around: the middle of the figure, above its feet. */
export const PIVOT_Y = 0.87;
/** The eye's elevation seen from the pivot. Below EL_ORBIT_MIN, looking further up tilts
 *  the camera instead of lowering it. */
export const EL_DEFAULT = 11 * DEG;
const EL_ORBIT_MIN = 3 * DEG;
const EL_MIN = -7 * DEG;
const EL_MAX = 52 * DEG;
/** The camera looks this far above the pivot, so the figure sits a little low in the frame
 *  and the land ahead has the room: 11° up and 6° of lift make a 5° look down. */
const LIFT = 6 * DEG;
/** Zoom, as a multiple of the default distance: from about a quarter of the frame's height
 *  (close follow) to a 26th of it (wide view). */
const ZOOM_MIN = Math.log(0.42);
const ZOOM_MAX = Math.log(2.6);
/** The ball kept clear around the eye. The near plane's corners are at most 0.375 m from
 *  the eye (0.3 m near plane, up to 60° of vertical field), so this keeps them all clear. */
export const CLEAR_R = 0.42;
/** Lowest the eye goes above the land within a few metres of it. */
const EYE_FLOOR = 0.7;
/** Elevation changes tried under the canopy, in degrees. Over a solid the camera rises in
 *  RISE_STEP steps to the lowest elevation that clears, plus one step of margin. */
const DUCKS = [-7, -14, -21, -30];
const RISE_STEP = 4 * DEG;
/** The highest a rise goes before a swing round the side is tried: with LIFT and the
 *  margin step on top, 20° still keeps the horizon in a 40° frame. Steeper rises (up to
 *  TILT_MAX) come only when no swing clears either. */
const RISE_CAP = 20 * DEG;
/** Sightlines start this far above the pivot, at the figure's chin (feet + 1.57 m): a low
 *  wall that hides only the legs leaves the head and shoulders in view, and doesn't send the
 *  camera up to look down on the figure (round 1 of the gate, 899f00). */
const SIGHT_Y = 0.7;
/** The rise tried with each swing round the side. */
const SWING_RISE = 8;
const TILT_MIN = 1 * DEG;
const TILT_MAX = 62 * DEG;
/** Nearer the figure than this, closing in along the line would put the eye on its back (a
 *  wall you run along, the rock you stand up from): the camera rises over the solid at once
 *  instead, at the follow's distance if it can, else at this distance. */
const CLOSE_MIN = 6;
/** Yaw swings tried, in degrees either way, when no change of elevation clears the view. */
const SWINGS = [12, 24, 36, 50, 65, 80];
/** After the player turns the camera, how long it stays where they put it before swinging. */
const SWING_HOLD = 1.5;
/** While you walk, the camera's height drifts back to the default this long after you last
 *  tilted it, so a tilt doesn't leave the horizon out of the frame for the rest of the walk. */
const LEVEL_HOLD = 2;
/** Walking slower than this (m/s) leaves the height where you put it. */
const LEVEL_SPEED = 0.5;

/** Lag time constants, seconds. */
const LAG_XZ = 0.16;
const LAG_Y = 0.28;
const ZOOM_LAG = 0.12;
const CLEAR_EASE = 0.35;
const TILT_EASE = 0.6;
const SWING_EASE = 0.3;
const LEVEL_EASE = 1.6;

export type Shot = "arrival" | "wide" | "sit";
export type RigMode = "follow" | Shot;

type Pose = { eye: THREE.Vector3; quat: THREE.Quaternion; fov: number };

export type RigDeps = {
  camera: THREE.PerspectiveCamera;
  /** Land height (the same bilinear heights the collider uses). */
  height: (x: number, z: number) => number;
  reduced: boolean;
  /**
   * Under reduced motion a change of shot is a cut, not a move: the rig hands the switch to
   * this, which dips the painting to bare canvas and back and calls apply() at the bottom.
   */
  cut: (apply: () => void) => void;
  /** Last word on the eye each frame (a rift's plane the camera mustn't pass yet); may move it. */
  guard?: (eye: THREE.Vector3) => void;
  /** How far along a→b an open rift stops the eye's ball, or null (it sweeps as a wall). */
  pane?: (a: THREE.Vector3, b: THREE.Vector3) => number | null;
};

/**
 * The doorway shot, close behind the figure on the doorway's axis, for crossing a rift:
 * where the eye goes (camera's world), the azimuth it looks along, and how far in it is
 * (0: the follow, 1: all the way). `through`: the figure is past the plane, so the follow's
 * sweeps (from the figure, now behind the plane) say nothing; the shot holds on its own.
 * `hold`: the player's look offset stays where it's put (leaning in at a window, looking
 * round what's through it) instead of easing home.
 */
/** `from`: a point in the opening on the eye's side; the eye closes in toward it along the
 *  line to anything solid on the way (a rock beside a doorway), so the shot never puts it in one. */
export type DoorShot = { eye: Vec3; az: number; pitch: number; weight: number; through: boolean; hold?: boolean; from?: Vec3 };
const DOOR_LOOK_YAW = 70 * DEG;
const DOOR_LOOK_PITCH = 35 * DEG;
const DOOR_EASE = 0.15;
/** The doorway shot's weight moves at most this much a second: from the follow's 10-60 m it
 *  is a dolly of at least 0.8 s, never a lurch. */
const DOOR_RATE = 1 / 0.8;
const DOOR_LOOK_BACK = 1.5;
const DOOR_TURN = 0.35;
/** The doorway shot's vertical field of view at 16:9. */
const DOOR_FOV = 55;
/** A turn of "forward" in one frame bigger than this, with the stick held, is a jump (the
 *  doorway shot taking over): the keys and stick keep the way they had until let go. */
const HEAD_JUMP = 0.3;
const STICK_TURN = 25 * DEG;
/** The doorway shot jumping (walking back out of it into it again the other way): the
 *  shot moves across over this long, and a jump is more than DOOR_JUMP m or DOOR_JUMP_AZ. */
const DOOR_SWAP_S = 0.8;
const DOOR_JUMP = 0.3;
const DOOR_JUMP_AZ = 0.5;

const smoother = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10));
const ease = (tau: number, dt: number) => (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau));

export function createRig(d: RigDeps) {
  const { camera } = d;
  let physics: Physics | null = null;
  let mode: RigMode = "arrival";
  // The follow camera's own state.
  let yaw = 0;
  let el = EL_DEFAULT;
  let zoomLog = 0;
  let zoomWant = 0;
  let tilt = 0;
  let tiltWant = 0;
  let tiltCheck = 0;
  let clearCap = Infinity;
  /** The cap was last set by an open rift (released as a spring, at capVel m/s). */
  let paneHeld = false;
  let capVel = 0;
  // A swing round something in the way: the yaw it's heading for, the side it last took,
  // and the hold after the player's own turn.
  let yawWant: number | null = null;
  let swingSide = 1;
  let swingHold = 0;
  let wasBlocked = false;
  /** Seconds since the last look input. */
  let lookIdle = 0;
  const pivot = new THREE.Vector3();
  let pivotSet = false;
  // The composed shot being shown, and a blend from wherever the camera was.
  let shot: Pose | null = null;
  let from: Pose | null = null;
  let blendT = 0;
  let blendDur = 0;
  let pending: (() => void) | null = null;
  const cur: Pose = { eye: camera.position.clone(), quat: camera.quaternion.clone(), fov: camera.fov };
  const last: Pose = { eye: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 0 };
  /** How the last frame kept clear: 0 untouched, 1 tilted or swung, 2 closed in. */
  let cleared = 0;
  let lastDist = 0;
  // The doorway shot: asked for (setDoor), its weight eased, and the look offset the
  // player's mouse or stick turns it by (orientation only: it never swings the eye).
  let door: DoorShot | null = null;
  let doorW = 0;
  let doorYaw = 0;
  let doorPitch = 0;
  const doorEye = new THREE.Vector3();
  const doorFrom = new THREE.Vector3();
  const doorQuat = new THREE.Quaternion();
  const doorEuler = new THREE.Euler(0, 0, 0, "YXZ");
  /** Where the doorway shot was when it jumped, and how far it has moved across since. */
  const swapEye = new THREE.Vector3();
  const swapQuat = new THREE.Quaternion();
  let swapT = Infinity;
  /** Under reduced motion: a cut to or from the doorway shot is under way. */
  let doorCut = false;
  /** Under reduced motion, the shot asked for while a cut to it is under way. */
  let doorNext: DoorShot | null = null;
  // "Forward" for the keys and stick: what jumps of the heading it has kept out (headOff)
  // while held, the heading and stick direction last frame.
  let headOff = 0;
  let headLast: number | null = null;
  let stickLast: number | null = null;

  // Scratch.
  const P = new THREE.Vector3();
  const S = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const xAxis = new THREE.Vector3(1, 0, 0);
  const up = new THREE.Vector3(0, 1, 0);
  const NO_TURN = { x: 0, y: 0, z: 0, w: 1 };
  let ball: InstanceType<Physics["R"]["Ball"]> | null = null;

  const poseFrom = (p: CamPose): Pose => {
    const e = new THREE.Vector3(...p.eye);
    m4.lookAt(e, new THREE.Vector3(...p.target), up);
    return { eye: e, quat: new THREE.Quaternion().setFromRotationMatrix(m4), fov: p.fov };
  };
  const snapshot = (): Pose => ({ eye: cur.eye.clone(), quat: cur.quat.clone(), fov: cur.fov });

  /** Distance at the default zoom that keeps the figure FRAME_SHARE of a frame vfov tall. The
   *  1.011 is the figure's stretch at 6° below the centre of the frame (1/cos² 6°). */
  const baseDistance = (vfov: number) => (FIGURE_HEIGHT * Math.cos(EL_DEFAULT) * 1.011) / (FRAME_SHARE * 2 * Math.tan((vfov * DEG) / 2));

  /** Highest land under a small disc around a point: the eye stays above all of it. */
  const groundUnder = (x: number, z: number) => {
    let h = d.height(x, z);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      h = Math.max(h, d.height(x + Math.cos(a) * 1.2, z + Math.sin(a) * 1.2));
    }
    return h;
  };

  const overlaps = (p: THREE.Vector3) =>
    !!physics && !!ball && !!physics.world.intersectionWithShape({ x: p.x, y: p.y, z: p.z }, NO_TURN, ball, undefined, CAMERA_QUERY);

  /** Where sweeps start: the figure's chin, or higher when that is within CLEAR_R of
   *  something (a figure with its back to a wall). */
  const WIDE_MARGIN = 0.4;
  let wideBall: InstanceType<Physics["R"]["Ball"]> | null = null;
  const wideAt = new THREE.Vector3();
  const wideTried = new THREE.Vector3(Infinity, 0, 0);
  let wideClear = false;
  let startAt = -1;
  let updates = 0;
  /** Whether the ball at S is out of everything. */
  let startClear = false;
  const start = () => {
    // The same all update long (the pivot moves only at its top), so found once.
    if (startAt === updates) return S;
    startAt = updates;
    S.copy(P);
    S.y += SIGHT_Y;
    // A wider ball found clear once vouches for the eye's ball anywhere within the margin of
    // it (the colliders never move; a new world's physics clears it), so the test mostly
    // runs a few times a second, not every frame.
    if (wideClear && S.distanceToSquared(wideAt) <= WIDE_MARGIN * WIDE_MARGIN) startClear = true;
    else {
      startClear = !overlaps(S);
      if (startClear && wideBall && S.distanceToSquared(wideTried) > WIDE_MARGIN * WIDE_MARGIN) {
        wideTried.copy(S);
        wideClear = !physics!.world.intersectionWithShape({ x: S.x, y: S.y, z: S.z }, NO_TURN, wideBall, undefined, CAMERA_QUERY);
        if (wideClear) wideAt.copy(S);
      }
    }
    for (let i = 0; i < 3 && !startClear; i++) {
      S.y += 0.9;
      startClear = i < 2 ? !overlaps(S) : false;
    }
    return S;
  };

  /** How far the eye's ball gets from the start toward b before it meets a solid or the canopy. */
  const sweep = (a: THREE.Vector3, b: THREE.Vector3): { dist: number; len: number; canopy: boolean; pane?: boolean } => {
    dir.subVectors(b, a);
    const len = dir.length();
    if (!physics || !ball || len < 1e-4) return { dist: len, len, canopy: false };
    const pd = d.pane?.(a, b) ?? null;
    dir.divideScalar(len);
    const hit = physics.world.castShape({ x: a.x, y: a.y, z: a.z }, NO_TURN, { x: dir.x, y: dir.y, z: dir.z }, ball, 0, len, false, undefined, CAMERA_QUERY);
    if (pd !== null && (!hit || pd < hit.time_of_impact)) return { dist: Math.max(0, pd - 0.03), len, canopy: false, pane: true };
    if (!hit) return { dist: len, len, canopy: false };
    return { dist: Math.max(0, hit.time_of_impact - 0.03), len, canopy: isCanopy(hit.collider) };
  };

  /** The follow camera's eye for an orbit elevation and distance, kept above the land. */
  const followEye = (out: THREE.Vector3, elev: number, dist: number, az = yaw) => {
    const c = Math.cos(elev);
    out.set(P.x - Math.cos(az) * c * dist, P.y + Math.sin(elev) * dist, P.z - Math.sin(az) * c * dist);
    const floor = groundUnder(out.x, out.z) + EYE_FLOOR;
    if (out.y < floor) out.y = floor;
    return out;
  };

  const orbitEl = () => Math.max(EL_ORBIT_MIN, el);

  const clearAt = (elev: number, dist: number, az = yaw) => {
    const sw = sweep(start(), followEye(eye, elev, dist, az));
    return { clear: sw.dist >= sw.len * 0.97, canopy: sw.canopy };
  };

  /** The lowest elevation above `from`, in RISE_STEP steps up to `cap`, from which the eye
   *  at `dist` sees the figure clear, or null. */
  const riseFrom = (from: number, dist: number, cap = TILT_MAX): number | null => {
    for (let e = Math.max(TILT_MIN, from + RISE_STEP); e <= cap + 1e-6; e += RISE_STEP) {
      if (clearAt(Math.min(e, cap), dist).clear) return Math.min(e, cap);
    }
    return null;
  };

  /** Moves the eye straight up out of whatever its ball is in, up to 4 m; false if it can't. */
  const liftOut = (p: THREE.Vector3) => {
    for (let k = 1; k <= 10; k++) {
      eye.set(p.x, p.y + k * 0.4, p.z);
      if (!overlaps(eye)) {
        p.copy(eye);
        return true;
      }
    }
    return false;
  };

  /**
   * Keeps the figure in clear view, ten times a second (and at once when something new is in
   * the way): first by a change of elevation, then by swinging round the side, the nearer
   * side first and the side it last took on a tie, so it doesn't hunt between the two.
   */
  const chooseClear = (dist: number) => {
    if (yawWant !== null) {
      // Swinging: carry on while the yaw it's heading for is still clear.
      if (clearAt(orbitEl() + tiltWant, dist, yawWant).clear) return;
      yawWant = null;
    }
    const s0 = clearAt(orbitEl(), dist);
    if (s0.clear) {
      tiltWant = 0;
      return;
    }
    if (s0.canopy) {
      for (const t of DUCKS) {
        const elev = Math.max(TILT_MIN, Math.min(TILT_MAX, orbitEl() + t * DEG));
        if (clearAt(elev, dist).clear) {
          tiltWant = elev - orbitEl();
          return;
        }
      }
    } else {
      const e = riseFrom(orbitEl(), dist, RISE_CAP);
      if (e !== null) {
        tiltWant = Math.min(TILT_MAX, e + RISE_STEP) - orbitEl();
        return;
      }
    }
    tiltWant = 0;
    if (swingHold <= 0) {
      for (const a of SWINGS) {
        for (const side of [swingSide, -swingSide]) {
          const az = yaw + side * a * DEG;
          for (const t of [0, s0.canopy ? DUCKS[0] : SWING_RISE]) {
            const elev = Math.max(TILT_MIN, Math.min(TILT_MAX, orbitEl() + t * DEG));
            if (clearAt(elev, dist, az).clear) {
              yawWant = az;
              swingSide = side;
              tiltWant = elev - orbitEl();
              return;
            }
          }
        }
      }
    }
    // Nothing round the side clears either (or the player has just turned the camera): the
    // steep rise, looking down on the figure, is the last resort.
    if (!s0.canopy) {
      const e = riseFrom(Math.max(orbitEl(), RISE_CAP), dist);
      if (e !== null) tiltWant = Math.min(TILT_MAX, e + RISE_STEP) - orbitEl();
    }
  };

  return {
    /** Physics arrives after the first frame; until then nothing is swept. */
    setPhysics(p: Physics) {
      physics = p;
      ball = new p.R.Ball(CLEAR_R);
      wideBall = new p.R.Ball(CLEAR_R + WIDE_MARGIN);
      wideClear = false;
      wideTried.set(Infinity, 0, 0);
    },
    /** Opens on a composed shot (the arrival), held until the player does something. */
    open(pose: CamPose, figure: Vec3) {
      mode = "arrival";
      shot = poseFrom(pose);
      from = null;
      pivot.set(...figure);
      pivotSet = true;
      cur.eye.copy(shot.eye);
      cur.quat.copy(shot.quat);
      cur.fov = shot.fov;
    },
    /** Drift (under reduced motion, cut) into a composed shot over `seconds`. */
    toShot(kind: Shot, pose: CamPose, seconds: number) {
      const go = () => {
        mode = kind;
        shot = poseFrom(pose);
        from = d.reduced ? null : snapshot();
        blendT = 0;
        blendDur = seconds;
      };
      if (d.reduced) {
        pending = go;
        d.cut(() => {
          if (pending === go) {
            pending = null;
            go();
          }
        });
      } else go();
    },
    /** Back to the follow camera, from the side of the figure the camera is on now. */
    toFollow(seconds: number) {
      if (mode === "follow" && !pending) return;
      const go = () => {
        yaw = Math.atan2(P.z - cur.eye.z, P.x - cur.eye.x);
        yawWant = null;
        el = EL_DEFAULT;
        tilt = tiltWant = 0;
        clearCap = Infinity;
        mode = "follow";
        shot = null;
        from = d.reduced ? null : snapshot();
        blendT = 0;
        blendDur = seconds;
      };
      if (d.reduced) {
        if (mode === "follow") {
          pending = null;
          return;
        }
        pending = go;
        d.cut(() => {
          if (pending === go) {
            pending = null;
            go();
          }
        });
      } else {
        pending = null;
        go();
      }
    },
    /** The follow camera at once, behind a figure facing `az`, at the default height and zoom
     *  (the test hook's sweep, which stands the walker at points across the world). */
    snap(figure: Vec3, az: number) {
      pending = null;
      shot = null;
      from = null;
      mode = "follow";
      pivot.set(...figure);
      pivotSet = true;
      yaw = az;
      yawWant = null;
      el = EL_DEFAULT;
      zoomLog = zoomWant = 0;
      tilt = tiltWant = 0;
      tiltCheck = 0;
      clearCap = Infinity;
      swingHold = 0;
      wasBlocked = false;
    },
    get mode() {
      return mode;
    },
    /** True while a shot or a return is still blending in. */
    get blending() {
      return !!from && blendT < blendDur;
    },
    /** Which way "forward" is for the keys and the stick: the azimuth, atan2(z, x). */
    heading() {
      if (doorW > 0.5 && door) return door.az + doorYaw;
      if (mode === "follow") return yaw;
      dir.set(0, 0, -1).applyQuaternion(cur.quat);
      return Math.atan2(dir.z, dir.x);
    },
    /**
     * "Forward" for the walk, given the stick (x right, y forward; zero: let go): the heading,
     * except that a jump in it while the stick is held and steady is kept out until let go
     * or turned, so walking on doesn't turn the figure round when the doorway shot takes over.
     */
    moveHeading(stick: [number, number]) {
      const raw = this.heading();
      const held = stick[0] !== 0 || stick[1] !== 0;
      const ang = held ? Math.atan2(stick[1], stick[0]) : null;
      if (!held || stickLast === null || ang === null || Math.abs(Math.atan2(Math.sin(ang - stickLast), Math.cos(ang - stickLast))) > STICK_TURN) headOff = 0;
      else if (headLast !== null) {
        const j = Math.atan2(Math.sin(raw - headLast), Math.cos(raw - headLast));
        if (Math.abs(j) > HEAD_JUMP) headOff -= j;
      }
      if (ang !== null && (stickLast === null || headOff === 0)) stickLast = ang;
      if (!held) stickLast = null;
      headLast = raw;
      return raw + headOff;
    },
    /**
     * One frame. figure: where the figure stands (its feet, or its seat's root); vel: the
     * walker's ground velocity, which swings the follow round after a sideways walk the
     * way a camera on a lead would; look and zoom: the player's input. Returns whether the
     * camera moved.
     */
    update(dt: number, figure: Vec3, vel: [number, number], look: [number, number], zoom: number, aspect: number) {
      // The pivot follows the figure with a soft lag (none under reduced motion).
      if (!pivotSet) {
        pivot.set(...figure);
        pivotSet = true;
      }
      const kx = d.reduced ? 1 : ease(LAG_XZ, dt);
      const ky = d.reduced ? 1 : ease(LAG_Y, dt);
      pivot.x += (figure[0] - pivot.x) * kx;
      pivot.z += (figure[2] - pivot.z) * kx;
      pivot.y += (figure[1] - pivot.y) * ky;
      P.set(pivot.x, pivot.y + PIVOT_Y, pivot.z);
      updates++;

      const vfov = fitFov(BASE_FOV, aspect);
      zoomWant = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoomWant + zoom));
      zoomLog += (zoomWant - zoomLog) * (d.reduced ? 1 : ease(ZOOM_LAG, dt));
      cleared = 0;
      let onSweep = false;
      // The doorway shot's weight follows what's asked, quickly (it's driven by where the
      // figure is, so it moves only as the figure walks).
      const doorWant = door ? door.weight : 0;
      if (d.reduced) {
        // In or out at once, by a cut, from halfway.
        const want = doorWant >= 0.5 ? 1 : 0;
        if (want !== doorW && !doorCut) {
          doorCut = true;
          d.cut(() => {
            doorCut = false;
            if (doorNext) door = doorNext;
            doorNext = null;
            doorW = door && door.weight >= 0.5 ? 1 : 0;
          });
        }
      } else {
        doorW += Math.max(-DOOR_RATE * dt, Math.min(DOOR_RATE * dt, (doorWant - doorW) * ease(DOOR_EASE, dt)));
        if (Math.abs(doorW - doorWant) < 1e-3) doorW = doorWant;
      }
      const inDoor = doorW >= 0.999 && !!door;
      if (doorW > 0) {
        // The look offset: turned by the input, held while it's given, easing home after.
        if (look[0] !== 0 || look[1] !== 0) lookIdle = 0;
        doorYaw = Math.max(-DOOR_LOOK_YAW, Math.min(DOOR_LOOK_YAW, doorYaw + look[0]));
        doorPitch = Math.max(-DOOR_LOOK_PITCH, Math.min(DOOR_LOOK_PITCH, doorPitch + look[1]));
        if (look[0] === 0 && look[1] === 0 && !door?.hold) {
          const k = ease(DOOR_LOOK_BACK, dt);
          doorYaw -= doorYaw * k;
          doorPitch -= doorPitch * k;
        }
        // The follow turns to wait behind the figure the way it goes through, for the ease
        // out; turned and zoomed in gradually, so the blend toward the shot doesn't jump.
        if (door) {
          const dy = Math.atan2(Math.sin(door.az - yaw), Math.cos(door.az - yaw));
          yaw = inDoor ? door.az : yaw + dy * ease(DOOR_TURN, dt);
        }
        zoomWant = 0;
        if (inDoor) zoomLog = 0;
      } else doorYaw = doorPitch = 0;
      if (inDoor) {
        // All the way in: the follow isn't drawn, and its sweeps would start from a figure
        // past the plane, so it isn't run.
        mode = "follow";
        shot = null;
        from = null;
        el = EL_DEFAULT;
        tilt = tiltWant = 0;
        yawWant = null;
        clearCap = Infinity;
      } else if (mode === "follow") {
        if (look[0] !== 0 || look[1] !== 0) {
          swingHold = SWING_HOLD;
          yawWant = null;
          lookIdle = 0;
        } else {
          swingHold = Math.max(0, swingHold - dt);
          lookIdle += dt;
        }
        yaw += look[0];
        el = Math.max(EL_MIN, Math.min(EL_MAX, el - look[1]));
        const speed = Math.hypot(vel[0], vel[1]);
        // Walking levels the camera: its height eases back to the default once you've left it
        // alone for LEVEL_HOLD. Standing still, or under reduced motion, it stays put.
        if (!d.reduced && lookIdle > LEVEL_HOLD && speed > LEVEL_SPEED) {
          el += (EL_DEFAULT - el) * ease(LEVEL_EASE, dt);
          if (Math.abs(el - EL_DEFAULT) < 0.01 * DEG) el = EL_DEFAULT;
        }
        const dist = baseDistance(vfov) * Math.exp(zoomLog);
        // The lead: a sideways walk turns the camera after you, by the angle the step makes
        // at the camera's distance. Walking back toward the camera doesn't.
        const fx = Math.cos(yaw);
        const fz = Math.sin(yaw);
        if (speed > 0.05 && (fx * vel[0] + fz * vel[1]) / speed > -0.3) {
          yaw += ((fx * vel[1] - fz * vel[0]) / Math.max(4, dist * Math.cos(orbitEl()))) * dt;
        }
        tiltCheck -= dt;
        if (tiltCheck <= 0 || look[0] !== 0 || look[1] !== 0) {
          tiltCheck = 0.1;
          chooseClear(dist);
        }
        if (yawWant !== null) {
          yaw += (yawWant - yaw) * (d.reduced ? 1 : ease(SWING_EASE, dt));
          if (Math.abs(yawWant - yaw) < 0.25 * DEG) yawWant = null;
        }
        tilt += (tiltWant - tilt) * (d.reduced ? 1 : ease(TILT_EASE, dt));
        if (Math.abs(tilt) > 0.5 * DEG) cleared = 1;
        let elev = Math.max(TILT_MIN, Math.min(TILT_MAX, orbitEl() + tilt));
        followEye(cur.eye, elev, dist);
        // Close in along the line to the figure when something is still in the way: at once
        // when it appears, easing back out once it's gone. Something new in the way gets a
        // check at once, and while the camera swings round it, it keeps its distance (the
        // eye's ball still never enters anything; see below).
        let s = sweep(start(), cur.eye);
        if (s.dist < s.len * 0.97 && !wasBlocked && yawWant === null) {
          tiltCheck = 0.1;
          chooseClear(dist);
        }
        // A solid close to the figure: rather than close in on its back, rise over it now
        // (the eased tilt is too slow for a wall you run along), at the follow's distance if
        // an elevation clears there, else at CLOSE_MIN. The tilt eases back down once past.
        if (s.dist < s.len * 0.97 && s.dist < CLOSE_MIN && !s.canopy && yawWant === null) {
          let e = riseFrom(elev, dist);
          if (e === null && dist > CLOSE_MIN) e = riseFrom(elev - RISE_STEP, CLOSE_MIN);
          if (e !== null) {
            tilt = e - orbitEl();
            tiltWant = Math.max(tiltWant, tilt);
            cleared = 1;
            elev = e;
            followEye(cur.eye, elev, dist);
            s = sweep(start(), cur.eye);
          }
        }
        const blocked = s.dist < s.len * 0.97;
        wasBlocked = blocked;
        // Unless a swing overrides the sweep below, the eye ends on the swept line no further
        // than the ball got, from a clear start, so it's out of everything already.
        onSweep = yawWant === null && startClear;
        if (yawWant !== null) {
          cleared = 1;
          // An open rift is no solid for the final check to push out of: it still holds.
          const pd = d.pane?.(start(), cur.eye) ?? null;
          s = { dist: pd === null ? s.len : Math.max(0, Math.min(s.len, pd - 0.03)), len: s.len, canopy: false, pane: pd !== null };
        }
        if (s.dist < clearCap || d.reduced) {
          clearCap = s.dist;
          capVel = 0;
          paneHeld = !!s.pane;
        } else if (paneHeld) {
          // Let go by a rift (it stitched, or the line left it): out again from rest, as a
          // spring, since it lets go every crossing and an ease would set off at full speed.
          const w = 1 / CLEAR_EASE;
          capVel += (w * w * (Math.min(s.len, s.dist) - clearCap) - 2 * w * capVel) * dt;
          clearCap += capVel * dt;
        } else clearCap += (Math.min(s.len, s.dist) - clearCap) * ease(CLEAR_EASE, dt);
        if (clearCap < s.len - 1e-3) {
          dir.subVectors(cur.eye, S).normalize();
          cur.eye.copy(S).addScaledVector(dir, clearCap);
          cleared = 2;
        } else {
          clearCap = s.len;
          paneHeld = false;
        }
        // Look at the pivot, lifted; looking up past the orbit's lowest tilts further.
        m4.lookAt(cur.eye, P, up);
        cur.quat.setFromRotationMatrix(m4).multiply(q.setFromAxisAngle(xAxis, LIFT + Math.max(0, EL_ORBIT_MIN - el)));
        cur.fov = vfov;
      } else if (shot) {
        cur.eye.copy(shot.eye);
        cur.quat.copy(shot.quat);
        cur.fov = fitFov(shot.fov, aspect);
        recompose(cur, P, shot.fov, aspect);
      }

      if (doorW > 0 && door) {
        // The eye leaves the swept line: the final check below must look at it again.
        onSweep = false;
        doorEye.set(...door.eye);
        if (door.from) {
          doorFrom.set(...door.from);
          const sw = sweep(doorFrom, doorEye);
          if (sw.dist < sw.len)
            doorEye
              .sub(doorFrom)
              .multiplyScalar(sw.dist / sw.len)
              .add(doorFrom);
        }
        // A camera looks down its −z: turned about y by −(az + π/2), it looks along azimuth az.
        doorEuler.set(door.pitch + doorPitch, -(door.az + doorYaw) - Math.PI / 2, 0, "YXZ");
        doorQuat.setFromEuler(doorEuler);
        if (swapT < DOOR_SWAP_S) {
          swapT += dt;
          // Round the figure (it may be from one side of it to the other), not through it.
          const t = smoother(swapT / DOOR_SWAP_S);
          const ax = swapEye.x - P.x;
          const az = swapEye.z - P.z;
          const bx = doorEye.x - P.x;
          const bz = doorEye.z - P.z;
          const ra = Math.hypot(ax, az);
          const rb = Math.hypot(bx, bz);
          if (ra > 0.05 && rb > 0.05) {
            const a0 = Math.atan2(az, ax);
            const turn = Math.atan2(bz, bx) - a0;
            const ang = a0 + Math.atan2(Math.sin(turn), Math.cos(turn)) * t;
            const r = ra + (rb - ra) * t;
            doorEye.set(P.x + Math.cos(ang) * r, swapEye.y + (doorEye.y - swapEye.y) * t, P.z + Math.sin(ang) * r);
          } else doorEye.lerpVectors(swapEye, doorEye, t);
          doorQuat.slerpQuaternions(swapQuat, doorQuat, t);
        }
        if (inDoor) {
          cur.eye.copy(doorEye);
          cur.quat.copy(doorQuat);
        } else {
          // About the pivot: the direction turned and the distance eased in proportion (log),
          // so the picture changes evenly from 20 m out to 2 m in.
          const t = smoother(doorW);
          eye.subVectors(cur.eye, P);
          dir.subVectors(doorEye, P);
          const la = eye.length();
          const lb = dir.length();
          if (la > 1e-3 && lb > 1e-3) {
            eye.multiplyScalar((1 - t) / la).addScaledVector(dir, t / lb);
            const l = eye.length();
            if (l > 0.2) cur.eye.copy(P).addScaledVector(eye, Math.exp(Math.log(la) * (1 - t) + Math.log(lb) * t) / l);
            else cur.eye.lerp(doorEye, t);
          } else cur.eye.lerp(doorEye, t);
          cur.quat.slerp(doorQuat, t);
        }
        // Wider close in, so the whole figure stays in the frame from 1.6 m.
        const fov = fitFov(DOOR_FOV, aspect);
        cur.fov = inDoor ? fov : cur.fov + (fov - cur.fov) * smoother(doorW);
      }

      // Blend from where the camera was.
      if (from && blendT < blendDur) {
        blendT += dt;
        const t = smoother(blendT / blendDur);
        cur.eye.lerpVectors(from.eye, cur.eye, t);
        q.copy(from.quat).slerp(cur.quat, t);
        cur.quat.copy(q);
        cur.fov = from.fov + (cur.fov - from.fov) * t;
      } else from = null;

      // Every mode: above the land, and the eye's ball out of everything. A composed shot or a
      // blend that would put it inside something closes in along the line to the figure, or,
      // where that would end on the figure's back, lifts straight up out of it.
      const floor = groundUnder(cur.eye.x, cur.eye.z) + EYE_FLOOR * 0.6;
      if (cur.eye.y < floor && !(door?.through && doorW > 0)) {
        cur.eye.y = floor;
        onSweep = false;
      }
      if (!(onSweep && !from) && !(door?.through && doorW > 0) && overlaps(cur.eye)) {
        const s = sweep(start(), cur.eye);
        if (s.dist >= CLOSE_MIN || !liftOut(cur.eye)) {
          dir.subVectors(cur.eye, S).normalize();
          cur.eye.copy(S).addScaledVector(dir, s.dist);
        }
        cleared = 2;
      }
      d.guard?.(cur.eye);
      lastDist = P.distanceTo(cur.eye);

      camera.position.copy(cur.eye);
      camera.quaternion.copy(cur.quat);
      if (Math.abs(camera.fov - cur.fov) > 1e-6) {
        camera.fov = cur.fov;
        camera.updateProjectionMatrix();
      }
      camera.updateMatrixWorld();
      // Moves under 0.1 mm don't count as moving (render on demand), though they're applied.
      const moved = last.eye.distanceToSquared(cur.eye) > 1e-8 || Math.abs(last.quat.dot(cur.quat)) < 1 - 1e-10 || Math.abs(last.fov - cur.fov) > 1e-6;
      if (moved) {
        last.eye.copy(cur.eye);
        last.quat.copy(cur.quat);
        last.fov = cur.fov;
      }
      return moved;
    },
    /** The doorway shot while crossing a rift (null: none); its weight is eased. */
    setDoor(shot: DoorShot | null) {
      if (door && shot && doorW > 0) {
        const jump = Math.hypot(shot.eye[0] - door.eye[0], shot.eye[1] - door.eye[1], shot.eye[2] - door.eye[2]);
        const turn = Math.abs(Math.atan2(Math.sin(shot.az - door.az), Math.cos(shot.az - door.az)));
        if ((jump > DOOR_JUMP || turn > DOOR_JUMP_AZ) && d.reduced) {
          // Under reduced motion it holds where it was and cuts across.
          doorNext = shot;
          if (!doorCut) {
            doorCut = true;
            d.cut(() => {
              doorCut = false;
              if (doorNext) door = doorNext;
              doorNext = null;
            });
          }
          return;
        }
        if (jump > DOOR_JUMP || turn > DOOR_JUMP_AZ) {
          // From where the shot was last drawn (itself perhaps partway across).
          swapEye.copy(doorEye);
          swapQuat.copy(doorQuat);
          swapT = 0;
        }
      }
      if (doorCut && d.reduced && door && shot) {
        // A cut across is under way: keep the shot it's cutting to current.
        if (doorNext) {
          doorNext = shot;
          return;
        }
      }
      door = shot;
    },
    /** How far in the doorway shot is (0 to 1). */
    get door() {
      return doorW;
    },
    /**
     * Carries the camera through a rift: everything it holds (eye, pivot, poses, the follow's
     * heading) mapped into the world it is now in (map: a point there; yaw: azimuths add it).
     */
    carry(m: THREE.Matrix4, yawAdd: number) {
      const rot = q.setFromAxisAngle(up, -yawAdd);
      const mapPose = (p: Pose | null) => {
        if (!p) return;
        p.eye.applyMatrix4(m);
        p.quat.premultiply(rot);
      };
      cur.eye.applyMatrix4(m);
      cur.quat.premultiply(rot);
      mapPose(shot);
      mapPose(from);
      last.eye.applyMatrix4(m);
      last.quat.premultiply(rot);
      pivot.applyMatrix4(m);
      P.applyMatrix4(m);
      yaw += yawAdd;
      if (yawWant !== null) yawWant += yawAdd;
      if (headLast !== null) headLast += yawAdd;
      doorEye.applyMatrix4(m);
      doorQuat.premultiply(rot);
      swapEye.applyMatrix4(m);
      swapQuat.premultiply(rot);
      if (door) {
        const e = new THREE.Vector3(...door.eye).applyMatrix4(m);
        door = { ...door, eye: [e.x, e.y, e.z], az: door.az + yawAdd };
      }
      startAt = -1;
      wideClear = false;
      wideTried.set(Infinity, 0, 0);
      camera.position.copy(cur.eye);
      camera.quaternion.copy(cur.quat);
      camera.updateMatrixWorld();
    },
    /** The rig's state, for the test hook. */
    state() {
      return {
        door: doorW,
        mode,
        yaw,
        el,
        zoom: Math.exp(zoomLog),
        zoomTarget: Math.exp(zoomWant),
        tilt,
        cleared,
        distance: lastDist,
        eye: [cur.eye.x, cur.eye.y, cur.eye.z] as Vec3,
        pivot: [P.x, P.y, P.z] as Vec3,
        fov: cur.fov,
        blending: !!from && blendT < blendDur,
      };
    },
  };
}

export type Rig = ReturnType<typeof createRig>;
