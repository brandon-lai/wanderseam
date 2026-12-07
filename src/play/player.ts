import type { Character, Motion } from "../engine/character.ts";
import type { Ground, WorldClient } from "../world/client.ts";
import type { CamPose, Seat, Vec3, World } from "../world/types.ts";
import type { Intent } from "./input.ts";
import { CAPSULE, CAPSULE_LIFT, SOLID_QUERY, type Physics } from "./physics.ts";
import type { Rig } from "./rig.ts";
import { ROCK_SIT } from "../world/seats.ts";
import { STEP, createWalker, type WalkState } from "./walker.ts";

// The player: input in, the walker stepped at a fixed 60 Hz, the figure placed and
// animated, and the camera told what to do. Everything that decides where the walker is
// runs here on fixed steps from the same input, so a scripted walk through the test hook
// moves exactly as a player's would.
//
// Sitting (E, or X on a pad) takes the nearest seat within reach: a bench, a rock of
// sitting height, the foot of the tree or the boulder (back to it), or else the flat grass
// where you stand. The camera pulls back into a composed sit shot from the world worker.
// E again, a step, or a hop stands you up.
//
// After six seconds standing idle the camera drifts into a composed wide shot of the
// nearest view, and any input brings it back.

/** At most this many physics steps a frame; a longer frame drops the rest. */
const MAX_STEPS = 5;
/** A step may run this much early (s), so frame times jittering about STEP don't alternate
 *  frames of no step and two. */
const EARLY = 0.001;
/** Flat enough to sit on the grass, degrees. */
const GRASS_SIT_SLOPE = 10;
const IDLE_ASK = 4.5;
const IDLE_WIDE = 6;
/** Seconds the camera takes into the idle wide shot, into the sit shot, and back out. */
const WIDE_DRIFT = 7;
const SIT_PULL = 2.5;
const ARRIVAL_OUT = 1.2;
const WIDE_OUT = 1.4;
const SIT_OUT = 1.1;
const STAND_UP = 0.4;
/** A stick or keys past this much stands you up. */
const STAND_MOVE = 0.3;
/** How long the walker may be off the ground before the figure shows it (bumps, not falls). */
const AIR_GRACE = 0.1;
/** Seconds a crossing's step between the two grounds is eased out over. */
const HEIGHT_EASE = 0.3;

export type SitKind = Seat["kind"] | "grass";
/** `index`: the world's seat, or -1 on the grass. */
type SitPlan = { kind: SitKind; root: Vec3; facing: number; seat: number; stand: Vec3; index: number };

export type PlayerDeps = {
  physics: Physics;
  ground: Ground;
  world: World;
  client: WorldClient;
  rig: Rig;
  character: Character;
  reduced: boolean;
  /** Called after every physics step, for the test hook's checks. */
  onStep?: (w: WalkState, intent: Intent, sitting: boolean) => void;
  /** Added to the camera's heading: the turn between the camera's world and the figure's
   *  while the figure has crossed a rift and the camera hasn't yet. */
  headingAdd?: () => number;
  /** True while a rift is being crossed: no sitting down and no idle shot. */
  crossing?: () => boolean;
  /** Last word on the walker's move (world, the figure's world): a doorway's guidance. */
  steer?: (move: [number, number]) => [number, number];
  /** A facing to hold while walking (leaning in at a window). */
  face?: () => number | undefined;
};

const lerpAngle = (a: number, b: number, t: number) => {
  let d = b - a;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return a + d * t;
};
const smoother = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10));
const NO_TURN = { x: 0, y: 0, z: 0, w: 1 };

export function createPlayer(d: PlayerDeps, at: { feet: Vec3; facing: number }) {
  const { client, rig, character } = d;
  // The world the figure is in: a crossing carries it to the next one (carry).
  let { physics, ground, world } = d;
  const R = physics.R;
  const walker = createWalker(physics, ground.edge, at.feet, at.facing);
  const w = walker.state;
  let prev = { feet: w.feet, facing: w.facing };
  let acc = 0;
  // A hop press waits for the next physics step: a frame that runs none (about one in twenty
  // at 60 Hz, as frame times jitter about the 1/60 s step) would otherwise swallow it.
  let hopHeld = false;
  let airFor = 0;
  let shownGrounded = true;
  const capsule = new R.Capsule(CAPSULE.half, CAPSULE.radius);
  const ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

  // Sitting: where, and the blends down and up.
  let sit: SitPlan | null = null;
  let sitT = 0;
  let sitDur = 0;
  let sitFrom = { root: at.feet, facing: at.facing };
  let standT = Infinity;
  let standFrom = { root: at.feet, facing: at.facing };
  let sitAsk = 0;
  // Idle: the wide shot is asked for a little before it's due.
  let idle = 0;
  let wideAsk = 0;
  let widePose: CamPose | null = null;

  /** The first solid under a point, from just above it, or NaN. */
  const dropTo = (x: number, y: number, z: number, reach = 3) => {
    ray.origin = { x, y, z };
    const hit = physics.world.castRay(ray, reach, true, undefined, SOLID_QUERY);
    return hit ? y - hit.timeOfImpact : NaN;
  };
  /** True if a standing walker fits here, feet on the first solid below. */
  const standAt = (x: number, z: number, from: number): Vec3 | null => {
    const y = dropTo(x, from + 1.5, z, 4);
    if (Number.isNaN(y)) return null;
    const hit = physics.world.intersectionWithShape({ x, y: y + CAPSULE_LIFT + 0.06, z }, NO_TURN, capsule, undefined, SOLID_QUERY);
    return hit ? null : [x, y, z];
  };

  /** A rock seat facing `facing`: hips on the rock's front edge, feet on the ground below.
   *  The farthest step out that fits, so the same steps the worker checked (world/seats.ts). */
  const rockSeat = (top: Vec3, facing: number, index: number): SitPlan | null => {
    const fx = Math.cos(facing);
    const fz = Math.sin(facing);
    const L = ROCK_SIT;
    for (let i = Math.round(L.out / L.step); i >= 0; i--) {
      const dd = i * L.step;
      const hx = top[0] + fx * dd;
      const hz = top[2] + fz * dd;
      const hip = dropTo(hx, top[1] + 0.3, hz, 1);
      if (Number.isNaN(hip) || hip < top[1] - L.below) continue;
      const foot = dropTo(hx + fx * L.feet, hip + 0.3, hz + fz * L.feet, 2);
      const drop = hip - foot;
      if (Number.isNaN(foot) || drop < L.drop[0] || drop > L.drop[1]) continue;
      const stand = standAt(hx + fx * L.stand, hz + fz * L.stand, foot);
      if (!stand) continue;
      return { kind: "rock", root: [hx + fx * 0.06, foot, hz + fz * 0.06], facing, seat: drop, stand, index };
    }
    return null;
  };

  /** A rock's seat from the side you're on, else the sides the worker found it fits, nearest yours first. */
  const rockPlan = (s: Seat, index: number, px: number, pz: number): SitPlan | null => {
    const mine = Math.atan2(pz - s.pos[2], px - s.pos[0]);
    const off = (a: number) => Math.abs(Math.atan2(Math.sin(a - mine), Math.cos(a - mine)));
    const sides = (s.sides ?? [s.facing]).slice().sort((a, b) => off(a) - off(b));
    for (const a of [mine, ...sides]) {
      const plan = rockSeat(s.pos, a, index);
      if (plan) return plan;
    }
    return null;
  };

  const planSit = (): SitPlan | null => {
    const [px, py, pz] = w.feet;
    const near = world.seats
      .map((s, index) => ({ s, index, dist: Math.hypot(s.pos[0] - px, s.pos[2] - pz) }))
      .filter((c) => c.dist < c.s.reach)
      .sort((a, b) => a.dist - b.dist);
    for (const { s, index } of near) {
      if (s.kind === "foot") {
        const fx = Math.cos(s.facing);
        const fz = Math.sin(s.facing);
        const stand = standAt(s.pos[0] + fx * 0.6, s.pos[2] + fz * 0.6, s.pos[1]) ?? standAt(px, pz, py);
        if (stand) return { kind: "foot", root: s.pos, facing: s.facing, seat: 0, stand, index };
      } else if (s.kind === "bench") {
        // A plank bench with no back: sit on the side you came from, facing back that way,
        // so the glide onto the seat never passes through the plank.
        let f = s.facing;
        if (Math.cos(f) * (px - s.pos[0]) + Math.sin(f) * (pz - s.pos[2]) < 0) f += Math.PI;
        const fx = Math.cos(f);
        const fz = Math.sin(f);
        const rx = s.pos[0] + fx * 0.06;
        const rz = s.pos[2] + fz * 0.06;
        const gy = ground.height(rx, rz);
        const stand = standAt(s.pos[0] + fx * 0.6, s.pos[2] + fz * 0.6, gy) ?? standAt(px, pz, py);
        if (stand) return { kind: "bench", root: [rx, gy, rz], facing: f, seat: s.pos[1] - gy, stand, index };
      } else {
        const plan = rockPlan(s, index, px, pz);
        if (plan) return plan;
      }
    }
    // The grass where you stand, if it's flat and it is the grass (not a rock top).
    if (w.grounded && ground.slope(px, pz) < GRASS_SIT_SLOPE && Math.abs(py - ground.height(px, pz)) < 0.08) {
      return { kind: "grass", root: [px, py, pz], facing: w.facing, seat: 0, stand: [px, py, pz], index: -1 };
    }
    return null;
  };

  const sitDown = (plan: SitPlan) => {
    sitFrom = { root: shown.root, facing: shown.facing };
    sit = plan;
    sitT = 0;
    const dist = Math.hypot(plan.root[0] - sitFrom.root[0], plan.root[2] - sitFrom.root[2]);
    sitDur = Math.min(0.7, 0.35 + 0.15 * dist);
    standT = Infinity;
    idle = 0;
    const token = ++sitAsk;
    const seatPos: Vec3 = [plan.root[0], plan.root[1] + plan.seat, plan.root[2]];
    client
      .sit(seatPos, plan.facing)
      .then((pose) => {
        if (token === sitAsk && sit === plan) rig.toShot("sit", pose, SIT_PULL);
      })
      .catch(() => {});
  };

  const standUp = () => {
    if (!sit) return;
    standFrom = { root: shown.root, facing: shown.facing };
    walker.teleport(sit.stand, sit.facing);
    prev = { feet: w.feet, facing: w.facing };
    sit = null;
    sitAsk++;
    standT = 0;
    if (rig.mode === "sit") rig.toFollow(SIT_OUT);
  };

  // What the figure shows this frame: its root, facing and motion.
  const shown = { root: at.feet as Vec3, facing: at.facing };
  // A crossing's height difference (the doorway's base against the anchor's ground), shown
  // and eased out over HEIGHT_EASE so the figure never snaps.
  let heightOff = 0;
  let heightT = Infinity;
  const motion: Motion = { speed: 0, grounded: true, sit: 0, seat: 0 };
  let steps = 0;

  const update = (dt: number, intent: Intent) => {
    const moving = Math.hypot(intent.move[0], intent.move[1]);
    const looked = intent.look[0] !== 0 || intent.look[1] !== 0 || intent.zoom !== 0;

    // The camera: the arrival and the wide shot hold until the player does anything; the sit
    // shot until they look around (they stay seated).
    if (intent.active) {
      if (rig.mode === "arrival") rig.toFollow(ARRIVAL_OUT);
      else if (rig.mode === "wide") rig.toFollow(WIDE_OUT);
      else if (rig.mode === "sit" && looked) rig.toFollow(SIT_OUT);
    }

    // Sit and stand. The press that stands you up does only that: a hop that stood you up
    // doesn't also hop, or the figure would rise off the seat into the air.
    let stood = false;
    if (sit) {
      if (intent.sit || intent.hop || intent.knife || moving > STAND_MOVE) {
        standUp();
        stood = true;
      }
    } else if (intent.sit && !intent.knife && !d.crossing?.()) {
      const plan = planSit();
      if (plan) sitDown(plan);
    }

    // Walk: fixed steps, the input turned from the camera's frame into the world's.
    const mx = sit ? 0 : intent.move[0];
    const my = sit ? 0 : intent.move[1];
    const add = d.headingAdd?.() ?? 0;
    const yaw = rig.heading() + add;
    const walkYaw = rig.moveHeading([mx, my]) + add;
    const fx = Math.cos(walkYaw);
    const fz = Math.sin(walkYaw);
    let move: [number, number] = [fx * my - fz * mx, fz * my + fx * mx];
    if (d.steer && !sit) move = d.steer(move);
    if (!sit && !stood && intent.hop) hopHeld = true;
    acc += dt;
    steps = 0;
    while (acc >= STEP - EARLY && steps < MAX_STEPS) {
      prev = { feet: w.feet, facing: w.facing };
      // The knife drawn: no running, and the figure faces the way the camera looks, where
      // the cut will land.
      if (!sit) walker.step({ move, run: intent.run && !intent.knife, hop: hopHeld, face: intent.knife ? yaw : d.face?.() });
      hopHeld = false;
      acc -= STEP;
      steps++;
      d.onStep?.(w, intent, !!sit);
    }
    if (steps === MAX_STEPS) acc = Math.min(acc, STEP);
    const a = Math.max(0, acc / STEP);
    const feet: Vec3 = [
      prev.feet[0] + (w.feet[0] - prev.feet[0]) * a,
      prev.feet[1] + (w.feet[1] - prev.feet[1]) * a,
      prev.feet[2] + (w.feet[2] - prev.feet[2]) * a,
    ];
    const facing = lerpAngle(prev.facing, w.facing, a);

    // Where the figure is: the walker, a seat, or a blend between them.
    if (sit) {
      sitT += dt;
      const t = smoother(sitT / sitDur);
      shown.root = [
        sitFrom.root[0] + (sit.root[0] - sitFrom.root[0]) * t,
        sitFrom.root[1] + (sit.root[1] - sitFrom.root[1]) * t,
        sitFrom.root[2] + (sit.root[2] - sitFrom.root[2]) * t,
      ];
      shown.facing = lerpAngle(sitFrom.facing, sit.facing, t);
    } else if (standT < STAND_UP) {
      standT += dt;
      const t = smoother(standT / STAND_UP);
      shown.root = [
        standFrom.root[0] + (feet[0] - standFrom.root[0]) * t,
        standFrom.root[1] + (feet[1] - standFrom.root[1]) * t,
        standFrom.root[2] + (feet[2] - standFrom.root[2]) * t,
      ];
      shown.facing = lerpAngle(standFrom.facing, facing, t);
    } else {
      shown.root = feet;
      shown.facing = facing;
    }
    if (heightT < HEIGHT_EASE) {
      heightT += dt;
      const k = 1 - smoother(heightT / HEIGHT_EASE);
      shown.root = [shown.root[0], shown.root[1] + heightOff * k, shown.root[2]];
    }

    // The figure's animation follows the walker: speed, the ground (with a moment's grace
    // for bumps, none for a hop), and the seat.
    airFor = w.grounded ? 0 : airFor + dt;
    shownGrounded = w.grounded || (airFor < AIR_GRACE && w.sinceHop > 0.25);
    motion.speed = sit ? 0 : w.speed;
    motion.grounded = sit ? true : shownGrounded;
    motion.sit = sit ? 1 : 0;
    if (sit) motion.seat = sit.seat;

    // Idle: standing still with nothing pressed, the camera following.
    const still = !sit && !intent.active && w.speed < 0.05 && w.grounded && rig.mode === "follow" && !rig.blending && rig.door === 0 && !d.crossing?.();
    if (still) idle += dt;
    else {
      idle = 0;
      widePose = null;
      wideAsk++;
    }
    if (idle >= IDLE_ASK && idle - dt < IDLE_ASK) {
      const token = ++wideAsk;
      client
        .wide(w.feet, w.facing)
        .then((pose) => {
          if (token === wideAsk) widePose = pose;
        })
        .catch(() => {});
    }
    if (idle >= IDLE_WIDE && widePose) {
      rig.toShot("wide", widePose, WIDE_DRIFT);
      widePose = null;
      idle = 0;
    }
    return { feet, steps };
  };

  return {
    walker,
    update,
    /** The figure as shown: root, facing and the motion its animation follows. */
    shown,
    motion,
    /** The world's seat sat on (`world.seats` index), -1 on the grass, null standing. */
    get seatIndex(): number | null {
      return sit ? sit.index : null;
    },
    get sitting(): SitKind | null {
      return sit?.kind ?? null;
    },
    get idle() {
      return idle;
    },
    /** The crossing's height step still shown (metres; eases to 0 over HEIGHT_EASE). */
    get heightShown() {
      return heightT < HEIGHT_EASE ? heightOff * (1 - smoother(heightT / HEIGHT_EASE)) : 0;
    },
    get steps() {
      return steps;
    },
    /** Puts the walker somewhere (the test hook's sweep and checks). */
    teleport(p: Vec3, facing?: number) {
      if (sit) standUp();
      standT = Infinity;
      walker.teleport(p, facing);
      prev = { feet: w.feet, facing: w.facing };
      shown.root = w.feet;
      shown.facing = w.facing;
    },
    /**
     * Carries the figure through a rift into another world: the walker to that world's body,
     * everything shown mapped by the portal (map: a point here to one there; yaw: azimuths
     * add it). Standing, the feet go onto the ground there and the step between the two
     * grounds is shown and eased out over HEIGHT_EASE; in the air nothing snaps, the hop
     * keeps its arc and lands where it lands.
     */
    carry(to: { physics: Physics; ground: Ground; world: World }, map: (p: Vec3) => Vec3, yaw: number) {
      ({ physics, ground, world } = to);
      const mf = map(w.feet);
      let feetTo = mf;
      heightOff = 0;
      heightT = Infinity;
      if (w.grounded) {
        const y = dropTo(mf[0], mf[1] + 0.5, mf[2], 1);
        if (!Number.isNaN(y)) {
          feetTo = [mf[0], y, mf[2]];
          heightOff = mf[1] - y;
          heightT = 0;
        }
      }
      walker.carry(physics, ground.edge, feetTo, yaw);
      const dy = feetTo[1] - mf[1];
      const pf = map(prev.feet);
      prev = { feet: [pf[0], pf[1] + dy, pf[2]], facing: prev.facing + yaw };
      shown.root = map(shown.root);
      shown.facing += yaw;
      const sf = map(standFrom.root);
      standFrom = { root: sf, facing: standFrom.facing + yaw };
      idle = 0;
      widePose = null;
      wideAsk++;
    },
    get world() {
      return world;
    },
    dispose() {
      // The Rapier world owns the shapes' memory; nothing else to free here.
    },
    /** Exposed so the figure's placement can be applied by the caller after update(). */
    apply() {
      character.object.position.set(shown.root[0], shown.root[1], shown.root[2]);
      // The figure's model faces +z; facing is an azimuth atan2(z, x).
      character.object.rotation.y = Math.PI / 2 - shown.facing;
    },
  };
}

export type Player = ReturnType<typeof createPlayer>;
