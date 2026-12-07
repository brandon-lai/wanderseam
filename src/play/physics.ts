import type RapierModule from "@dimforge/rapier3d-compat";
import type { Collider, KinematicCharacterController, World as RapierWorld } from "@dimforge/rapier3d-compat";
import { NEAR, type World } from "../world/types.ts";

// The walker's physics: Rapier (WASM) runs one kinematic capsule against the land and its
// solid props. Every collider is built here, on the main thread, from the world data the
// generator worker computed deterministically on the CPU (heights, rock hulls, boxes, the
// tree's wood), so the same seed collides the same way on every device. Grass and flowers
// never collide. The tree's leaf clumps exist only for the camera, so it never pushes into
// the canopy; the walker passes under them.
//
// The build is a list of small jobs (physicsBuild), none much over a millisecond, so the
// page yields to the browser between them and the next world's colliders are built a slice
// a frame while the current world plays.

export type Rapier = typeof RapierModule;

/** Collision groups: membership in the high 16 bits, filter in the low 16. */
const SOLID = 0x0001;
const CANOPY = 0x0002;
const WALKER = 0x0004;
/** A doorway's posts: the walker keeps off them, the camera and the checks don't see them. */
const POST = 0x0008;
const groups = (member: number, filter: number) => ((member & 0xffff) << 16) | (filter & 0xffff);
/** What the walker's capsule collides with: solids and a doorway's posts. */
export const WALKER_QUERY = groups(0xffff, SOLID | POST);
/** What the camera keeps out of: solids and the canopy, never the walker. */
export const CAMERA_QUERY = groups(0xffff, SOLID | CANOPY);
/** Solids only, for checks that ask what a point is inside. */
export const SOLID_QUERY = groups(0xffff, SOLID);

/** The walker's capsule: 1.7 m tall, 0.5 m across. */
export const CAPSULE = { half: 0.6, radius: 0.25 };
/** The gap the controller keeps between the capsule and what it touches. */
export const SKIN = 0.02;
/** Feet to capsule centre. */
export const CAPSULE_LIFT = CAPSULE.half + CAPSULE.radius + SKIN;
export const MAX_CLIMB_DEG = 35;

export type Physics = {
  R: Rapier;
  world: RapierWorld;
  walker: Collider;
  controller: KinematicCharacterController;
  /** Milliseconds: the build's own work, its span from start to end (with any yields between
   *  jobs), the longest single job, and each kind. */
  buildMs: number;
  spanMs: number;
  longestJobMs: number;
  stageMs: Record<string, number>;
  counts: Record<string, number>;
  free(): void;
};

type Job = { kind: string; run: () => void };

/** The jobs that fill a Rapier world with a world's colliders. */
function colliderJobs(R: Rapier, pw: RapierWorld, world: World, tiles: number): Job[] {
  const jobs: Job[] = [];
  const solid = (desc: InstanceType<Rapier["ColliderDesc"]>) => pw.createCollider(desc.setCollisionGroups(groups(SOLID, 0xffff)));

  // The land: the near grid as height fields, TILES × TILES of them (1.25 m cells over
  // ±640 m, edge lip included), each sharing its border row of heights with the next, so the
  // surface runs on unbroken. One field over the whole grid was one 14 ms job, too long a
  // turn to take in a frame while the next world warms up. Rapier wants the heights
  // column-major (x-major here); the grid is z-major.
  const n = NEAR.n;
  const cells = (n - 1) / tiles;
  const tileSpan = cells * NEAR.step;
  for (let tz = 0; tz < tiles; tz++)
    for (let tx = 0; tx < tiles; tx++)
      jobs.push({
        kind: "terrain",
        run: () => {
          const m = cells + 1;
          const src = world.near.h;
          const h = new Float32Array(m * m);
          for (let iz = 0; iz < m; iz++) {
            const row = (tz * cells + iz) * n + tx * cells;
            for (let ix = 0; ix < m; ix++) h[ix * m + iz] = src[row + ix];
          }
          solid(
            R.ColliderDesc.heightfield(cells, cells, h, { x: tileSpan, y: 1, z: tileSpan }).setTranslation(
              -NEAR.half + (tx + 0.5) * tileSpan,
              0,
              -NEAR.half + (tz + 0.5) * tileSpan,
            ),
          );
        },
      });

  // Rocks: the convex hull of each rock's cut icosphere, in world space already.
  const ROCKS_PER_JOB = 4;
  for (let i = 0; i < world.rocks.length; i += ROCKS_PER_JOB) {
    const slice = world.rocks.slice(i, i + ROCKS_PER_JOB);
    jobs.push({
      kind: "rocks",
      run: () => {
        for (const r of slice) {
          const desc = R.ColliderDesc.convexHull(new Float32Array(r.hull));
          if (desc) solid(desc);
        }
      },
    });
  }

  // Walls, the bench, the gate, the pack: oriented boxes.
  const BOXES_PER_JOB = 150;
  for (let i = 0; i < world.boxes.length; i += BOXES_PER_JOB) {
    const slice = world.boxes.slice(i, i + BOXES_PER_JOB);
    jobs.push({
      kind: "boxes",
      run: () => {
        for (const b of slice) {
          const s = Math.sin(b.yaw / 2);
          const c = Math.cos(b.yaw / 2);
          solid(
            R.ColliderDesc.cuboid(b.half[0], b.half[1], b.half[2])
              .setTranslation(b.c[0], b.c[1], b.c[2])
              .setRotation({ x: 0, y: s, z: 0, w: c }),
          );
        }
      },
    });
  }

  // The tree: trunk and limbs as capsules along each wood segment (twigs are too thin to
  // stop anyone), and the leaf clumps as spheres only the camera sees.
  jobs.push({
    kind: "tree",
    run: () => {
      for (const w of world.tree.wood) {
        const r = Math.max(w.ra, w.rb);
        if (r < 0.06) continue;
        const dx = w.b[0] - w.a[0];
        const dy = w.b[1] - w.a[1];
        const dz = w.b[2] - w.a[2];
        const len = Math.hypot(dx, dy, dz);
        if (len < 1e-3) continue;
        // Rapier's capsule runs along its local y: the shortest arc from y onto the segment.
        const ux = dx / len;
        const uy = dy / len;
        const uz = dz / len;
        let q = { x: 0, y: 0, z: 0, w: 1 };
        if (uy < -0.999999) q = { x: 1, y: 0, z: 0, w: 0 };
        else if (uy < 0.999999) {
          const w0 = 1 + uy;
          const l = Math.hypot(uz, ux, w0);
          q = { x: uz / l, y: 0, z: -ux / l, w: w0 / l };
        }
        solid(
          R.ColliderDesc.capsule(len / 2, r)
            .setTranslation(w.a[0] + dx / 2, w.a[1] + dy / 2, w.a[2] + dz / 2)
            .setRotation(q),
        );
      }
      for (const c of world.tree.clumps) {
        pw.createCollider(
          R.ColliderDesc.ball(c.r * 0.85)
            .setTranslation(c.c[0], c.c[1], c.c[2])
            .setCollisionGroups(groups(CANOPY, 0xffff)),
        );
      }
    },
  });
  return jobs;
}

/** Builds the physics for a world in one go: every collider, the walker's capsule and its controller. */
export function createPhysics(R: Rapier, world: World, feet: [number, number, number], opts?: BuildOpts): Physics {
  const build = physicsBuild(R, world, feet, opts);
  while (build.next());
  return build.done();
}

/** tiles: the land's height fields a side. stepEach: put each job's colliders in the
 *  scene-query tree as it goes (a step after every job), not all at the end in one step. */
export type BuildOpts = { tiles?: number; stepEach?: boolean };
export const TERRAIN_TILES = 8;

/**
 * The same build, one job per next() call (false once nothing is left), or as many as fit
 * in a budget per run(ms), so the page can yield to the browser between jobs and no single
 * task holds the main thread for long.
 */
export function physicsBuild(R: Rapier, world: World, feet: [number, number, number], opts: BuildOpts = {}) {
  const { tiles = TERRAIN_TILES, stepEach = true } = opts;
  const t0 = performance.now();
  const pw = new R.World({ x: 0, y: -9.81, z: 0 });
  const stageMs: Record<string, number> = {};
  let longestJobMs = 0;
  let workMs = 0;
  const made = colliderJobs(R, pw, world, tiles);
  // A step puts new colliders in the scene-query tree. One step over all of them at the end
  // was a 38 ms job; a step after each job only adds that job's.
  const jobs: Job[] = [];
  for (const j of made) {
    jobs.push(j);
    if (stepEach) jobs.push({ kind: "index", run: () => pw.step() });
  }
  if (!stepEach) jobs.push({ kind: "index", run: () => pw.step() });
  let i = 0;
  const lastMs: Record<string, number> = {};
  /** The next job's expected time: the last of its kind's (0 before the first). */
  const expectMs = () => (jobs[i] ? (lastMs[jobs[i].kind] ?? 0) : 0);
  const next = () => {
    const job = jobs[i++];
    if (!job) return false;
    const a = performance.now();
    job.run();
    const ms = performance.now() - a;
    workMs += ms;
    stageMs[job.kind] = (stageMs[job.kind] ?? 0) + ms;
    lastMs[job.kind] = ms;
    if (ms > longestJobMs) longestJobMs = ms;
    return i < jobs.length;
  };
  /** Runs jobs until budgetMs has gone (at least one); false once nothing is left. */
  const run = (budgetMs: number) => {
    const end = performance.now() + budgetMs;
    while (next()) if (performance.now() >= end) return true;
    return false;
  };
  const done = (): Physics => {
    while (next());
    // The walker: a free capsule, moved only by the controller (setTranslation takes effect
    // at once, so the world never needs stepping).
    const walker = pw.createCollider(
      R.ColliderDesc.capsule(CAPSULE.half, CAPSULE.radius)
        .setTranslation(feet[0], feet[1] + CAPSULE_LIFT, feet[2])
        .setCollisionGroups(groups(WALKER, SOLID)),
    );
    const controller = pw.createCharacterController(SKIN);
    controller.setUp({ x: 0, y: 1, z: 0 });
    controller.setSlideEnabled(true);
    controller.setMaxSlopeClimbAngle((MAX_CLIMB_DEG * Math.PI) / 180);
    controller.setMinSlopeSlideAngle((MAX_CLIMB_DEG * Math.PI) / 180);
    // No autostep: steps and rocks take the hop, as the PRD has it. The capsule's round foot
    // still rides over lips of a few centimetres. With autostep on (0.2 or 0.35 m) the
    // controller stepped onto rock shoulders too steep to stand on, slid off and stepped
    // again, so the walker bobbed at a rock's foot.
    controller.disableAutostep();
    controller.enableSnapToGround(0.4);
    controller.setApplyImpulsesToDynamicBodies(false);
    const counts = { colliders: pw.colliders.len(), rocks: world.rocks.length, boxes: world.boxes.length, wood: world.tree.wood.length, clumps: world.tree.clumps.length };
    return {
      R,
      world: pw,
      walker,
      controller,
      buildMs: workMs,
      spanMs: performance.now() - t0,
      longestJobMs,
      stageMs,
      counts,
      free: () => pw.free(),
    };
  };
  return { next, run, done, expectMs, jobs: jobs.length };
}

/** True for the tree's leaf clumps, which only the camera keeps out of. */
export function isCanopy(c: Collider): boolean {
  return ((c.collisionGroups() >>> 16) & CANOPY) !== 0;
}

/** A box standing upright, turned about the vertical: centre, half extents along (u, up, n),
 *  and u, its first axis across the ground (unit). */
export type WallBox = { c: [number, number, number]; half: [number, number, number]; u: [number, number] };

/**
 * Puts a rift's walls into a world: a doorway's posts (`post`: the walker keeps off them,
 * so it passes through the middle; the camera passes them by) or a window's pane (solid to
 * the walker and the camera alike). Returns what takes them out again. A step puts them in
 * the scene-query tree, as the build's jobs do.
 */
export function addWalls(ph: Physics, boxes: WallBox[], post: boolean): () => void {
  const R = ph.R;
  const made: Collider[] = [];
  for (const b of boxes) {
    // About y by a, x goes to (cos a, 0, −sin a): u.
    const a = Math.atan2(-b.u[1], b.u[0]);
    const desc = R.ColliderDesc.cuboid(b.half[0], b.half[1], b.half[2])
      .setTranslation(b.c[0], b.c[1], b.c[2])
      .setRotation({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) })
      .setCollisionGroups(groups(post ? POST : SOLID, 0xffff));
    made.push(ph.world.createCollider(desc));
  }
  ph.world.step();
  return () => {
    for (const c of made) ph.world.removeCollider(c, false);
    made.length = 0;
    ph.world.step();
  };
}
