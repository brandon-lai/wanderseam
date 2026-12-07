import type { PoiKind } from "./recipe.ts";

// The data one seed builds. Everything here is computed on the CPU in the generator worker
// with deterministic maths (dmath.ts), so the same seed gives the same bytes on any device;
// `hash` is FNV-1a over all of it. The GPU only adds dense visual scatter (grass blades,
// flower heads) on top.

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

/** A square grid of samples on vertices: n per side, spanning ±half metres. */
export type Grid = { n: number; half: number; step: number };

/** The walkable core's height field: 1.25 m cells, 1280 m across (the core is about 1 km). */
export const NEAR: Grid = { n: 1025, half: 640, step: 1.25 };
/** The painted horizon band, out to the mountains: 32 m cells, 16 km across. */
export const FAR: Grid = { n: 513, half: 8192, step: 32 };
/** Flora and wear map over the near grid (texels, not vertices). */
export const FLORA = { n: 1024, half: 640 };

/** The world's outline: a rounded square, `e` metres from the centre (see edge.ts). */
export const EDGE = {
  /** The walkable core's radius; the painting starts to run out past it. */
  core: 520,
  /** Where steering starts to turn you back, and where it has turned you fully. */
  steerFrom: 530,
  steerTo: 575,
  /** Nobody ever passes this. */
  clamp: 580,
  /** The bare canvas band, and where the painted horizon resumes. */
  canvasFrom: 575,
  canvasTo: 650,
  paintBack: 900,
  /**
   * The painting only runs out ahead of a viewer who comes near the edge: the un-painting
   * scales with the viewer's own edge distance across this range, so from inside the core
   * the land keeps its paint all the way to the horizon instead of showing a pale strip.
   */
  unpaint: [440, 545] as [number, number],
};

export type Segment = { a: Vec3; b: Vec3; ra: number; rb: number };
export type Clump = { c: Vec3; r: number; density: number; dapple: number; cards: number };
export type TreeModel = { base: Vec3; canopyCenter: Vec3; canopyRadii: Vec3; clumps: Clump[]; wood: Segment[] };

export type RockKind = "field" | "boulder" | "outcrop" | "cairn" | "wall" | "step";
export type Rock = {
  kind: RockKind;
  /** Centre of the rock's ellipsoid, world space. */
  c: Vec3;
  /** Ellipsoid radii before the yaw. */
  r: Vec3;
  yaw: number;
  /** Planes that cut the rock into faces, in the unit sphere's space: nx, ny, nz, d and a paint value per plane. */
  planes: number[];
  /** Collider points (world space, flattened xyz): a coarse cut icosphere. */
  hull: number[];
  /** Top of the rock above its centre, metres: for seats and the scorer. */
  top: number;
  /** Icosphere detail the renderer cuts: 3 for small stones, 4 for big ones, 5 for the boulder. */
  detail: number;
};

/** An oriented box collider (and the shape the renderer builds the prop from). */
export type Box = { kind: BoxKind; c: Vec3; half: Vec3; yaw: number };
export type BoxKind = "bench-seat" | "bench-back" | "bench-leg" | "gate-rail" | "gate-stile" | "post" | "pack" | "wall";

/** `facing` is a world azimuth, atan2(z, x), like every heading here. */
export type Poi = { kind: PoiKind; pos: Vec3; radius: number; facing: number; height: number };

export type SeatKind = "bench" | "rock" | "foot";
/** Where a sitter's hips go, and which way they face. `reach`: E takes the seat from within
 *  this far of `pos`, metres. `sides`: a rock's facings a sitter fits on (src/world/seats.ts). */
export type Seat = { kind: SeatKind; pos: Vec3; facing: number; poi: number; reach: number; sides?: number[] };

export type Accent = { poi: number; pos: Vec3; yaw: number; lean: number; color: number };

export type CamPose = { eye: Vec3; target: Vec3; fov: number; score: number };
export type Arrival = { figure: Vec3; facing: number; camera: CamPose };

/** Woodland cards in the horizon band, six floats each: x, y, z, size, tone, atlas variant. */
export type WoodsInstances = Float32Array;

export type WorldSummary = {
  seed: number;
  recipe: string;
  hour: number;
  nudge: number;
  sunDir: Vec3;
  accentColor: number;
  carried: string[];
  hash: string;
  genMs: number;
  stageMs: Record<string, number>;
};

export type World = WorldSummary & {
  /** Edge wobble: amplitudes and phases for k = 3..10 (edge.ts). */
  edgeWobble: { amp: number[]; phase: number[] };
  near: { h: Float32Array; tex: Uint16Array };
  far: { h: Float32Array; tex: Uint16Array };
  flora: Uint8Array;
  tree: TreeModel;
  rocks: Rock[];
  boxes: Box[];
  pois: Poi[];
  seats: Seat[];
  accent: Accent;
  /** The footpath's centreline, xyz every 2 m. */
  path: number[];
  /** Dry-stone walls: x, y (ground), z, wall height every 1.5 m, one array per unbroken run. */
  walls: number[][];
  woods: WoodsInstances;
  arrival: Arrival;
  /**
   * The exit anchor: where a rift from another world opens into this one, on level ground
   * with room all round, with the arrival's kind of composed shot (generate.ts, pickExit).
   * Not in the world's hash, which predates it.
   */
  exit: Arrival;
  /** Composed views for ?capture=1&view=N on the look test's fixed seed. */
  views: CamPose[];
};
