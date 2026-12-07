import { edgeDistance } from "./edge.ts";
import { sampleFlora, worldHeight } from "./grid.ts";
import type { CamPose, Vec3, World } from "./types.ts";
import type { WorkerReply, WorkerRequest } from "./worker.ts";
import type { WorldParts } from "../engine/bake.ts";

// The main thread's side of the generator: a promise API over the worker, and a sampler
// over the world it sends back (the same bilinear heights the collider and the scorer use).

type Pending = {
  resolve: (r: WorkerReply) => void;
  reject: (e: Error) => void;
};
type Ask = WorkerRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;

export type WorldClient = ReturnType<typeof createWorldClient>;

export function createWorldClient() {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), {
    type: "module",
    name: "world",
  });
  const pending = new Map<number, Pending>();
  let next = 1;
  let readMs = 0;
  worker.onmessage = (ev: MessageEvent<WorkerReply>) => {
    // Reading data is where the main thread unpacks the reply (Chrome does it lazily).
    const t0 = performance.now();
    void ev.data;
    readMs = performance.now() - t0;
    const p = pending.get(ev.data.id);
    if (!p) return;
    pending.delete(ev.data.id);
    if (ev.data.ok) p.resolve(ev.data);
    else p.reject(new Error(ev.data.error));
  };
  worker.onerror = (ev) => {
    for (const p of pending.values()) p.reject(new Error(ev.message || "world worker failed"));
    pending.clear();
  };
  const ask = (msg: Ask) =>
    new Promise<WorkerReply>((resolve, reject) => {
      const id = next++;
      pending.set(id, { resolve, reject });
      worker.postMessage({ ...msg, id } as WorkerRequest);
    });
  // The world the queries are about: the current one, which the engine sets as it crosses.
  let seed = 0;
  let worlds = 0;
  const use = (s: number) => {
    seed = s >>> 0;
  };
  return {
    /** Points the queries (views, wide, sit, route, free) at a world by seed; the first world made is used until then. */
    use,
    /** Frees a world the worker keeps (the previous one, once its rift has healed). */
    async drop(s: number): Promise<void> {
      await ask({ type: "drop", seed: s });
    },
    /** Builds the world for a seed, and its tree's and props' geometry. ms is the worker's time
     *  for the generation alone; parts.ms for the geometry. */
    async generate(s: number, recipe?: string): Promise<{ world: World; ms: number; parts: WorldParts; readMs: number }> {
      const r = await ask({ type: "gen", seed: s, recipe });
      if (!worlds++) use(s);
      if (!("world" in r)) throw new Error("bad reply");
      return { world: r.world, ms: r.ms, parts: r.parts, readMs };
    },
    async views(): Promise<CamPose[]> {
      const r = await ask({ type: "views", seed });
      if (!("poses" in r)) throw new Error("bad reply");
      return r.poses;
    },
    async wide(fig: Vec3, facing: number): Promise<CamPose> {
      const r = await ask({ type: "wide", fig, facing, seed });
      if (!("pose" in r)) throw new Error("bad reply");
      return r.pose;
    },
    async sit(pos: Vec3, facing: number): Promise<CamPose> {
      const r = await ask({ type: "sit", pos, facing, seed });
      if (!("pose" in r)) throw new Error("bad reply");
      return r.pose;
    },
    /** Test hook only: a walkable route as flat x, z waypoints (null if none), and how long the worker took. */
    async route(from: [number, number], to: [number, number]): Promise<{ route: number[] | null; ms: number; expanded: number }> {
      const r = await ask({ type: "route", from, to, seed });
      if (!("route" in r)) throw new Error("bad reply");
      return { route: r.route, ms: r.ms, expanded: r.expanded };
    },
    /** Test hook only: the nearest spot a walker can stand, within reach metres. */
    async free(at: [number, number], reach = 12): Promise<[number, number] | null> {
      const r = await ask({ type: "free", at, reach, seed });
      if (!("free" in r)) throw new Error("bad reply");
      return r.free;
    },
    terminate: () => worker.terminate(),
  };
}

export type Ground = ReturnType<typeof createGround>;

/** CPU queries over a world: height, normal, slope, edge distance and the flora map. */
/** The ground of a world: its height, slope, edge and flora at a point. `bounds` are its
 *  near and far grids' lowest and highest heights (bake.ts heightBlocks, from the worker). */
export function createGround(world: World, bounds: { nearMin: number; nearMax: number; farMin: number; farMax: number }) {
  const near = world.near.h;
  const far = world.far.h;
  const height = (x: number, z: number) => worldHeight(near, far, x, z);
  const normal = (x: number, z: number): Vec3 => {
    const d = 0.625;
    const dx = height(x + d, z) - height(x - d, z);
    const dz = height(x, z + d) - height(x, z - d);
    const nx = -dx;
    const nz = -dz;
    const ny = 2 * d;
    const l = Math.hypot(nx, ny, nz);
    return [nx / l, ny / l, nz / l];
  };
  return {
    world,
    height,
    normal,
    /** Slope in degrees. */
    slope: (x: number, z: number) => (Math.acos(Math.min(1, normal(x, z)[1])) * 180) / Math.PI,
    /** Rounded-square distance from the centre with the seed's wobble: the core is e < 520. */
    edge: (x: number, z: number) => edgeDistance(world.edgeWobble, x, z),
    /** Flora map channel at a point, 0 to 1: 0 flowers, 1 lushness, 2 path distance (×8 m), 3 dryness. */
    flora: (x: number, z: number, channel: number) => sampleFlora(world.flora, x, z, channel),
    bounds,
  };
}
