import type { CharacterCollision } from "@dimforge/rapier3d-compat";
import { CAMERA_QUERY, CAPSULE, CAPSULE_LIFT, MAX_CLIMB_DEG, WALKER_QUERY, type Physics } from "./physics.ts";
import { EDGE, type Vec3 } from "../world/types.ts";

// The walker's movement, one fixed 60 Hz step at a time: walk at 1.4 m/s, run at 4 m/s, a
// small hop onto steps and rocks, slopes up to 35° walkable and steeper ones sliding you
// back gently. At the world's edge the ground curves you round: past EDGE.steerFrom your
// heading turns back toward the core, harder the further out you go, so a walker who keeps
// going ends up walking home. Nothing is a wall; EDGE.clamp is only a backstop the
// steering never reaches.

export const STEP = 1 / 60;
export const WALK = 1.4;
export const RUN = 4;
/** Take-off speed of the hop: about 0.55 m high, enough for a step or a low rock. */
export const HOP = 3.3;
const GRAVITY = 9.81;
/** Horizontal speed changes at about this rate (1/s): quick, never a snap. */
const ACCEL = 9;
const DECEL = 12;
/** Fastest a walker sinks while sliding off something too steep, m/s: a slide, not a drop. */
const SLIDE_MAX = 2.4;
const FALL_MAX = 18;
/** Turning toward where you're going, rad/s. */
const TURN = 9;
const COS_CLIMB = Math.cos((MAX_CLIMB_DEG * Math.PI) / 180);
/**
 * The ground probe: a ball a little narrower than the capsule, dropped from just above the
 * feet. It finds the ground on steps where the controller's own contacts don't (standing
 * still, the top of a step), and its normal says whether that ground is walkable.
 */
const PROBE_R = 0.22;
const PROBE_UP = 0.3;
const PROBE_REACH = 0.2;
/** How long a steep face touched on foot keeps stopping the push into it, s. */
const WALL_HOLD = 0.2;
/**
 * At rest: after this many steps on walkable ground with nothing asked and each step's move
 * under REST_MOVE metres, the walker sleeps until it's asked to move. Gravity pushes it into
 * the ground every step, and on a slope the controller resolved that push into a creep of a
 * fraction of a millimetre a second, so a figure standing still never quite held still (and
 * under reduced motion, where frames are drawn only when something changes, never stopped
 * being drawn).
 */
const REST_STEPS = 3;
const REST_MOVE = 5e-4;

export type WalkInput = {
  /** Where to go, world x and z, length 0 to 1 (a stick can ask for less than full speed). */
  move: [number, number];
  run: boolean;
  /** Ask for a hop (taken on the next grounded step). */
  hop: boolean;
  /** Face this azimuth, moving or not (the knife drawn: the figure squares up to its cut).
   *  Otherwise facing follows the heading. */
  face?: number;
};

export type WalkState = {
  /** The feet: the bottom of the capsule, minus the controller's skin. */
  feet: Vec3;
  /** Horizontal velocity actually achieved on the last step, m/s. */
  vel: [number, number];
  speed: number;
  vy: number;
  grounded: boolean;
  /** Touching only ground too steep to stand on, and sliding off it. */
  steep: boolean;
  /** Azimuth the figure faces, atan2(z, x). */
  facing: number;
  /** Rounded-square edge distance at the feet, and how hard the edge is steering (0 to 1). */
  edge: number;
  steer: number;
  /** The ground under the feet this step, degrees (NaN when not touching any). */
  groundDeg: number;
  /** Steepest surface the capsule touched this step, degrees. */
  touchDeg: number;
  /** Seconds since the last hop left the ground. */
  sinceHop: number;
};

export type EdgeField = (x: number, z: number) => number;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function createWalker(ph: Physics, edge: EdgeField, feet: Vec3, facing: number) {
  // The world's physics and edge: a crossing hands the walker to the next world's (carry).
  let { controller, walker } = ph;
  const state: WalkState = {
    feet: [feet[0], feet[1], feet[2]],
    vel: [0, 0],
    speed: 0,
    vy: 0,
    grounded: true,
    steep: false,
    facing,
    edge: edge(feet[0], feet[2]),
    steer: 0,
    groundDeg: 0,
    touchDeg: 0,
    sinceHop: 99,
  };
  let vx = 0;
  let vz = 0;
  let hopQueued = false;
  let coyote = 0;
  // Steep faces touched on the last steps, as horizontal outward normals. On foot, walking
  // into one stops the push instead of grinding against it: ground into a steep face, the
  // controller crept up it a few millimetres a step and then slid back, over and over.
  let walls: [number, number][] = [];
  let wallAge = 99;
  let restSteps = 0;
  const hit: CharacterCollision = new ph.R.CharacterCollision();
  const probeBall = new ph.R.Ball(PROBE_R);
  const NO_TURN = { x: 0, y: 0, z: 0, w: 1 };
  const DOWN = { x: 0, y: -1, z: 0 };
  /** Cosine of the slope of the ground just under the feet, or -1 if there's none in reach. */
  const probe = (x: number, y: number, z: number) => {
    const h = ph.world.castShape({ x, y: y + PROBE_UP, z }, NO_TURN, DOWN, probeBall, 0, PROBE_REACH, false, undefined, WALKER_QUERY);
    // normal2 is the ball's own outward normal at the contact (the ball is never rotated,
    // so it's in world axes); the ground's normal is its opposite.
    return h ? -h.normal2.y : -1;
  };

  const place = (p: Vec3) => {
    state.feet = [p[0], p[1], p[2]];
    walker.setTranslation({ x: p[0], y: p[1] + CAPSULE_LIFT, z: p[2] });
  };
  place(state.feet);

  /**
   * Turns a heading back from the edge, the way a path curves round. Measured from the
   * outward direction, a heading's angle φ grows toward 180° (straight back in) by
   * TURN_BACK·k of what's left, so the turn keeps the side you were already leaning to.
   * Past about k = 0.7 every heading points back in, so nobody reaches EDGE.steerTo, and
   * no heading is ever simply refused: there is no wall to walk in place against.
   */
  const TURN_BACK = 0.7;
  const steerAway = (x: number, z: number, dx: number, dz: number): [number, number, number] => {
    const e = edge(x, z);
    const k = smoothstep(EDGE.steerFrom, EDGE.steerTo, e);
    const m = Math.hypot(dx, dz);
    if (k <= 0 || m < 1e-6) return [dx, dz, k];
    const g = 1.5;
    let nx = (edge(x + g, z) - edge(x - g, z)) / (2 * g);
    let nz = (edge(x, z + g) - edge(x, z - g)) / (2 * g);
    const l = Math.hypot(nx, nz) || 1;
    nx /= l;
    nz /= l;
    const phi = Math.atan2(nx * dz - nz * dx, nx * dx + nz * dz);
    const side = phi < 0 ? -1 : 1;
    const turned = side * (Math.abs(phi) + TURN_BACK * k * (Math.PI - Math.abs(phi)));
    const c = Math.cos(turned);
    const s = Math.sin(turned);
    return [(nx * c - nz * s) * m, (nz * c + nx * s) * m, k];
  };

  const turnTo = (want: number, dt: number) => {
    let d = want - state.facing;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const maxTurn = TURN * dt;
    state.facing += Math.max(-maxTurn, Math.min(maxTurn, d));
    state.facing = Math.atan2(Math.sin(state.facing), Math.cos(state.facing));
  };

  const step = (input: WalkInput) => {
    const dt = STEP;
    const [px, py, pz] = state.feet;
    // Turning on the spot needs no physics, so a figure at rest can square up to its cut.
    if (input.face !== undefined) turnTo(input.face, dt);
    if (input.hop) hopQueued = true;
    const asked = hopQueued || Math.hypot(input.move[0], input.move[1]) > 1e-3;
    if (asked) restSteps = 0;
    else if (restSteps >= REST_STEPS) return;

    // Where the walker wants to go, bent by the edge.
    let mx = input.move[0];
    let mz = input.move[1];
    const ml = Math.hypot(mx, mz);
    if (ml > 1) {
      mx /= ml;
      mz /= ml;
    }
    const [sx, sz, steer] = steerAway(px, pz, mx, mz);
    state.steer = steer;
    const top = input.run ? RUN : WALK;
    let tx = sx * top;
    let tz = sz * top;
    if (state.grounded && wallAge < WALL_HOLD) {
      for (const [wx, wz] of walls) {
        const into = tx * wx + tz * wz;
        if (into < 0) {
          tx -= into * wx;
          tz -= into * wz;
        }
        const vin = vx * wx + vz * wz;
        if (vin < 0) {
          vx -= vin * wx;
          vz -= vin * wz;
        }
      }
    }
    const rate = Math.hypot(tx, tz) > Math.hypot(vx, vz) ? ACCEL : DECEL;
    const a = 1 - Math.exp(-rate * dt);
    vx += (tx - vx) * a;
    vz += (tz - vz) * a;

    // Facing turns toward the heading asked for (after the edge has bent it).
    if (input.face === undefined && Math.hypot(sx, sz) > 0.08) turnTo(Math.atan2(sz, sx), dt);

    // Up and down: gravity, the hop, and a gentle slide off anything too steep. A hop
    // only leaves walkable ground, so nobody hops their way up a steep face.
    coyote = state.grounded ? 0.12 : Math.max(0, coyote - dt);
    state.sinceHop += dt;
    if (hopQueued && coyote > 0) {
      state.vy = HOP;
      coyote = 0;
      state.grounded = false;
      state.sinceHop = 0;
    }
    hopQueued = false;
    state.vy -= GRAVITY * dt;
    state.vy = Math.max(state.vy, state.steep ? -SLIDE_MAX : -FALL_MAX);

    controller.computeColliderMovement(walker, { x: vx * dt, y: state.vy * dt, z: vz * dt }, undefined, WALKER_QUERY);
    const mv = controller.computedMovement();
    const contact = controller.computedGrounded();

    // What was touched: the steepest surface, and the flattest ground.
    let touch = 0;
    let groundCos = -1;
    const touched: [number, number][] = [];
    for (let i = 0; i < controller.numComputedCollisions(); i++) {
      const c = controller.computedCollision(i, hit);
      if (!c) continue;
      // normal1 is the obstacle's outward normal at the contact.
      const cy = c.normal1.y;
      const hl = Math.hypot(c.normal1.x, c.normal1.z);
      if (cy < COS_CLIMB && hl > 0.2 && touched.length < 3) touched.push([c.normal1.x / hl, c.normal1.z / hl]);
      if (cy <= 0.05) continue;
      const deg = (Math.acos(Math.min(1, cy)) * 180) / Math.PI;
      if (deg > touch) touch = deg;
      if (cy > groundCos) groundCos = cy;
    }
    if (contact && groundCos < COS_CLIMB) groundCos = Math.max(groundCos, probe(px + mv.x, py + mv.y, pz + mv.z));
    // Standing needs ground of 35° or less; touching only steeper ground is a slide.
    const walkable = contact && state.vy <= 0 && groundCos >= COS_CLIMB;
    state.touchDeg = touch;
    state.groundDeg = contact && groundCos > 0 ? (Math.acos(Math.min(1, groundCos)) * 180) / Math.PI : NaN;
    state.steep = !walkable && (contact || touch > MAX_CLIMB_DEG);
    if (touched.length) {
      walls = touched;
      wallAge = 0;
    } else wallAge += dt;
    // A hop that met something overhead stops rising.
    if (state.vy > 0 && mv.y < state.vy * dt * 0.5) state.vy = Math.max(0, mv.y / dt);

    let nx = px + mv.x;
    let ny = py + mv.y;
    let nz = pz + mv.z;
    // The backstop: never past EDGE.clamp. The steering above turns everyone well before.
    const e = edge(nx, nz);
    if (e > EDGE.clamp) {
      const g = 1.5;
      let gx = (edge(nx + g, nz) - edge(nx - g, nz)) / (2 * g);
      let gz = (edge(nx, nz + g) - edge(nx, nz - g)) / (2 * g);
      const gl = Math.hypot(gx, gz) || 1;
      gx /= gl;
      gz /= gl;
      nx -= gx * (e - EDGE.clamp);
      nz -= gz * (e - EDGE.clamp);
    }
    state.edge = edge(nx, nz);
    // Landed, or standing: no vertical speed carries over (gravity's next push keeps contact).
    if (walkable) state.vy = 0;
    state.grounded = walkable;
    state.vel = [(nx - px) / dt, (nz - pz) / dt];
    state.speed = Math.hypot(state.vel[0], state.vel[1]);
    place([nx, ny, nz]);
    if (!asked && walkable && Math.hypot(nx - px, ny - py, nz - pz) < REST_MOVE && Math.hypot(vx, vz) < REST_MOVE / dt) {
      if (++restSteps >= REST_STEPS) {
        vx = vz = 0;
        state.vel = [0, 0];
        state.speed = 0;
        state.steer = 0;
      }
    } else restSteps = 0;
  };

  /**
   * Hands the walker to another world through a rift: its own body there (physicsBuild puts
   * one in every world), the feet mapped, and the motion turned with them. Vertical speed,
   * the hop, the coyote time and the rest count carry as they are, so a hop keeps its arc.
   */
  const carry = (to: Physics, toEdge: EdgeField, feetTo: Vec3, yaw: number) => {
    ph = to;
    edge = toEdge;
    ({ controller, walker } = to);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const turn = (x: number, z: number): [number, number] => [x * c - z * s, x * s + z * c];
    [vx, vz] = turn(vx, vz);
    state.vel = turn(state.vel[0], state.vel[1]);
    walls = walls.map(([x, z]) => turn(x, z));
    state.facing = Math.atan2(Math.sin(state.facing + yaw), Math.cos(state.facing + yaw));
    place(feetTo);
    state.edge = edge(feetTo[0], feetTo[2]);
  };

  /** Puts the walker somewhere directly (standing up from a seat, a test). */
  const teleport = (p: Vec3, face?: number) => {
    place(p);
    restSteps = 0;
    vx = vz = 0;
    state.vy = 0;
    state.vel = [0, 0];
    state.speed = 0;
    if (face !== undefined) state.facing = face;
    state.edge = edge(p[0], p[2]);
  };

  return { state, step, teleport, carry, capsule: CAPSULE, cameraQuery: CAMERA_QUERY };
}

export type Walker = ReturnType<typeof createWalker>;
