import { captureViews, generate, sitShot, wideShot } from "./generate.ts";
import { LONE_TREE_MEADOW, RECIPES } from "./recipe.ts";
import type { Scene } from "./scorer.ts";
import type { CamPose, Vec3, World } from "./types.ts";

// The generator worker. It builds a world from a seed off the main thread and keeps it,
// with the scorer's view of it, for the questions the engine asks later (the idle wide
// shot, the sit shot, the look test's views). The big arrays go to the main thread as
// transferred copies: the worker's scene closures still read its own.

export type WorkerRequest =
  | { id: number; type: "gen"; seed: number; recipe?: string }
  | { id: number; type: "views" }
  | { id: number; type: "wide"; fig: Vec3; facing: number }
  | { id: number; type: "sit"; pos: Vec3; facing: number };

export type WorkerReply =
  | { id: number; ok: true; world: World; ms: number }
  | { id: number; ok: true; poses: CamPose[] }
  | { id: number; ok: true; pose: CamPose }
  | { id: number; ok: false; error: string };

type Port = {
  postMessage(message: WorkerReply, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
};
const port = self as unknown as Port;

let current: { world: World; scene: Scene } | null = null;

function shipped(w: World): { world: World; transfer: Transferable[] } {
  const world: World = {
    ...w,
    near: { h: w.near.h.slice(), tex: w.near.tex.slice() },
    far: { h: w.far.h.slice(), tex: w.far.tex.slice() },
    flora: w.flora.slice(),
    woods: w.woods.slice(),
  };
  const transfer = [world.near.h.buffer, world.near.tex.buffer, world.far.h.buffer, world.far.tex.buffer, world.flora.buffer, world.woods.buffer];
  return { world, transfer };
}

port.onmessage = (ev) => {
  const req = ev.data;
  try {
    if (req.type === "gen") {
      const t0 = performance.now();
      current = generate(req.seed >>> 0, (req.recipe && RECIPES[req.recipe]) || LONE_TREE_MEADOW);
      const { world, transfer } = shipped(current.world);
      port.postMessage({ id: req.id, ok: true, world, ms: performance.now() - t0 }, transfer);
      return;
    }
    if (!current) throw new Error("no world yet");
    if (req.type === "views") port.postMessage({ id: req.id, ok: true, poses: captureViews(current.scene, current.world) });
    else if (req.type === "wide") port.postMessage({ id: req.id, ok: true, pose: wideShot(current.scene, current.world, req.fig, req.facing) });
    else if (req.type === "sit") port.postMessage({ id: req.id, ok: true, pose: sitShot(current.scene, req.pos, req.facing) });
  } catch (e) {
    port.postMessage({ id: req.id, ok: false, error: e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e) });
  }
};
