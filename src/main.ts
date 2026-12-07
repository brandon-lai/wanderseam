import * as THREE from "three/webgpu";
import { randomSeed, readSwitches, type Switches } from "./switches";
import { describeWorld } from "./play/describe";
import { createInput } from "./play/input";
import { createRig, fitFov, type Rig } from "./play/rig";
import { createPlayer, type Player } from "./play/player";
import { createHook, type HookApi } from "./play/hook";
import { physicsBuild, type Physics, type Rapier } from "./play/physics";
import { createRng } from "./world/rng";
import { createWorldClient } from "./world/client";
import { LONE_TREE_MEADOW, RECIPES, lookAt } from "./world/recipe";
import type { CamPose, Vec3, World } from "./world/types";
import { composeCloudShadows, createShared } from "./engine/paint";
import { blueNoise, canvasWeave, lowNoise, cloudShadowField, flowerAtlas, grassAtlas, groundStrokes, leafAtlas } from "./engine/textures";
import { stillVisAt } from "./engine/shadow";
import { buildWorldView, createKit, type WorldView } from "./engine/worldview";
import { frameBudget, type FrameBudget } from "./engine/budget";
import { createCharacter } from "./engine/character";
import { skyCloudAtlas, worldCloudAtlas } from "./engine/sky";
import { createPost } from "./engine/post";
import { createPortalPass, type Through } from "./engine/through";
import { obliqueNear } from "./play/portal";
import { createCrossing, doorPosts, insideLoop, type Crossing, type Place } from "./play/crossing";
import { createGlow, createHole, createLip, createStrokes } from "./engine/marks";
import { createKnife, type Knife, type RiftView } from "./play/knife";
import type { RiftFrame } from "./play/riftchecks";
import {
  LiveGpuTimer,
  PassInspector,
  amortized,
  amortizedPasses,
  budgetLines,
  collectGpu,
  gpuTimersAvailable,
  labelSteps,
  median,
  serialFrame,
  wallFrame,
  type LiveFrame,
  type PassTimes,
  type Step,
} from "./engine/perf";

// One world at a time, built from a seed by the generator in a worker (src/world), painted
// by the engine (src/engine). There is no HUD and no text in play: the page is the canvas.

// The canvas and the painterly passes run at no more than this many pixels. On a high-DPR
// screen the browser scales the finished painting up; the brush work is softer than a device
// pixel anyway.
const SCENE_PIXEL_CAP = 1.3e6;
const FROZEN_TIME = 7.3; // seconds of world time shown when motion is frozen
/** While the first world builds, the page is bare primed canvas; the painting fades in over it. */
const PAINT_IN_MS = 1400;
const PAINT_IN_REDUCED_MS = 400;
/** Under reduced motion a change of shot dips to bare canvas and back instead of moving. */
const CUT_OUT_MS = 180;
const CUT_IN_MS = 220;
/** Under reduced motion the figure's animation runs while it moves and this long after, then
 *  holds, so a still scene stops drawing frames. */
const SETTLE_S = 1.5;
/** The handover yields to the browser once a task has run this long, where it can. */
const SLICE_MS = 12;
/** The knife's strokes (segments, in one draw), its rifts' torn lips (vertices, in one
 *  draw), and each rift hole's vertices. */
const STROKE_CAP = 2048;
const LIP_CAP = 4096;
const HOLE_CAP = 512;
const HINT_KEY = "wanderseam.knifeHint";
const HINT_DELAY_MS = 1800;

/**
 * The first-run hint, the only text in play: how to draw the knife, then how to cut with
 * it. It goes for good after the first cut. Read out politely by screen readers.
 */
/** Steps `work` in idle time, a few milliseconds at a slice, so it never holds a frame. */
function warmInIdle(work: Generator<void, void, void>) {
  const idle = (cb: (d: { timeRemaining(): number }) => void) =>
    "requestIdleCallback" in window ? requestIdleCallback(cb, { timeout: 500 }) : setTimeout(() => cb({ timeRemaining: () => 4 }), 50);
  const slice = (d: { timeRemaining(): number }) => {
    const end = performance.now() + Math.min(4, Math.max(1, d.timeRemaining()));
    while (performance.now() < end) if (work.next().done) return;
    idle(slice);
  };
  idle(slice);
}

function showKnifeHint() {
  try {
    if (localStorage.getItem(HINT_KEY)) return null;
  } catch {
    /* storage blocked: show it every time */
  }
  const el = document.createElement("p");
  el.className = "hint";
  el.setAttribute("role", "status");
  const pad = () => (typeof navigator.getGamepads === "function" ? [...navigator.getGamepads()] : []).some((g) => g?.connected && g.mapping === "standard");
  let drawn = false;
  let gone = false;
  const text = () =>
    drawn ? (pad() ? "Flick the right stick to cut" : "Drag to cut, or press Space for a doorway") : pad() ? "Hold the left trigger to draw the knife" : "Hold right-click (or F) to draw the knife";
  const show = () => {
    if (!gone && el.textContent !== text()) el.textContent = text();
  };
  window.addEventListener("gamepadconnected", show);
  const timer = setTimeout(() => {
    show();
    document.querySelector("main")?.append(el);
  }, HINT_DELAY_MS);
  return {
    knife(on: boolean) {
      if (on === drawn) return;
      drawn = on;
      show();
    },
    done() {
      if (gone) return;
      gone = true;
      clearTimeout(timer);
      window.removeEventListener("gamepadconnected", show);
      try {
        localStorage.setItem(HINT_KEY, "1");
      } catch {
        /* ignore */
      }
      el.classList.add("gone");
      setTimeout(() => el.remove(), 700);
    },
  };
}

/** Gives the browser a turn (a frame can be drawn) between two pieces of main-thread work. */
const yieldToBrowser = () =>
  new Promise<void>((r) => {
    const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
    if (s?.yield) void s.yield().then(r);
    else setTimeout(r, 0);
  });

type PortalReport = {
  next: Record<string, unknown> | null;
  events: ({ type: string; t: number } & Record<string, unknown>)[];
  /** Sets the seeds the next worlds are (seen ones are skipped, as with &next=). A next world
   *  already warm that no rift shows yet is let go and the chain's first warmed instead. */
  chain?: (seeds: number[]) => { replaced: boolean; warming: boolean };
  /** The test tint on the next world's painting (linear RGB multipliers; [1, 1, 1] is none). */
  tint?: (rgb: [number, number, number]) => void;
  /** What shows through now: the rift, the far world, the map, the pass's CPU time. */
  state?: () => Record<string, unknown> | null;
  /** The frame as drawn against the far world drawn natively from the same (true) virtual
   *  camera, inside the portal mask; and the mask against the opening's outline on screen. */
  compare?: () => Promise<Record<string, unknown> | null>;
};
/** Milliseconds of a frame the next world's warm-up may take, after the frame is drawn. */
const WARM_MS = 1.5;

/** A role mesh's instance count (grass, woods, leaves, clouds, flowers: worldview.ts gives
 *  each role one uuid, `roles`), or undefined for any other object. */
const drawCount = (o: THREE.Object3D, roles: Record<string, string>) => {
  if (!Object.values(roles).includes(o.uuid)) return undefined;
  return (o as unknown as { count: number }).count;
};
/** three keys a plain mesh's shader by its uuid only while it draws more than one instance,
 *  so a compile or prime made while a role mesh draws 0 or 1 (WebGL2 flowers before their
 *  first cull) would not be the one its frames use: draw at least 2 while compiling and priming. */
const liftCount = (o: THREE.Object3D, roles: Record<string, string>, exact = false) => {
  const c = drawCount(o, roles);
  if (c !== undefined && (c < 2 || exact)) (o as unknown as { count: number }).count = 2;
};

type Bench = {
  backend: string;
  frames: number;
  drawingBuffer: [number, number];
  scene: [number, number];
  /** How `medians` was timed: GPU timestamps (WebGPU), or each pass run 30 times between
   *  two fence waits (WebGL2, whose timer queries don't time one pass; see engine/perf.ts). */
  timer: "timestamp-query" | "fence-amortized";
  /** Wall time of one pipelined frame, from the first encode to the GPU going idle. */
  frameWall: number;
  /** Milliseconds per frame with 30 frames in flight between two GPU waits. */
  frameAmortized: number;
  /** Per-pass amortized times on either backend (on WebGPU, a cross-check of `medians`). */
  amortized: PassTimes;
  medians: PassTimes & {
    scene: number;
    sky: number;
    post: number;
    total: number;
  };
};

type WS = {
  ready: boolean;
  backend: "WebGPU" | "WebGL2" | "still" | "starting";
  painterly: boolean;
  frame: number;
  paused: boolean;
  stage: string;
  error?: string;
  stats?: Record<string, unknown>;
  /** The world's seed, layout hash and generation time in the worker (ms). */
  seed?: number;
  hash?: string;
  genMs?: number;
  /** The worker's time for the tree's and props' geometry, after the generator (engine/bake.ts). */
  partsMs?: number;
  /** The portals: the next world's warm-up report, and the events (warm, ready, …). */
  portal?: PortalReport;
  perf?: PassTimes;
  /** ?perf=1 on WebGPU: medians over the last 120 live frames, each pass charged only the GPU
   *  time it adds after the passes before it (engine/perf.ts, LiveGpuTimer). */
  perfLive?: { passes: PassTimes; busy: number; span: number; frames: number };
  /** ?perf=1 on WebGPU: every live frame's GPU timeline since the last call (at most a minute's). */
  perfFrames?: () => LiveFrame[];
  bench?: (frames?: number) => Promise<Bench>;
  /** One frame at the drawing-buffer size, read back from a render target, as a PNG data URL. */
  grab?: () => Promise<string>;
  setBrush?: (b: number) => void;
  /** Play mode: from the world's arrival on the main thread to the walker taking over. */
  handover?: Handover;
  /** The test hook: plays through the player's own input path and reads what happened
   *  (src/play/hook.ts; README, "The test hook"). */
  play?: HookApi;
};

type Handover = {
  /** From the worker's world arriving to the walker live, and from the first frame to it. */
  worldToPlayMs: number;
  physicsMs: number;
  rapierInitMs: number;
  physics: {
    buildMs: number;
    spanMs: number;
    longestJobMs: number;
    stageMs: Record<string, number>;
    counts: Record<string, number>;
    jobs: number;
  };
  /** False where the browser has no Long Tasks API (the numbers below are then 0). */
  longTaskApi: boolean;
  longestTaskMs: number;
  longestPhysicsTaskMs: number;
  /** The longest stretch of the handover's own work between two yields up to the first
   *  frame (the Long Tasks API only sees tasks over 50 ms). */
  longestStepMs: number;
  /** How long the page, its renderer and textures ready, waited for the worker's world. */
  waitedForWorldMs: number;
  /** Every long task (over 50 ms) in the handover, ms after the world arrived. */
  longTasks: { at: number; ms: number }[];
  /** Main-thread time per step from the world's arrival to the first frame, in order. */
  mainMs: Record<string, number>;
};

declare global {
  interface Window {
    __ws: WS;
  }
}

const ws: WS = {
  ready: false,
  backend: "starting",
  painterly: true,
  frame: 0,
  paused: false,
  stage: "boot",
};
window.__ws = ws;

function showStill(reason: string) {
  const canvas = document.getElementById("world");
  const still = document.getElementById("still");
  if (canvas) canvas.hidden = true;
  if (still) still.hidden = false;
  ws.backend = "still";
  ws.error = reason;
  ws.stage = "ready";
  ws.ready = true;
}

async function hasWebGPU(): Promise<boolean> {
  try {
    const gpu = (
      navigator as Navigator & {
        gpu?: { requestAdapter: () => Promise<unknown> };
      }
    ).gpu;
    return !!gpu && !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

function hasWebGL2(): boolean {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

async function start(sw: Switches) {
  if (sw.still) return showStill("still requested");
  const webgpu = !sw.gl2 && (await hasWebGPU());
  if (!webgpu && !hasWebGL2()) return showStill("no WebGPU or WebGL2");

  const canvas = document.getElementById("world") as HTMLCanvasElement;
  // The page shows bare primed canvas (world.css) until the first frame is painted.
  canvas.style.opacity = "0";
  // The world builds in its worker while the renderer starts and the brushes are made.
  ws.stage = "world";
  const client = createWorldClient();
  const built = client.generate(sw.seed);
  const viewsP = sw.capture ? built.then(() => client.views()) : null;
  // Rapier (WASM, about 1.7 MB gzipped) downloads while the world builds. It's started only
  // after the first frame is on screen, and the walker waits for it; the painting doesn't.
  const rapierMod = sw.capture ? null : import("@dimforge/rapier3d-compat");
  rapierMod?.catch(() => {});
  // Long tasks on the main thread, for the handover's longest (ws.handover).
  const longTasks: { at: number; ms: number }[] = [];
  let taskObserver: PerformanceObserver | null = null;
  try {
    taskObserver = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) longTasks.push({ at: e.startTime, ms: e.duration });
    });
    taskObserver.observe({ type: "longtask", buffered: true });
  } catch {
    taskObserver = null;
  }
  const painterly = sw.painterly;
  ws.painterly = painterly;
  const renderer = new THREE.WebGPURenderer({
    canvas,
    antialias: !painterly,
    // The sky covers every pixel, so the canvas is opaque. Otherwise alpha-to-coverage edges
    // (alpha below 1) let the page show through the control's foliage.
    alpha: false,
    forceWebGL: !webgpu,
    // WebGPU only: WebGL2 timer queries don't time one pass in Chrome on a Mac (engine/perf.ts).
    trackTimestamp: sw.perf && webgpu,
    powerPreference: "high-performance",
  });
  ws.stage = "renderer";
  await renderer.init();
  const isWebGPU = !!(renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend;
  ws.backend = isWebGPU ? "WebGPU" : "WebGL2";
  (window as unknown as { __wsRenderer: unknown }).__wsRenderer = renderer;
  const inspector = new PassInspector();
  if (sw.perf) renderer.inspector = inspector;

  if (painterly) {
    // The composite writes display-ready sRGB itself.
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  }
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);

  ws.stage = "textures";
  const tex = {
    grass: grassAtlas(sw.seed ^ 0x9e37),
    leaf: leafAtlas(sw.seed ^ 0x51ed),
    flower: flowerAtlas(sw.seed ^ 0x2f1b),
    strokes: groundStrokes(sw.seed ^ 0x7c15),
    weave: canvasWeave(sw.seed ^ 0x0b5e),
    noise: lowNoise(sw.seed ^ 0x51a7),
    blue: blueNoise(),
  };
  // The cumulus sprites hang on the seed alone: built now, while the worker makes the world,
  // they're off the handover (a tenth of a second of main thread).
  await yieldToBrowser();
  const cloudSprites = skyCloudAtlas(sw.seed);
  ws.stage = "world";
  const waitT0 = performance.now();
  const { world, ms: genMs, parts } = await built;
  const worldAt = performance.now();
  // Time the page sat idle waiting for the worker: zero would mean its own work held the world back.
  const waitedMs = worldAt - waitT0;
  // Main-thread laps through the handover, for the report (see Handover.mainMs).
  const laps: [string, number][] = [];
  let lapT = worldAt;
  let away = 0;
  const lap = (name: string) => {
    const t = performance.now();
    laps.push([name, t - lapT - away]);
    lapT = t;
    away = 0;
  };
  // A yield between the heavy steps, so no one task holds the page while the world is
  // handed over (Handover.longestTaskMs). The laps leave out the time spent away.
  let taskT = worldAt;
  let longestStep = 0;
  const breathe = async () => {
    const t = performance.now();
    longestStep = Math.max(longestStep, t - taskT);
    await yieldToBrowser();
    taskT = performance.now();
    away += taskT - t;
  };
  // Inside a long step: yields once the current task has run SLICE_MS.
  const slice = () => (performance.now() - taskT < SLICE_MS ? Promise.resolve() : breathe());
  ws.seed = world.seed;
  ws.hash = world.hash;
  ws.genMs = genMs;
  ws.partsMs = parts.ms;
  canvas.setAttribute("aria-label", describeWorld(world));
  const recipe = RECIPES[world.recipe] ?? LONE_TREE_MEADOW;
  const cloudField = cloudShadowField(sw.seed ^ 0x3c6e, recipe.sky.cover);
  const look = lookAt(recipe, world.hour, world.accentColor);
  const rng = createRng(world.seed).fork("scene");
  const s = createShared(look, { painterly });
  s.noise = tex.noise;
  s.clouds = { texture: cloudField.texture };
  lap("look");
  await breathe();
  ws.stage = "kit";
  const steps0 = { slice, breathe, lap };
  const { kit, gpu } = await createKit(
    renderer,
    s,
    world,
    tex,
    {
      painterly,
      webgpu: isWebGPU,
      hole: sw.hole,
      flowers: sw.flowers !== 0 && sw.flora,
      cloudAtlas: world.seed === sw.seed ? cloudSprites : worldCloudAtlas(rng.fork("sky")),
    },
    recipe,
    steps0,
  );
  const { maps, groundShadow, sunShadow } = kit;
  const sunAt = sunShadow?.at;
  ws.stage = "scene";
  const view = await buildWorldView(kit, world, recipe, {
    ...steps0,
    gpu,
    parts,
  });
  const { ground, scene, terrain, tree, woods, sky } = view;
  // The camera's world: the first until a rift is crossed. Its physics arrives at the handover.
  let cur: Place = { seed: world.seed, world, view, physics: null as unknown as Physics, readyMs: 0 };
  const grass = { mesh: view.grass, tufts: kit.grass.tufts };
  const flowers =
    view.flowers && kit.flowers
      ? {
          ...view.flowers,
          computeNodes: kit.flowers.computeNodes,
          count: kit.flowers.count,
        }
      : null;
  // ?flora=0, a planted frame for the gate's judges: bare ground, no grass and no flowers.
  grass.mesh.visible = sw.flora;
  const treeBase = world.tree.base;
  // Cloud shadows, phased for the view the player opens on (at the real aspect; in capture
  // mode the requested view): its foreground in shade, the tree, the points of interest and
  // the figure in sun. fitView() calls this while the view is still composed.
  const phaseClouds = (eye: Vec3, target: Vec3, time: number) => {
    const keepLit: [number, number][] = [
      [treeBase[0], treeBase[2]],
      [world.arrival.figure[0], world.arrival.figure[2]],
      ...world.pois.map((p) => [p.pos[0], p.pos[2]] as [number, number]),
    ];
    for (let i = 0; i < 8; i++) keepLit.push([treeBase[0] + 14 * Math.cos((i * Math.PI) / 4), treeBase[2] + 14 * Math.sin((i * Math.PI) / 4)]);
    const off = composeCloudShadows(cloudField.sample, [eye[0], eye[2]], [target[0], target[2]], keepLit, time);
    view.cloudOffset.set(off[0], off[1]);
    s.u.cloudOffset.value.set(off[0], off[1]);
  };
  // The walker, standing at the arrival spot facing the view. Its model faces +z; facing
  // is an azimuth, atan2(z, x).
  const character = createCharacter(s, {
    sunAt,
    stillVis: stillVisAt(groundShadow, s.u.sunDir, maps.height),
  });
  character.object.position.set(...world.arrival.figure);
  character.object.rotation.y = Math.PI / 2 - world.arrival.facing;
  const idle = { speed: 0, grounded: true, sit: 0, seat: 0 };
  character.setStill(idle, FROZEN_TIME);
  if (sunShadow) sunShadow.cast(character.mesh);
  const shadowFocus = new THREE.Vector3(...world.arrival.figure);
  scene.add(character.object);
  lap("character");
  // On WebGL2 the sky draws inside the world pass. Each render() into the multisampled
  // scene target ends in a resolve, so a separate sky pass made ANGLE store, resolve and
  // reload the 4x attachments: about 0.8 ms of the sky's 1.2 ms on this Mac. Drawn after
  // the world's opaque objects (the dome) and as the only transparent ones (the clouds),
  // it composites exactly as its own pass does. WebGPU keeps the separate pass.
  await breathe();
  const skyInWorld = !isWebGPU;
  if (skyInWorld) {
    sky.dome.renderOrder = 10;
    scene.add(sky.dome, sky.clouds);
  }
  // The knife's marks and rifts. The aim's glow, the strokes and the torn lips are
  // transparent and write no depth, so on WebGPU they draw in the sky's pass (after the
  // dome, which would otherwise paint over any seen against the sky); the holes are opaque
  // and write depth, in the world's.
  const strokes = createStrokes(s, STROKE_CAP);
  const lip = createLip(s, LIP_CAP);
  const glow = createGlow(s);
  const holes = [createHole(s, HOLE_CAP, "rift-0", isWebGPU), createHole(s, HOLE_CAP, "rift-1", isWebGPU)] as [ReturnType<typeof createHole>, ReturnType<typeof createHole>];
  (skyInWorld ? scene : sky.scene).add(glow.mesh, lip.mesh, strokes.mesh);
  scene.add(holes[0].mesh, holes[1].mesh);

  if (!painterly) {
    // The control: plain three.js lighting, a sun and a hemisphere light.
    const lin = (c: number[]) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);
    const sun = new THREE.DirectionalLight(lin(look.sun), 3.2);
    sun.position.copy(s.sunDir).multiplyScalar(100);
    const hemi = new THREE.HemisphereLight(lin(look.skyMid), lin(look.grassDeep[0]), 1.1);
    scene.add(sun, sun.target, hemi);
    // Where the clouds render in the sky's own scene, they need the same lights there, or
    // the control's standard material draws them black.
    if (!skyInWorld) sky.scene.add(sun.clone(), hemi.clone());
  }

  const frozen = sw.capture || sw.reducedMotion;
  const clock = new THREE.Timer();
  let worldTime = FROZEN_TIME;
  // Set whenever something on screen changes outside the camera and the clock (see the loop).
  let dirty = true;
  const invalidate = () => {
    dirty = true;
  };
  // The walker arrives once Rapier has loaded and the colliders are built (after the first
  // frame is on screen); until then the arrival view holds.
  let play: { player: Player; physics: Physics } | null = null;
  let crossing: Crossing | null = null;
  // The figure's root in the camera's world (once it has crossed ahead of the camera, mapped back).
  const figureAt = (): Vec3 => (play ? (crossing ? crossing.toCam(play.player.shown.root) : play.player.shown.root) : world.arrival.figure);

  // Under reduced motion a change of shot is a cut: the painting dips to bare canvas, the
  // camera jumps while nothing shows, and the painting comes back. A second cut asked for
  // during a dip replaces the first.
  let cutApply: (() => void) | null = null;
  let cutting = false;
  /** The cut has moved the camera and the painting is still bare canvas. */
  let cutHidden = false;
  const dip = (apply: () => void) => {
    cutApply = apply;
    if (cutting) return;
    cutting = true;
    const from = getComputedStyle(canvas).opacity;
    const out = canvas.animate([{ opacity: from }, { opacity: 0 }], {
      duration: CUT_OUT_MS,
      easing: "ease-out",
      fill: "forwards",
    });
    out.onfinish = () => {
      cutApply?.();
      cutApply = null;
      cutHidden = true;
      invalidate();
      // Two frames, so the new view has been drawn before the painting comes back.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          canvas.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: CUT_IN_MS,
            easing: "ease-out",
          });
          out.cancel();
          cutting = false;
          cutHidden = false;
        }),
      );
    };
  };

  // The camera. The arrival view is the generator's composed one (PRD rule 6); in capture
  // mode, the look test's view N on its fixed seed, held still. In play the rig
  // (src/play/rig.ts) drives it: the arrival, then the follow camera and its shots.
  const views = viewsP ? await viewsP : null;
  const viewIndex = sw.view ?? 0;
  const pose: CamPose = views ? views[Math.min(viewIndex, views.length - 1)] : world.arrival.camera;
  const camera = new THREE.PerspectiveCamera(pose.fov, 1, 0.3, 12000);
  camera.position.set(...pose.eye);
  camera.lookAt(...pose.target);
  const rig: Rig | null = sw.capture
    ? null
    : createRig({
        camera,
        height: (x, z) => cur.view.ground.height(x, z),
        reduced: sw.reducedMotion,
        cut: dip,
        guard: (eye) => crossing?.guard(eye),
        pane: (a, b) => crossing?.pane(a, b) ?? null,
      });
  rig?.open(pose, world.arrival.figure);
  // resize() calls this. A composed view keeps its pose and fits its field of view to the
  // frame's shape; its cloud shadows are phased for it at the real aspect.
  const fitView = (aspect: number) => {
    if (!rig) {
      camera.fov = fitFov(pose.fov, aspect);
      phaseClouds(pose.eye, pose.target, worldTime);
      camera.position.set(...pose.eye);
      camera.lookAt(...pose.target);
      return;
    }
    if (rig.mode === "arrival") phaseClouds(pose.eye, pose.target, worldTime);
    rig.update(0, figureAt(), [0, 0], [0, 0], 0, aspect);
  };

  const figGroup = new THREE.Group();
  figGroup.name = "figure:through";
  figGroup.matrixAutoUpdate = false;
  const figClip = new THREE.Vector4();
  const post = painterly ? createPost(s, { weave: tex.weave, strokes: tex.strokes, noise: tex.noise }, { brush: sw.brush ?? look.brush }) : null;
  // The next world's chain, for the portal (engine/through.ts): made like the first and
  // sharing its MRT, painted with its own grade.
  const far = post ? createPost(s, { weave: tex.weave, strokes: tex.strokes, noise: tex.noise }, { brush: sw.brush ?? look.brush, mrt: post.mrt }) : null;
  const portalPass =
    post && far
      ? createPortalPass({
          renderer,
          s,
          post,
          far,
          sunShadow,
          computeNodes: () => kit.flowers?.computeNodes ?? null,
          skyInWorld,
          focus: shadowFocus,
          // The figure is drawn in the far world too while it threads a doorway, mapped
          // there and whole (the oblique near plane cuts the part still on this side).
          enter: (t) => {
            if (!crossing?.threading) return;
            figGroup.matrix.copy(t.portal.M);
            figGroup.matrixWorldNeedsUpdate = true;
            t.view.scene.add(figGroup);
            figGroup.add(character.object);
            figClip.copy(character.clip.value);
            character.clip.value.set(0, 0, 0, 1);
          },
          leave: () => {
            if (!figGroup.parent) return;
            figGroup.parent.remove(figGroup);
            cur.view.scene.add(character.object);
            character.clip.value.copy(figClip);
          },
        })
      : null;
  if (sw.crossPlant === "mirror" && post) post.uniforms.portalFlip.value = 1;
  ws.setBrush = (b: number) => {
    post?.setBrush(Math.max(0, Math.min(1, b)));
    far?.setBrush(Math.max(0, Math.min(1, b)));
    invalidate();
  };

  const buffer = new THREE.Vector2();
  let sceneH = 1;
  const resize = () => {
    const cssW = window.innerWidth;
    const cssH = window.innerHeight;
    const auto = Math.min(1, Math.sqrt(SCENE_PIXEL_CAP / (cssW * dpr * cssH * dpr)));
    const scale = sw.scale ?? auto;
    renderer.setPixelRatio(dpr * scale);
    renderer.setSize(cssW, cssH, false);
    renderer.getDrawingBufferSize(buffer);
    camera.aspect = buffer.x / buffer.y;
    fitView(camera.aspect);
    camera.updateProjectionMatrix();
    post?.setSize(buffer.x, buffer.y);
    portalPass?.setSize(buffer.x, buffer.y);
    sceneH = buffer.y;
    ws.stats = {
      ...(ws.stats ?? {}),
      drawingBuffer: [buffer.x, buffer.y],
      scene: [buffer.x, buffer.y],
      scale,
      dpr,
    };
  };
  resize();
  window.addEventListener("resize", resize);

  const basis = {
    x: new THREE.Vector3(),
    y: new THREE.Vector3(),
    z: new THREE.Vector3(),
  };

  // Play: the input, read once a frame; the player (walker, figure, sit, idle) once physics
  // has arrived; the rig every frame. simMs keeps each frame's main-thread simulation time
  // (input, physics steps, the figure's animation, the camera's sweeps), for the speed table.
  const input = rig ? createInput(canvas) : null;
  const knife: Knife | null = rig
    ? createKnife({
        camera,
        heading: () => rig.heading(),
        feet: figureAt,
        groundAt: (x, z) => cur.view.ground.height(x, z),
        physics: () => (play ? cur.physics : null),
        canStitch: () => crossing?.canStitch() ?? true,
        ready: () => crossing?.ready ?? true,
        strokes,
        lip,
        glow,
        holes,
        reduced: sw.reducedMotion,
        pxScale: () => sceneH / 900,
        plant: sw.knifePlant,
      })
    : null;
  // Planted faults (&cross=) the gate's measures must catch; none is on by default.
  const plant = sw.crossPlant;
  /** Planted (high, sunk): the figure is shown off the ground until then (ms). */
  let liftUntil = 0;
  /** Planted (blank): the next frame is a flat colour. */
  let blankNext = false;
  /** Planted (free): the world freed at the camera's crossing, while its rift still shows. */
  let plantFreed = -1;
  /** Draw calls in the last drawn frame. */
  let lastDraws = 0;
  const extraV = new THREE.Vector3();
  const extraRow = (): number[] => {
    const st = crossing?.state();
    const w = play?.player.walker.state;
    const o = character.object;
    o.getWorldPosition(extraV);
    extraV.applyMatrix4(camera.matrixWorldInverse);
    const camYaw = Math.atan2(-camera.matrixWorld.elements[10], -camera.matrixWorld.elements[8]);
    const figYaw = Math.atan2(Math.cos(o.rotation.y), Math.sin(o.rotation.y));
    let rel = ((figYaw - camYaw) * 180) / Math.PI;
    rel -= Math.round(rel / 360) * 360;
    // The figure's clip plane against the open rift's (the same plane while it threads).
    let clipOff = NaN;
    const c = character.clip.value;
    const r = knife?.open;
    if (r && (c.x !== 0 || c.z !== 0)) clipOff = c.x * r.frame.o[0] + c.y * r.frame.o[1] + c.z * r.frame.o[2] + c.w;
    const sw3 = st?.swaps;
    return [
      cur.seed,
      crossing?.figure === "there" ? 1 : 0,
      sw3?.figure ?? 0,
      sw3?.camera ?? 0,
      sw3?.back ?? 0,
      extraV.x,
      extraV.y,
      extraV.z,
      rel,
      w ? w.vy : NaN,
      w?.grounded ? 1 : 0,
      play ? play.player.heightShown : 0,
      rig?.door ?? 0,
      holes.some((h) => h.portal.value === 1) ? 1 : 0,
      portalPass && through ? portalPass.ms : 0,
      st?.s ?? NaN,
      clipOff,
      lastDraws,
    ];
  };
  const hook = createHook({
    canvas,
    camera,
    rig,
    input,
    world: () => (crossing?.figPlace() ?? cur).world,
    ground: () => (crossing?.figPlace() ?? cur).view.ground,
    camWorld: () => cur.world,
    camGround: () => cur.view.ground,
    figureInCam: figureAt,
    client,
    play: () => play,
    knife,
    invalidate,
    stage: () => ws.stage,
    rifts: () => riftFrame(),
    hidden: () => cutHidden,
    leaning: () => crossing?.peeking ?? false,
    extra: {
      columns: ["camSeed", "side", "swapsF", "swapsC", "swapsB", "figVX", "figVY", "figVZ", "figYawDeg", "vy", "grounded", "heightOff", "door", "portal", "portalMs", "riftS", "clipOff", "draws"],
      row: () => extraRow(),
    },
  });

  ws.play = hook.api;
  const simMs: number[] = [];
  let lastSimMs = 0;
  let settle = 0;
  const lastShown = { x: NaN, y: NaN, z: NaN, f: NaN, sit: -1 };
  let knifeChanged = false;
  let hint: ReturnType<typeof showKnifeHint> = null;
  /** Lets go of worlds nothing needs any more (set at the handover). */
  let tidy = () => {};
  const stepPlay = (dt: number): boolean => {
    if (!rig || !input) return false;
    // The test hook's pilot sets its virtual pad before the input reads it, as a pad would.
    hook.tick(dt);
    const t0 = performance.now();
    const intent = input.read(dt);
    let changed: boolean;
    if (play) {
      const { player } = play;
      const cx = crossing!;
      // Mid-crossing the knife stays sheathed: a cut would seal the rift being crossed.
      if (cx.busy) {
        intent.knife = false;
        intent.stroke = [];
        intent.quickCut = null;
      }
      // The knife first: a cut that lands holds the world still for its hit-stop, the
      // figure and the camera with it.
      const k = knife!.update(dt, intent);
      knifeChanged = k.changed;
      const pdt = k.held ? 0 : dt;
      cx.beforePlayer();
      player.update(pdt, intent);
      cx.afterPlayer(pdt);
      const placeFigure = () => {
        player.apply();
        if (cx.figure === "there") {
          // Ahead of the camera through a rift: shown where it is seen, through the hole.
          const p = cx.toCam(player.shown.root);
          character.object.position.set(p[0], p[1], p[2]);
          character.object.rotation.y = Math.PI / 2 - (player.shown.facing - cx.yaw);
        }
        if (liftUntil > performance.now()) character.object.position.y += plant === "high" ? 0.15 : -0.15;
      };
      placeFigure();
      cx.door(pdt);
      cx.clip(character.clip.value);
      let root = figureAt();
      const facing = player.shown.facing - cx.yaw;
      const m = player.motion;
      // Moves under 0.1 mm don't count (Rapier works in 32-bit floats, so a walker standing
      // still can wobble by about that much), but they add up until they do.
      const near = (a: number, b: number) => Math.abs(a - b) < 1e-4;
      const figMoved = !near(root[0], lastShown.x) || !near(root[1], lastShown.y) || !near(root[2], lastShown.z) || !near(facing, lastShown.f) || m.sit !== lastShown.sit;
      if (figMoved) {
        lastShown.x = root[0];
        lastShown.y = root[1];
        lastShown.z = root[2];
        lastShown.f = facing;
        lastShown.sit = m.sit;
      }
      // Under reduced motion the world holds still, and the figure's own idle motion with it:
      // it animates while it moves and for a moment after, then holds its pose.
      const km = knife!.motion;
      const knifeMoved = km.knife !== m.knife || km.slash < 1 || km.refused !== m.refused;
      m.knife = km.knife;
      m.slash = km.slash;
      m.refused = km.refused;
      // Leaning in at a window (under reduced motion the camera cuts in; the figure stands).
      m.lean = cx.peeking && !sw.reducedMotion ? 1 : 0;
      if (figMoved || knifeMoved || m.speed > 0.01 || !m.grounded) settle = 0;
      else settle += dt;
      const animate = !sw.reducedMotion || settle < SETTLE_S;
      if (animate) character.update(pdt, m);
      const wv = player.walker.state.vel;
      const cy = Math.cos(-cx.yaw);
      const sy = Math.sin(-cx.yaw);
      const vel: [number, number] = player.sitting ? [0, 0] : [wv[0] * cy - wv[1] * sy, wv[0] * sy + wv[1] * cy];
      const moved = rig.update(pdt, root, vel, intent.look, intent.zoom, camera.aspect);
      const lagging = cx.figure === "there";
      cx.afterRig();
      if (lagging && (cx.figure as string) === "here") {
        // The camera followed through this frame: the figure is in its world now, and the
        // clip plane is the rift behind's.
        placeFigure();
        cx.clip(character.clip.value);
        root = figureAt();
      }
      tidy();
      const posed = hook.applyPose();
      shadowFocus.set(root[0], root[1], root[2]);
      changed = moved || figMoved || animate || posed || knifeChanged;
      if (hint) {
        hint.knife(intent.knife);
        if (knife!.cuts > 0) hint.done();
      }
    } else {
      // Physics is still on its way: the arrival holds, and the figure idles.
      if (!frozen) character.update(dt, idle);
      changed = rig.update(dt, world.arrival.figure, [0, 0], [0, 0], 0, camera.aspect);
    }
    // The hook's own checks run inside the physics steps; their time isn't the game's.
    lastSimMs = performance.now() - t0 - hook.takeCheckMs();
    simMs.push(lastSimMs);
    if (simMs.length > 600) simMs.shift();
    return changed;
  };

  // Advances time and the play; says whether anything on screen can have changed.
  const advance = (now?: number) => {
    // The frame's own timestamp, not the time this code happens to run: the gaps between
    // vsyncs are even, so the walker's fixed steps fall one to a frame.
    clock.update(now);
    const dt = Math.max(0, Math.min(clock.getDelta(), 0.1));
    let changed = false;
    if (!frozen) {
      // The knife's hit-stop holds the world's clock too (the wind, the clouds).
      if (!knife?.holding) worldTime += dt;
      changed = true;
    }
    if (rig) changed = stepPlay(dt) || changed;
    else if (!frozen) character.update(dt, idle);
    return changed;
  };

  const updateFrame = () => {
    s.u.time.value = worldTime;
    camera.updateMatrixWorld();
    camera.matrixWorld.extractBasis(basis.x, basis.y, basis.z);
    s.u.camRight.value.copy(basis.x);
    s.u.camUp.value.copy(basis.y);
    s.u.camForward.value.copy(basis.z).negate();
    s.u.pixelScale.value = sceneH / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    // The kit's slots and uniforms point at this world (a warm-up's bake may have pointed
    // them at the next), then its per-camera work.
    cur.view.bind();
    cur.view.update(camera);
    sunShadow?.focus(shadowFocus);
  };

  // The portal: the open rift (or the one healing, while its hole still shows) onto the
  // world its link shows (crossing.ts). The link is made when a rift opens onto the next
  // world once that is ready, and turned around when the camera crosses.
  let nextPlace: Place | null = null;
  let through: (Through & { rift: number; seed: number }) | null = null;
  // The far world draws only while the opening (with its lip) is in view from its front:
  // from behind, the hole shows this world (one-sided), and off screen it shows nothing.
  const viewFrustum = new THREE.Frustum();
  const viewPV = new THREE.Matrix4();
  const viewPts = [0, 1, 2, 3].map(() => new THREE.Vector3());
  const riftInView = (r: RiftView) => {
    const f = r.frame;
    const e = camera.position;
    if ((e.x - f.o[0]) * f.n[0] + (e.z - f.o[2]) * f.n[1] < 0 || r.loopN < 3) return false;
    // The opening's bounds on its plane, and its lip, as a rectangle: in view unless all four
    // corners are outside one side of the frustum.
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (let i = 0; i < r.loopN; i++) {
      u0 = Math.min(u0, r.loop[i * 2]);
      u1 = Math.max(u1, r.loop[i * 2]);
      v0 = Math.min(v0, r.loop[i * 2 + 1]);
      v1 = Math.max(v1, r.loop[i * 2 + 1]);
    }
    const m = 0.3;
    [
      [u0 - m, v0 - m],
      [u1 + m, v0 - m],
      [u0 - m, v1 + m],
      [u1 + m, v1 + m],
    ].forEach(([a, v], i) => viewPts[i].set(f.o[0] + f.u[0] * a, f.o[1] + v, f.o[2] + f.u[1] * a));
    viewPV.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    viewFrustum.setFromProjectionMatrix(viewPV, camera.coordinateSystem);
    // The sides only: the hole draws at the near plane when it is nearer (its depth is
    // clamped there), so an opening just inside the near distance still fills the view.
    for (let i = 0; i < 4; i++) if (!viewPts.some((p) => viewFrustum.planes[i].distanceToPoint(p) >= 0)) return false;
    return true;
  };
  // Whether everything the camera sees lies through the rift: the camera just in front of
  // the opening and each corner of its near plane beyond the rift's plane, its ray crossing
  // the plane inside the opening. Then the hole, held on the near plane and partly behind the
  // camera, can't mark the mask whole: the whole frame is the far world's.
  const nearCorner = new THREE.Vector3();
  const allThrough = (r: RiftView) => {
    const f = r.frame;
    const e = camera.position;
    const s0 = (e.x - f.o[0]) * f.n[0] + (e.z - f.o[2]) * f.n[1];
    if (s0 < 0 || s0 > camera.near) return false;
    const hh = camera.near * Math.tan((camera.fov * Math.PI) / 360);
    const hw = hh * camera.aspect;
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      nearCorner.set(x * hw, y * hh, -camera.near).applyMatrix4(camera.matrixWorld);
      const s1 = (nearCorner.x - f.o[0]) * f.n[0] + (nearCorner.z - f.o[2]) * f.n[1];
      if (s1 >= 0) return false;
      const k = s0 / (s0 - s1);
      const px = e.x + (nearCorner.x - e.x) * k - f.o[0];
      const pz = e.z + (nearCorner.z - e.z) * k - f.o[2];
      const v = e.y + (nearCorner.y - e.y) * k - f.o[1];
      if (!insideLoop(r.loop, r.loopN, px * f.u[0] + pz * f.u[1], v, 0.02)) return false;
    }
    return true;
  };
  const turned = new THREE.Matrix4();
  const turnBack = new THREE.Matrix4();
  const turnRot = new THREE.Matrix4().makeRotationY((15 * Math.PI) / 180);
  const throughNow = (): Through | null => {
    for (const h of holes) {
      h.portal.value = 0;
      h.shut.value = 0;
    }
    if (post) post.uniforms.portalAll.value = 0;
    if (!crossing || !portalPass) return (through = null);
    crossing.keep();
    // Rifts onto other worlds draw nothing unless they show it (below).
    for (const r of [knife?.open, knife?.closing]) if (r && crossing.link(r.id)) r.hole.shut.value = 1;
    const t = crossing.through();
    if (!t || !riftInView(t.r)) return (through = null);
    const { r, link } = t;
    const f = r.frame;
    through ??= { rift: 0, seed: 0, view: link.there.view, portal: link.portal, point: new THREE.Vector3(), normal: new THREE.Vector3() };
    through.rift = r.id;
    through.seed = link.there.seed;
    through.view = link.there.view;
    through.portal = link.portal;
    // The exit plane there, its normal into what draws: through the doorway is −n.
    through.point.set(f.o[0], f.o[1], f.o[2]).applyMatrix4(link.portal.M);
    through.normal.set(-f.n[0], 0, -f.n[1]).transformDirection(link.portal.M);
    // Planted (free): the world freed while its rift still shows; (turn) the far world seen
    // turned 15° about the exit's upright.
    if (plant === "free" && link.there.seed === plantFreed) return (through = null);
    if (plant === "turn") {
      const p = through.point;
      turned.makeTranslation(p.x, p.y, p.z).multiply(turnRot).multiply(turnBack.makeTranslation(-p.x, -p.y, -p.z)).multiply(link.portal.M);
      through.portal = { ...link.portal, M: turned };
    }
    // No oblique near plane: nothing in view lies beyond the rift's plane (the camera, just in
    // front of it, looks along or away from it), so nothing shows through.
    portalPass.place(camera, through);
    if (!portalPass.oblique) return (through = null);
    r.hole.portal.value = 1;
    r.hole.shut.value = 0;
    if (post) post.uniforms.portalAll.value = allThrough(r) ? 1 : 0;
    r.hole.front.value.set(f.n[0], 0, f.n[1]);
    return through;
  };

  /** What this frame showed of rifts and worlds, for the Phase 3 checks (riftchecks.ts). */
  const riftFrame = (): RiftFrame => {
    const st = crossing?.state();
    const rifts = knife ? ([knife.open, knife.closing].filter(Boolean) as RiftView[]) : [];
    const e = camera.position;
    const tr = through && portalPass ? rifts.find((r) => r.id === through!.rift) : undefined;
    const scenes: THREE.Object3D[] = [cur.view.scene, cur.view.sky.scene];
    if (through) scenes.push(through.view.scene, through.view.sky.scene);
    return {
      seed: cur.seed,
      eye: [e.x, e.y, e.z],
      figure: figureAt(),
      figureSide: crossing?.figure ?? "here",
      swaps: st?.swaps ?? { figure: 0, camera: 0, back: 0 },
      rifts,
      fromThere: (id) => crossing?.link(id)?.portal.Minv ?? null,
      worlds: places.size,
      portal:
        through && portalPass && tr
          ? {
              vcam: portalPass.vcam,
              oblique: portalPass.oblique,
              M: through.portal.M,
              point: through.point,
              normal: through.normal,
              showing: tr.hole.portal.value === 1,
              s: (e.x - tr.frame.o[0]) * tr.frame.n[0] + (e.z - tr.frame.o[2]) * tr.frame.n[1],
            }
          : null,
      scenes,
      marks: knife ? knife.state().marks : 0,
    };
  };

  // A frame is a list of labelled passes, so the bench can time each one alone.
  const steps: Step[] = [];
  if (portalPass)
    steps.push([
      "portal",
      () => {
        const t = throughNow();
        if (!t) return portalPass.off();
        portalPass.run(camera, t);
        // Back to this world's slots, uniforms and camera.
        updateFrame();
      },
    ]);
  // Each world's shadow steps, made the first time it is the camera's.
  const shadowSteps = new WeakMap<WorldView, (() => void)[]>();
  if (sunShadow)
    steps.push([
      "shadow",
      () => {
        let runs = shadowSteps.get(cur.view);
        if (!runs) shadowSteps.set(cur.view, (runs = sunShadow.steps(cur.view.scene)));
        for (const run of runs) run();
      },
    ]);
  if (flowers?.computeNodes.length) steps.push(["flowers:cull", () => renderer.compute(flowers.computeNodes)]);
  steps.push(
    [
      "world",
      () => {
        renderer.setRenderTarget(post ? post.sceneRT : null);
        renderer.setMRT(post ? post.mrt : null);
        renderer.autoClear = true;
        renderer.render(cur.view.scene, camera);
        renderer.autoClear = false;
        renderer.setMRT(null);
      },
    ],
  );
  if (!skyInWorld)
    steps.push([
      "sky",
      () => {
        renderer.setMRT(post ? post.mrt : null);
        renderer.render(cur.view.sky.scene, camera);
        renderer.setMRT(null);
      },
    ]);
  if (post) steps.push(...post.steps(renderer));
  steps.splice(0, steps.length, ...labelSteps(steps, inspector));
  const renderFrame = () => {
    const d0 = renderer.info.render.drawCalls;
    if (blankNext) {
      // Planted (blank): one frame of flat colour.
      blankNext = false;
      renderer.setRenderTarget(null);
      renderer.setClearColor(0x8a9a7a, 1);
      renderer.clear();
      ws.frame++;
      return;
    }
    // The knife's kick nudges the camera for the picture only; the rig never sees it.
    const kick = knife?.kick;
    if (kick) camera.position.add(kick);
    updateFrame();
    for (const [, run] of steps) run();
    if (kick) camera.position.sub(kick);
    lastDraws = renderer.info.render.drawCalls - d0;
    ws.frame++;
  };

  lap("sky+post+setup");
  await breathe();
  ws.stage = "compile";
  renderer.setRenderTarget(post ? post.sceneRT : null);
  renderer.setMRT(post ? post.mrt : null);
  // Every mesh is built now, hidden, empty or out of view as it may be (the knife's marks,
  // the blade, far LODs, props behind the camera, every caster for the shadow map), so
  // nothing stops to compile later: not the first cut, not this world's first walk, and
  // not the next world's warm-up, which draws with these same materials (ws.portal.next.builds).
  const shown: [THREE.Object3D, boolean, boolean, number | undefined][] = [];
  for (const root of [scene, sky.scene])
    root.traverse((o) => {
      shown.push([o, o.visible, o.frustumCulled, drawCount(o, kit.uuids)]);
      o.visible = true;
      o.frustumCulled = false;
      liftCount(o, kit.uuids);
    });
  await renderer.compileAsync(scene, camera);
  if (!skyInWorld) await renderer.compileAsync(sky.scene, camera);
  if (sunShadow) await sunShadow.compile(scene);
  for (const [o, v, f, c] of shown) {
    o.visible = v;
    o.frustumCulled = f;
    if (c !== undefined) (o as unknown as { count: number }).count = c;
  }
  renderer.setRenderTarget(post ? post.sceneRT : null);
  renderer.setMRT(null);
  lap("compile");
  // compileAsync yields on its own budget (its tasks are in longTasks), so the step starts here.
  taskT = performance.now();

  // ?perf=1 overlay: frame time, pass timings, backend and resolution scale.
  const overlay = sw.perf ? document.createElement("pre") : null;
  if (overlay) {
    overlay.className = "perf";
    overlay.setAttribute("aria-hidden", "true");
    document.querySelector("main")?.append(overlay);
  }
  const frameMs: number[] = [];
  let lastT = 0;
  let lastOverlay = 0;
  let collecting = false;
  const live = sw.perf && isWebGPU ? new LiveGpuTimer(renderer, inspector, sw.sustain) : null;
  // Without live timestamps (WebGL2) there is nothing to read per draw, so frames draw once.
  const draws = live ? sw.sustain : 1;
  if (live) ws.perfFrames = () => live.drain();
  const updateOverlay = (now: number) => {
    if (!overlay || now - lastOverlay < 500) return;
    lastOverlay = now;
    const t = ws.perf ?? {};
    const g = budgetLines(t);
    const st = ws.stats ?? {};
    const db = st.drawingBuffer as number[] | undefined;
    const n = ws.perfLive?.frames ?? 0;
    const how = !live
      ? isWebGPU
        ? ""
        : " (each pass timed once at load)"
      : draws > 1
        ? ` per draw, clock held (median of ${n} frames)`
        : ` at the live clock (median of ${n} frames)`;
    // WebGL2 has no live pass timer; until its one fence-timed bench has run (never in
    // capture mode, where tools/bench.mjs does it) there is nothing to show.
    const timed = Object.keys(t).length > 0;
    overlay.textContent = [
      `${ws.backend}${painterly ? "" : " · control"}`,
      `frame ${median(frameMs).toFixed(2)} ms${draws > 1 ? ` (${draws} draws a frame)` : ""}`,
      ...(timed
        ? [
            `gpu   ${g.total.toFixed(2)} ms${how}`,
            `  terrain+foliage+flowers ${g.scene.toFixed(2)}`,
            `  sky ${g.sky.toFixed(2)}`,
            `  post ${g.post.toFixed(2)}`,
          ]
        : [`gpu   not timed${isWebGPU ? " yet" : sw.capture ? " (WebGL2 in capture mode: use tools/bench.mjs)" : " yet (WebGL2: one bench after load)"}`]),
      `buffer ${db?.join("×")} (scale ${Number(st.scale ?? 1).toFixed(2)} of ${st.dpr}× device pixels)`,
    ].join("\n");
  };

  // The loop. Rendering stops while the tab is hidden or the canvas is off-screen. When
  // motion is frozen (capture, reduced motion) a frame is drawn only when something on
  // screen changes: the camera moves, the canvas resizes, the brush changes, or a bench or
  // grab has drawn elsewhere. ?perf=1 keeps drawing, because its overlay times frames.
  let warming: FrameBudget | null = null;
  let raf = 0;
  let visible = document.visibilityState !== "hidden";
  let onScreen = true;
  let benching = false;
  window.addEventListener("resize", invalidate);
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    // A warm-up's slice runs after this frame's work (frameBudget), whether or not it draws.
    if (warming) queueMicrotask(warming.tick);
    const changed = advance(now);
    if (!changed && !dirty && !sw.perf) {
      lastT = 0;
      return;
    }
    dirty = false;
    const since = lastT ? now - lastT : NaN;
    if (lastT) {
      frameMs.push(since);
      if (frameMs.length > 60) frameMs.shift();
    }
    lastT = now;
    for (let i = 0; i < draws; i++) renderFrame();
    hook.onFrame(now, since, lastSimMs);
    if (live && !collecting) {
      collecting = true;
      live
        .collect()
        .then((ok) => {
          if (!ok || !live.frames.length) return;
          ws.perfLive = live.summary();
          ws.perf = ws.perfLive.passes;
        })
        .finally(() => (collecting = false));
    }
    updateOverlay(now);
  };
  const run = () => {
    const should = visible && onScreen && !benching;
    ws.paused = !should;
    if (should && !raf) {
      lastT = 0;
      dirty = true;
      raf = requestAnimationFrame(loop);
    } else if (!should && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  };
  document.addEventListener("visibilitychange", () => {
    visible = document.visibilityState !== "hidden";
    run();
  });
  new IntersectionObserver((entries) => {
    onScreen = entries.some((e) => e.isIntersecting);
    run();
  }).observe(canvas);

  ws.bench = async (frames = 30) => {
    benching = true;
    run();
    try {
      renderFrame();
      await collectGpu(renderer, inspector); // flush anything pending
      const timestamps = gpuTimersAvailable(renderer);
      const samples: PassTimes[] = [];
      const walls: number[] = [];
      for (let i = 0; i < frames; i++) {
        updateFrame();
        if (timestamps) samples.push(await serialFrame(renderer, steps, inspector));
        walls.push(await wallFrame(renderer, steps));
        if (timestamps) await collectGpu(renderer, inspector); // drop the pipelined frame's queries
        ws.frame += 2;
      }
      const passes = await amortizedPasses(renderer, steps);
      if (skyInWorld) {
        // The sky shares the world pass here, so its share is the difference it makes.
        const worldPass = steps.find(([name]) => name === "world")![1];
        const sk = cur.view.sky;
        sk.dome.visible = sk.clouds.visible = false;
        const bare = await amortized(renderer, worldPass);
        sk.dome.visible = sk.clouds.visible = true;
        passes.sky = Math.max(0, passes.world - bare);
        passes.world = bare;
      }
      const frameAmortized = await amortized(renderer, () => {
        for (const [, run] of steps) run();
      });
      if (!timestamps) samples.push(passes);
      const keys = [...new Set(samples.flatMap((x) => Object.keys(x)))];
      const medians: Record<string, number> = {};
      for (const k of keys) medians[k] = median(samples.map((x) => x[k] ?? 0));
      const lines = samples.map(budgetLines);
      const result: Bench = {
        backend: ws.backend,
        frames,
        drawingBuffer: [buffer.x, buffer.y],
        scene: (ws.stats?.scene as [number, number]) ?? [buffer.x, buffer.y],
        timer: timestamps ? "timestamp-query" : "fence-amortized",
        frameWall: median(walls),
        frameAmortized,
        amortized: passes,
        medians: {
          ...medians,
          scene: median(lines.map((l) => l.scene)),
          sky: median(lines.map((l) => l.sky)),
          post: median(lines.map((l) => l.post)),
          total: median(lines.map((l) => l.total)),
        },
      };
      return result;
    } finally {
      benching = false;
      invalidate();
      run();
    }
  };

  // The gate's captures use this, because headless Chrome's screenshot never returns at
  // DPR 2 with the full scene, and headed screenshots are colour-managed. It's the same
  // frame the canvas shows, rendered into a target instead (Phase 4's postcards need it too).
  ws.grab = async () => {
    benching = true;
    run();
    const w = buffer.x;
    const h = buffer.y;
    const rt = new THREE.RenderTarget(w, h);
    try {
      if (post) post.setOutput(rt);
      // The plain control reaches the canvas through three's own output pass (a multisampled
      // linear buffer, then the sRGB conversion). An output render target runs that same path.
      else renderer.setOutputRenderTarget(rt);
      renderFrame();
      const px = (await renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h)) as Uint8Array;
      // WebGPU reads rows top-down; WebGL's readPixels reads them bottom-up.
      const row = w * 4;
      const out = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        const src = isWebGPU ? y : h - 1 - y;
        out.set(px.subarray(src * row, src * row + row), y * row);
      }
      for (let i = 3; i < out.length; i += 4) out[i] = 255;
      const oc = new OffscreenCanvas(w, h);
      oc.getContext("2d")!.putImageData(new ImageData(out, w, h), 0, 0);
      const blob = await oc.convertToBlob({ type: "image/png" });
      return await new Promise<string>((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result as string);
        fr.onerror = () => reject(fr.error);
        fr.readAsDataURL(blob);
      });
    } finally {
      post?.setOutput(null);
      renderer.setOutputRenderTarget(null);
      rt.dispose();
      benching = false;
      invalidate();
      run();
    }
  };

  if (import.meta.env.DEV)
    Object.assign(window, {
      __wsDev: {
        camera,
        rig,
        input,
        get play() {
          return play;
        },
        invalidate,
        world,
        ground,
        s,
        character,
        terrain,
        shadowFocus,
        simMs,
      },
    });
  ws.stage = "warm";
  // A few frames so every pipeline and texture is warm before anyone looks.
  lap("overlay+hook");
  await breathe();
  // The portal's chain, once, so its passes are compiled before a rift first opens. Before
  // the frames, not after: the frame drawn right after it differs in the flowers by a few
  // levels (?capture=1 stills drew that frame).
  if (far) for (const [, run] of far.steps(renderer)) run();
  for (let i = 0; i < 3; i++) {
    renderFrame();
    await breathe();
  }
  lap("warm 3 frames");
  ws.stats = {
    ...(ws.stats ?? {}),
    grassTufts: grass.tufts,
    flowers: flowers?.count ?? 0,
    leafCards: tree.cards,
    clouds: sky.count,
    woods: woods.count,
    frozen,
    view: viewIndex,
    seed: world.seed,
    hash: world.hash,
    genMs,
    genStages: world.stageMs,
    brush: sw.brush ?? look.brush,
  };
  run();
  await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  // The painting arrives on the canvas: an opacity fade, shorter under reduced motion.
  // Capture mode shows it at once.
  canvas.style.opacity = "";
  if (!sw.capture)
    canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: sw.reducedMotion ? PAINT_IN_REDUCED_MS : PAINT_IN_MS, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
  ws.stage = "ready";
  ws.ready = true;
  if (sw.perf && !isWebGPU && !sw.capture) {
    // WebGL2 has no per-pass GPU timer here, so the overlay shows one fence-timed bench.
    setTimeout(() => void ws.bench?.(5).then((r) => (ws.perf = r.amortized)), 1500);
  }
  if (!rig || !rapierMod) {
    taskObserver?.disconnect();
    return;
  }

  // The handover: Rapier starts, the colliders are built SLICE_MS of jobs at a time with the
  // browser given a turn between, and the walker takes over from the arrival view. If physics
  // can't start, the arrival view stays: a painting to look at, not a broken page.
  // The next world: generated in the worker (with its tree's and props' geometry), then put
  // together here WARM_MS a frame after each frame is drawn (frameBudget): its maps and
  // ground-shadow bake, its scene from the kit's materials, and its colliders. It is ready
  // when all of that is done; ws.portal.next reports how long it took and its longest slice.
  let rapier: Rapier | null = null;
  const visited = new Set<number>([world.seed]);
  let nextIndex = 0;
  /** The seeds the next worlds are, in order (&next=, or the hook's portal.chain). */
  let chain = sw.next.slice();
  let warmBusy = false;
  const pickNext = () => {
    let seed = chain[nextIndex++];
    while (seed === undefined || visited.has(seed)) seed = randomSeed();
    visited.add(seed);
    return seed;
  };
  const places = new Map<number, Place>();
  /** Planted (half): each world's pieces held back, with their layers. */
  const halfHeld = new Map<number, [THREE.Object3D, number][]>();
  /** What a world draws: its meshes on the camera's layer and their vertices. Set once it
   *  is built, so a world that is ready must already draw all of it. */
  const placeBuilt = (p: Place) => {
    let meshes = 0;
    let vertices = 0;
    // The world's own: not the figure, the holes and the marks, which go with the camera.
    const shared = new Set<THREE.Object3D>([character.object, ...holes.map((h) => h.mesh), glow.mesh, lip.mesh, strokes.mesh]);
    const walk = (o: THREE.Object3D) => {
      if (shared.has(o)) return;
      if ((o as THREE.Mesh).isMesh && o.layers.isEnabled(0)) {
        meshes++;
        vertices += ((o as THREE.Mesh).geometry?.attributes?.position?.count as number | undefined) ?? 0;
      }
      for (const c of o.children) walk(c);
    };
    walk(p.view.scene);
    return { meshes, vertices };
  };
  /** When the camera arrived in the world it's in (the load's play, or its last crossing). */
  let arrivedAt = performance.now();
  /** What a world holds: its geometry (each buffer once) and its own maps, in bytes. Kit
   *  materials and brush atlases are the session's, not any world's. */
  const placeBytes = (p: Place) => {
    const seen = new Set<ArrayBufferLike>();
    let geometry = 0;
    const add = (a: { array?: ArrayLike<number> & { buffer?: ArrayBufferLike; byteLength?: number } } | undefined) => {
      const arr = a?.array;
      if (!arr?.buffer || seen.has(arr.buffer)) return;
      seen.add(arr.buffer);
      geometry += arr.byteLength ?? 0;
    };
    const scenes = [p.view.scene, p.view.sky.scene];
    for (const sc of scenes)
      sc.traverse((o) => {
        const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if (!g?.attributes) return;
        for (const a of Object.values(g.attributes)) add(a as never);
        add(g.index as never);
      });
    let textures = 0;
    for (const t of [p.view.mapTex.near, p.view.mapTex.far, p.view.mapTex.flora]) {
      const d = (t?.image as { data?: { byteLength: number } } | undefined)?.data;
      textures += d?.byteLength ?? 0;
    }
    return { geometryBytes: geometry, textureBytes: textures };
  };
  /** The portal's mask: the rift's opening outline (plane metres) and its bounds. */
  const portalMask = (id: number) => {
    const r = [knife?.open, knife?.closing].find((x) => x?.id === id);
    if (!r) return null;
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (let i = 0; i < r.loopN; i++) {
      u0 = Math.min(u0, r.loop[i * 2]);
      u1 = Math.max(u1, r.loop[i * 2]);
      v0 = Math.min(v0, r.loop[i * 2 + 1]);
      v1 = Math.max(v1, r.loop[i * 2 + 1]);
    }
    return { kind: r.kind, points: r.loopN, bounds: { u0, u1, v0, v1 }, frame: { o: [...r.frame.o], u: [...r.frame.u], n: [...r.frame.n] } };
  };
  const portal: PortalReport = {
    next: null,
    events: [],
    tint: (rgb) => {
      far?.uniforms.tint.value.set(...rgb);
      invalidate();
    },
    chain: (seeds) => {
      chain = seeds.map((x) => x >>> 0);
      nextIndex = 0;
      const n = nextPlace;
      if (warmBusy || !n || !crossing || crossing.linked().includes(n) || crossing.figPlace() === n) return { replaced: false, warming: warmBusy };
      nextPlace = null;
      tidy();
      startWarm();
      return { replaced: true, warming: true };
    },
    state: () =>
      through && portalPass
        ? {
            rift: through.rift,
            seed: through.seed,
            M: through.portal.M.elements.slice(),
            yaw: through.portal.yaw,
            oblique: portalPass.oblique,
            cpuMs: portalPass.ms,
            resolution: [portalPass.out.width, portalPass.out.height],
            showing: holes.some((h) => h.portal.value === 1),
            mask: portalMask(through.rift),
          }
        : null,
  };
  ws.portal = portal;
  /** A render target's pixels, top row first, as bytes (any channel count). */
  const readTarget = async (rt: THREE.RenderTarget, w: number, h: number, index = 0) => {
    const px = (await renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h, index)) as Uint8Array;
    const row = px.length / h;
    const out = new Uint8Array(px.length);
    for (let y = 0; y < h; y++) out.set(px.subarray((isWebGPU ? y : h - 1 - y) * row, ((isWebGPU ? y : h - 1 - y) + 1) * row), y * row);
    return { px: out, channels: row / w };
  };
  const compareCam = { m: new THREE.Matrix4(), scale: new THREE.Vector3(), focus: new THREE.Vector3() };
  portal.compare = async () => {
    if (!post || !portalPass || !crossing || !play) return null;
    benching = true;
    run();
    const w = buffer.x;
    const h = buffer.y;
    const rt = new THREE.RenderTarget(w, h);
    const saved = {
      p: camera.position.clone(),
      q: camera.quaternion.clone(),
      proj: camera.projectionMatrix.clone(),
      projInv: camera.projectionMatrixInverse.clone(),
      focus: shadowFocus.clone(),
      cur,
    };
    try {
      post.setOutput(rt);
      renderFrame();
      const t = through;
      const link = t ? crossing.link(t.rift) : null;
      const r = t ? [knife?.open, knife?.closing].find((x) => x?.id === t.rift) : null;
      if (!t || !link || !r) return { showing: false };
      const shown = (await readTarget(rt, w, h)).px;
      const mk = await readTarget(post.sceneRT, w, h, 2);
      // The opening's outline on screen (pixels), from this frame's camera.
      const outline: [number, number][] = [];
      const f = r.frame;
      const q = new THREE.Vector3();
      for (let i = 0; i < r.loopN; i++) {
        const a = r.loop[i * 2];
        const v = r.loop[i * 2 + 1];
        q.set(f.o[0] + f.u[0] * a, f.o[1] + v, f.o[2] + f.u[1] * a).project(camera);
        outline.push([((q.x + 1) / 2) * w, ((1 - q.y) / 2) * h]);
      }
      // The far world natively, from the true virtual camera (the link's map, not whatever
      // the portal pass used), with the same oblique near plane: what the camera will see.
      compareCam.m.multiplyMatrices(link.portal.M, camera.matrixWorld);
      compareCam.m.decompose(camera.position, camera.quaternion, compareCam.scale);
      camera.updateMatrixWorld(true);
      const point = new THREE.Vector3(f.o[0], f.o[1], f.o[2]).applyMatrix4(link.portal.M);
      const normal = new THREE.Vector3(-f.n[0], 0, -f.n[1]).transformDirection(link.portal.M);
      obliqueNear(camera, normal, point);
      cur = link.there;
      shadowFocus.applyMatrix4(link.portal.M);
      updateFrame();
      post.setPortal(null);
      for (const [name, step] of steps) if (name !== "portal") step();
      const direct = (await readTarget(rt, w, h)).px;
      // Inside the mask, eroded by the brush's reach, the two must match.
      const n = w * h;
      const inMask = new Uint8Array(n);
      for (let i = 0; i < n; i++) inMask[i] = mk.px[i * mk.channels] >= 250 ? 1 : 0;
      const R = Math.max(2, Math.round(h / 150));
      const er = new Uint8Array(n);
      const tmp = new Uint8Array(n);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let ok = 1;
          for (let k = -R; k <= R && ok; k++) {
            const xx = x + k;
            if (xx < 0 || xx >= w || !inMask[y * w + xx]) ok = 0;
          }
          tmp[y * w + x] = ok;
        }
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let ok = 1;
          for (let k = -R; k <= R && ok; k++) {
            const yy = y + k;
            if (yy < 0 || yy >= h || !tmp[yy * w + x]) ok = 0;
          }
          er[y * w + x] = ok;
        }
      const diffs: number[] = [];
      let sum = 0;
      for (let i = 0; i < n; i++) {
        if (!er[i]) continue;
        const d = Math.max(Math.abs(shown[i * 4] - direct[i * 4]), Math.abs(shown[i * 4 + 1] - direct[i * 4 + 1]), Math.abs(shown[i * 4 + 2] - direct[i * 4 + 2]));
        diffs.push(d);
        sum += d;
      }
      diffs.sort((a, b) => a - b);
      const pc = (p: number) => (diffs.length ? diffs[Math.min(diffs.length - 1, Math.round(p * (diffs.length - 1)))] : NaN);
      // The mask against the outline: drawn into a canvas, a pixel's width of rim allowed.
      const oc = new OffscreenCanvas(w, h);
      const g = oc.getContext("2d", { willReadFrequently: true })!;
      g.fillStyle = "#fff";
      g.strokeStyle = "#fff";
      g.lineWidth = 3;
      g.beginPath();
      outline.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
      g.fill();
      g.stroke();
      const poly = g.getImageData(0, 0, w, h).data;
      let maskN = 0;
      let outside = 0;
      let polyN = 0;
      let covered = 0;
      for (let i = 0; i < n; i++) {
        const m = mk.px[i * mk.channels] >= 128;
        const pin = poly[i * 4] >= 128;
        if (m) maskN++;
        if (m && !pin) outside++;
        if (pin) polyN++;
        if (pin && m) covered++;
      }
      return {
        showing: true,
        rift: t.rift,
        seed: t.seed,
        size: [w, h],
        erodePx: R,
        pixels: diffs.length,
        meanDiff: diffs.length ? sum / diffs.length : NaN,
        p50: pc(0.5),
        p95: pc(0.95),
        p99: pc(0.99),
        over24: diffs.length ? diffs.filter((d) => d > 24).length / diffs.length : NaN,
        mask: { pixels: maskN, outline: polyN, outside: maskN ? outside / maskN : NaN, covered: polyN ? covered / polyN : NaN },
      };
    } finally {
      cur = saved.cur;
      camera.position.copy(saved.p);
      camera.quaternion.copy(saved.q);
      camera.projectionMatrix.copy(saved.proj);
      camera.projectionMatrixInverse.copy(saved.projInv);
      camera.updateMatrixWorld(true);
      shadowFocus.copy(saved.focus);
      post.setOutput(null);
      rt.dispose();
      benching = false;
      invalidate();
      run();
    }
  };
  // A check for the tests: reads the warmed world's maps back from the GPU and counts the
  // texels that differ from the worker's (uploadInBands sends them a band at a time).
  (ws as unknown as Record<string, unknown>).checkUploads = async () => {
    const place = [...places.values()][0];
    if (!place) return null;
    const out: Record<string, unknown> = {};
    for (const t of [place.view.mapTex.near, place.view.mapTex.far, place.view.mapTex.flora]) {
      const img = t.image as { data: Uint16Array | Uint8Array; width: number; height: number };
      const rt = new THREE.RenderTarget(img.width, img.height, { type: t.type, format: t.format as THREE.PixelFormat, depthBuffer: false });
      renderer.initRenderTarget(rt);
      renderer.copyTextureToTexture(t, rt.texture);
      const px = (await renderer.readRenderTargetPixelsAsync(rt, 0, 0, img.width, img.height)) as Uint16Array | Uint8Array;
      let bad = 0;
      for (let i = 0; i < img.data.length; i++) if (px[i] !== img.data[i]) bad++;
      out[t.name] = { n: img.data.length, read: px.length, bad };
      rt.dispose();
    }
    return out;
  };
  const event = (type: string, extra: Record<string, unknown> = {}) => portal.events.push({ type, t: performance.timeOrigin + performance.now(), ...extra });
  // Warming compiles nothing: every material a world draws with is the kit's, built for
  // the first world. Any node build while a world warms is counted, by mesh and material.
  let warmBuilds: string[] = [];
  renderer.debug.onNodeBuilderCreated = (_nb, ro) => {
    if (!warming) return;
    const r = ro as { object?: THREE.Object3D; material?: THREE.Material };
    warmBuilds.push(`${r.object?.name || r.object?.type}/${r.material?.name || r.material?.type}`);
  };
  /** The renders over 1.5 ms in the last prime, by mesh, for the ready report. */
  let primeSlow: [string, number][] = [];
  // Its own camera: the portal's draws every frame meanwhile (a crossing warms the next world
  // while the rift behind still shows the last), and this one's layers change.
  const primeCam = new THREE.PerspectiveCamera();
  primeCam.name = "prime";
  const primeFar = async (view: WorldView, w: World, b: FrameBudget) => {
    const cam = primeCam;
    const pose = w.exit.camera;
    cam.position.set(...pose.eye);
    cam.lookAt(...pose.target);
    cam.fov = pose.fov;
    cam.aspect = camera.aspect;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    // Every mesh that draws on the default layer, hidden ones too (far LODs, wall cells
    // seen only from near), so no later frame meets one for the first time. They draw on a
    // layer of their own a few at a time, as many a render as keep it near a millisecond.
    const meshes: THREE.Object3D[] = [];
    const walk = (o: THREE.Object3D) => {
      if ((o as THREE.Mesh).isMesh && o.layers.isEnabled(0)) meshes.push(o);
      for (const c of o.children) walk(c);
    };
    walk(view.scene);
    const PRIME_LAYER = 30;
    const camLayers = cam.layers.mask;
    cam.layers.set(PRIME_LAYER);
    const batch = 1;
    const slow: [string, number][] = [];
    // The matrices and the camera's LOD picks once, not again in every render below.
    view.bind();
    view.update(cam);
    view.scene.updateMatrixWorld(true);
    view.scene.matrixWorldAutoUpdate = false;
    // What a prime makes (pipelines, bindings, buffers) doesn't depend on how many pixels or
    // instances it draws: a few of each, so its GPU time can't cost the frame on screen.
    const rt = far!.sceneRT;
    const scissor = [rt.scissor.clone(), rt.scissorTest] as const;
    rt.scissor.set(0, 0, 4, 4);
    rt.scissorTest = true;
    for (let i = 0; i < meshes.length;) {
      await b.slice();
      const part = meshes.slice(i, i + batch);
      i += part.length;
      const saved: [THREE.Object3D, boolean, boolean, number | undefined][] = [];
      for (const m of part) {
        m.layers.enable(PRIME_LAYER);
        for (let o: THREE.Object3D | null = m; o; o = o.parent) {
          saved.push([o, o.visible, o.frustumCulled, drawCount(o, kit.uuids)]);
          o.visible = true;
          o.frustumCulled = false;
          liftCount(o, kit.uuids, true);
        }
      }
      const t = performance.now();
      view.bind();
      renderer.setRenderTarget(far!.sceneRT);
      renderer.setMRT(post!.mrt);
      renderer.render(view.scene, cam);
      renderer.setMRT(null);
      const ms = performance.now() - t;
      for (let k = saved.length - 1; k >= 0; k--) {
        const [o, v, f, c] = saved[k];
        o.visible = v;
        o.frustumCulled = f;
        if (c !== undefined) (o as unknown as { count: number }).count = c;
      }
      for (const m of part) m.layers.disable(PRIME_LAYER);
      if (ms > 1.5) slow.push([part.map((m) => m.name || m.type).join("+"), Math.round(ms * 100) / 100]);
    }
    primeSlow = slow.sort((x, y) => y[1] - x[1]).slice(0, 8);
    cam.layers.mask = camLayers;
    view.scene.matrixWorldAutoUpdate = true;
    b.lap(`prime:${meshes.length} meshes`);
    if (sunShadow) {
      await b.breathe();
      view.bind();
      sunShadow.focus(new THREE.Vector3(...w.exit.figure));
      for (const run of sunShadow.steps(view.scene)) run();
      b.lap("prime:shadow");
    }
    await b.breathe();
    if (!skyInWorld) {
      renderer.setRenderTarget(far!.sceneRT);
      renderer.setMRT(post!.mrt);
      renderer.render(view.sky.scene, cam);
      renderer.setMRT(null);
      b.lap("prime:sky");
    }
    rt.scissor.copy(scissor[0]);
    rt.scissorTest = scissor[1];
    renderer.setRenderTarget(null);
    invalidate();
  };
  // A world's maps are 8 MB each: as one write that is 3 ms or more of the main thread. So
  // the texture is made empty (its source not ready, so three allocates and writes nothing)
  // and filled a band of rows a frame, each band its own small texture copied in on the GPU.
  const UPLOAD_BYTES = 1 << 20;
  const uploadInBands = async (tex: THREE.DataTexture, b: FrameBudget) => {
    const { data, width, height } = tex.image as { data: Uint16Array | Uint8Array; width: number; height: number };
    const perRow = data.length / height;
    const rows = Math.max(1, Math.floor(UPLOAD_BYTES / data.BYTES_PER_ELEMENT / perRow));
    tex.source.dataReady = false;
    renderer.initTexture(tex);
    tex.source.dataReady = true;
    for (let y = 0; y < height; y += rows) {
      await b.breathe();
      const h = Math.min(rows, height - y);
      const band = new THREE.DataTexture(data.subarray(y * perRow, (y + h) * perRow), width, h, tex.format as THREE.PixelFormat, tex.type);
      band.needsUpdate = true;
      renderer.copyTextureToTexture(band, tex, null, new THREE.Vector2(0, y));
      band.dispose();
    }
  };
  const warmNext = async () => {
    warmBusy = true;
    try {
      return await warmOne();
    } finally {
      warmBusy = false;
    }
  };
  const startWarm = () =>
    void warmNext().catch((err) => {
      console.error(err);
      ws.error = `warm-up: ${err instanceof Error ? err.message : String(err)}`;
    });
  const warmOne = async () => {
    const seed = pickNext();
    const t0 = performance.now();
    event("warm", { seed });
    const made = await client.generate(seed);
    const genWallMs = performance.now() - t0;
    const b = frameBudget(WARM_MS);
    warming = b;
    warmBuilds = [];
    await b.breathe();
    const w = made.world;
    const view = await buildWorldView(kit, w, RECIPES[w.recipe] ?? LONE_TREE_MEADOW, {
      slice: b.slice,
      breathe: b.breathe,
      lap: b.lap,
      upload: (t) => uploadInBands(t, b),
      parts: made.parts,
    });
    if (skyInWorld) {
      view.sky.dome.renderOrder = 10;
      view.scene.add(view.sky.dome, view.sky.clouds);
    }
    await b.breathe();
    // Its first draw makes its render objects and uploads its buffers: done here a piece at
    // a time, through the portal's camera from the exit anchor's composed view, so the
    // first frame it shows through a rift costs no more than any other.
    if (portalPass) await primeFar(view, w, b);
    const build = physicsBuild(rapier!, w, w.arrival.figure);
    for (;;) {
      await b.slice(build.expectMs());
      if (!build.next()) break;
    }
    const physics = build.done();
    b.lap("physics");
    const r = b.finish();
    warming = null;
    const place: Place = { seed, world: w, view, physics, readyMs: performance.now() - t0 };
    if (plant === "half") {
      // Planted: ready with every other piece of its scene held back (shown once crossed into).
      const held: [THREE.Object3D, number][] = [];
      let k = 0;
      view.scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o.layers.isEnabled(0) && k++ % 2 === 0) held.push([o, o.layers.mask]);
      });
      for (const [o] of held) o.layers.set(29);
      halfHeld.set(seed, held);
    }
    places.set(seed, place);
    nextPlace = place;
    invalidate();
    portal.next = {
      seed,
      hash: w.hash,
      readyMs: place.readyMs,
      genMs: made.ms,
      partsMs: made.parts.ms,
      genWallMs,
      readMs: made.readMs,
      frames: r.frames,
      longestSliceMs: r.longestMs,
      stretches: r.stretches,
      mainMs: r.workMs,
      laps: Object.fromEntries(r.laps.map(([k, v, l, at]) => [k, { ms: Math.round(v * 100) / 100, longestMs: Math.round(l * 100) / 100, endMs: Math.round(at) }])),
      physics: { buildMs: physics.buildMs, longestJobMs: physics.longestJobMs, stageMs: physics.stageMs },
      primeSlow,
      builds: warmBuilds,
    };
    event("ready", { seed, from: cur.seed, readyMs: place.readyMs, sinceArrivalMs: performance.now() - arrivedAt });
    return place;
  };

  ws.stage = "physics";
  const handT0 = performance.now();
  let rapierInitMs = 0;
  let build: ReturnType<typeof physicsBuild>;
  let physics: Physics;
  let R: Rapier;
  try {
    R = (await rapierMod).default;
    await yieldToBrowser();
    const initT0 = performance.now();
    await R.init();
    rapierInitMs = performance.now() - initT0;
    await yieldToBrowser();
    build = physicsBuild(R, world, world.arrival.figure);
    while (build.run(SLICE_MS)) await yieldToBrowser();
    physics = build.done();
    await yieldToBrowser();
  } catch (err) {
    console.error(err);
    taskObserver?.disconnect();
    ws.error = `physics: ${err instanceof Error ? err.message : String(err)}`;
    ws.stage = "ready";
    return;
  }
  const player = createPlayer(
    {
      physics,
      ground,
      world,
      client,
      rig,
      character,
      reduced: sw.reducedMotion,
      onStep: hook.onStep,
      headingAdd: () => crossing?.yaw ?? 0,
      crossing: () => crossing?.engaged ?? false,
      steer: (m) => crossing?.steer(m) ?? m,
      face: () => crossing?.face(),
    },
    { feet: world.arrival.figure, facing: world.arrival.facing },
  );
  rig.setPhysics(physics);
  cur.physics = physics;
  places.set(cur.seed, cur);
  // A world nothing needs any more (not the camera's, the figure's, the next, or one a rift
  // still shows) is let go: its scene, its colliders, the worker's copy.
  tidy = () => {
    const keep = new Set<number>([cur.seed, crossing!.figPlace().seed, ...crossing!.linked().map((p) => p.seed)]);
    if (nextPlace) keep.add(nextPlace.seed);
    for (const [seed, p] of places) {
      if (keep.has(seed)) continue;
      places.delete(seed);
      // The shared objects (figure, rift marks) drawn in its scenes have render objects tied
      // to those scenes' lights: let them go with it, or they hold the whole world.
      for (const sc of [p.view.scene, p.view.sky.scene]) renderer.lighting.getNode(sc).dispose();
      p.view.dispose();
      p.physics.free();
      void client.drop(seed).catch(() => {});
      event("free", { seed });
    }
  };
  crossing = createCrossing({
    knife: knife!,
    rig,
    player,
    camera,
    reduced: sw.reducedMotion,
    plant: plant === "early" || plant === "late" || plant === "clip" || plant === "slice" ? plant : null,
    cur: () => cur,
    next: () => nextPlace,
    onFigure: (to, from, back, rift, map) => {
      hook.carried(map);
      const w = player.walker.state;
      event("cross", { who: "figure", from: from.seed, to: to.seed, back, feet: [...w.feet], facing: w.facing, rift });
      if (!back) {
        if (plant === "freeze") {
          const t = performance.now();
          while (performance.now() - t < 100);
        }
        if (plant === "blank") blankNext = true;
        if (plant === "high" || plant === "sunk") liftUntil = performance.now() + 1000;
      }
      // Into the next world: the one after it starts warming.
      if (!back && to === nextPlace) {
        nextPlace = null;
        startWarm();
      }
      invalidate();
    },
    onCamera: (to, from) => {
      cur = to;
      // The marks, the holes and the figure go with the camera.
      cur.view.scene.add(character.object, holes[0].mesh, holes[1].mesh);
      (skyInWorld ? cur.view.scene : cur.view.sky.scene).add(glow.mesh, lip.mesh, strokes.mesh);
      rig.setPhysics(cur.physics);
      client.use(cur.seed);
      ws.seed = cur.seed;
      ws.hash = cur.world.hash;
      canvas.setAttribute("aria-label", describeWorld(cur.world));
      arrivedAt = performance.now();
      event("cross", { who: "camera", from: from.seed, to: to.seed, eye: camera.position.toArray(), afterFigureMs: performance.timeOrigin + performance.now() - (crossReport.state().at.figure ?? NaN) });
      if (plant === "free") {
        plantFreed = from.seed;
        event("free", { seed: from.seed, planted: true });
      }
      // Planted (half): the pieces held back at ready arrive now, in view.
      const held = halfHeld.get(to.seed);
      if (held) {
        halfHeld.delete(to.seed);
        setTimeout(() => {
          for (const [o, mask] of held) o.layers.mask = mask;
          invalidate();
        }, 1500);
      }
      invalidate();
    },
    onPeek: (there, at, rift) => event("peek", { seed: cur.seed, there: there.seed, at, rift }),
  });
  const crossReport = crossing;
  (ws as unknown as Record<string, unknown>).crossing = () => crossReport.state();
  // The open rift as the walker meets it (for a tool that finds the figure stopped in a doorway):
  // its frame and outline, the door posts, the ground across it and the figure's feet.
  (ws as unknown as Record<string, unknown>).riftDebug = () => {
    const r = knife?.open ?? knife?.closing ?? null;
    if (!r) return null;
    const f = r.frame;
    const ground: [number, number][] = [];
    for (let u = -1.5; u <= 1.51; u += 0.25) ground.push([u, cur.view.ground.height(f.o[0] + f.u[0] * u, f.o[2] + f.u[1] * u) - f.o[1]]);
    const feet = figureAt();
    const rel = [feet[0] - f.o[0], feet[1] - f.o[1], feet[2] - f.o[2]];
    return {
      id: r.id,
      kind: r.kind,
      open: r.open,
      healing: r.healing,
      frame: { o: [...f.o], u: [...f.u], n: [...f.n] },
      loop: Array.from(r.loop.subarray(0, r.loopN * 2)),
      posts: r.kind === "door" ? doorPosts(r) : [],
      ground,
      feet: { u: rel[0] * f.u[0] + rel[2] * f.u[1], v: rel[1], s: rel[0] * f.n[0] + rel[2] * f.n[1] },
    };
  };
  (ws as unknown as Record<string, unknown>).worlds = () =>
    [...places.values()].map((p) => ({
      seed: p.seed,
      role: p === cur ? "current" : p === nextPlace ? "next" : p === crossReport.figPlace() ? "figure" : "linked",
      ready: true,
      readyMs: p.readyMs,
      memory: placeBytes(p),
      built: placeBuilt(p),
    }));
  // The page's memory: the JS heap (Chrome) and what the renderer holds.
  (ws as unknown as Record<string, unknown>).memory = () => {
    const pl = (renderer as unknown as { _pipelines?: { caches: Map<unknown, unknown>; programs: { vertex: Map<unknown, unknown>; fragment: Map<unknown, unknown> } } })._pipelines;
    return {
      jsHeap: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null,
      renderer: { ...renderer.info.memory },
      pipelines: pl ? pl.caches.size : null,
      programs: pl ? pl.programs.vertex.size + pl.programs.fragment.size : null,
      drawCalls: lastDraws,
      worlds: places.size,
      // The live worlds' own geometries and meshes (each once): what the renderer's counts
      // should come back to, crossing after crossing.
      ...(() => {
        const geos = new Set<THREE.BufferGeometry>();
        let meshes = 0;
        for (const p of places.values())
          for (const sc of [p.view.scene, p.view.sky.scene])
            sc.traverse((o) => {
              const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
              if (!g) return;
              meshes++;
              geos.add(g);
            });
        // Render objects whose object is in no live world's scenes: should be none but the
        // shared ones (figure, marks, post quads), the same number every crossing.
        const live = new Set<THREE.Object3D>();
        for (const p of places.values()) for (const sc of [p.view.scene, p.view.sky.scene]) live.add(sc);
        const ros = (renderer as unknown as { _objects?: { _renderObjects?: Set<{ object: THREE.Object3D }> } })._objects?._renderObjects;
        const orphans: Record<string, number> = {};
        let orphanCount = 0;
        for (const ro of ros ?? []) {
          let r = ro.object;
          while (r.parent) r = r.parent;
          if (live.has(r)) continue;
          orphanCount++;
          const k = `${ro.object.type}:${ro.object.name || "-"}:${r === ro.object ? "loose" : r.type + ":" + (r.name || "-")}`;
          orphans[k] = (orphans[k] ?? 0) + 1;
        }
        return { worldGeometries: geos.size, worldMeshes: meshes, renderObjects: ros?.size ?? null, orphanCount, orphans };
      })(),
    };
  };
  play = {
    player,
    // The camera's world's: the hook's checks and probes are about what the camera meets.
    get physics() {
      return cur.physics;
    },
  };
  hook.attach(play);
  arrivedAt = performance.now();
  if (sw.crossPlant === "thread") {
    // Planted: a thread, drawn as a line beside the arrival (the no-thread check must catch it).
    const [x, y, z] = world.arrival.figure;
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x + 1, y, z + 1), new THREE.Vector3(x + 1, y + 2.5, z + 1)]);
    const line = new THREE.Line(g, new THREE.LineBasicNodeMaterial({ color: 0xf0d890 }));
    line.name = "plant:thread";
    cur.view.scene.add(line);
  }
  hint = sw.capture ? null : showKnifeHint();
  if (knife) warmInIdle(knife.warmUp());
  rapier = R;
  startWarm();
  invalidate();
  const playAt = performance.now();
  ws.stage = "play";
  // Long-task entries arrive after their task: wait a moment, then keep the handover's.
  setTimeout(() => {
    taskObserver?.disconnect();
    const inWindow = longTasks.filter((t) => t.at + t.ms >= worldAt && t.at <= playAt);
    const inPhysics = longTasks.filter((t) => t.at + t.ms >= handT0 && t.at <= playAt);
    ws.handover = {
      worldToPlayMs: playAt - worldAt,
      physicsMs: playAt - handT0,
      rapierInitMs,
      physics: { buildMs: physics.buildMs, spanMs: physics.spanMs, longestJobMs: physics.longestJobMs, stageMs: physics.stageMs, counts: physics.counts, jobs: build.jobs },
      longTaskApi: !!taskObserver,
      longestTaskMs: Math.max(0, ...inWindow.map((t) => t.ms)),
      longestPhysicsTaskMs: Math.max(0, ...inPhysics.map((t) => t.ms)),
      longestStepMs: longestStep,
      waitedForWorldMs: waitedMs,
      longTasks: inWindow.map((t) => ({
        at: Math.round(t.at - worldAt),
        ms: Math.round(t.ms),
      })),
      mainMs: Object.fromEntries(laps.map(([k, v]) => [k, Math.round(v * 10) / 10])),
    };
  }, 1000);
}

const switches = readSwitches();
start(switches).catch((err: unknown) => {
  console.error(err);
  showStill(err instanceof Error ? err.message : String(err));
});
