import * as THREE from "three/webgpu";
import { readSwitches, type Switches } from "./switches";
import { describeWorld } from "./play/describe";
import { createInput } from "./play/input";
import { createRig, fitFov, type Rig } from "./play/rig";
import { createPlayer, type Player } from "./play/player";
import { createHook, type HookApi } from "./play/hook";
import { physicsBuild, type Physics, type Rapier } from "./play/physics";
import { createRng } from "./world/rng";
import { createGround, createWorldClient } from "./world/client";
import { LONE_TREE_MEADOW, RECIPES, lookAt } from "./world/recipe";
import type { CamPose, Vec3 } from "./world/types";
import { composeCloudShadows, createShared } from "./engine/paint";
import { blueNoise, canvasWeave, lowNoise, cloudShadowField, flowerAtlas, grassAtlas, groundStrokes, leafAtlas } from "./engine/textures";
import { createTerrain, createWorldMaps } from "./engine/terrain";
import { createTree, treeOccluders } from "./engine/tree";
import { createProps } from "./engine/props";
import { createWoods } from "./engine/woods";
import { bakeGroundShadow, stillVisAt } from "./engine/shadow";
import { createCharacter } from "./engine/character";
import { createSunShadow } from "./engine/sunshadow";
import { createGrass } from "./engine/grass";
import { createFlowers } from "./engine/flowers";
import { createSky, skyCloudAtlas } from "./engine/sky";
import { createPost } from "./engine/post";
import { createGlow, createHole, createLip, createStrokes } from "./engine/marks";
import { createKnife, type Knife } from "./play/knife";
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
const DEG = Math.PI / 180;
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
  medians: PassTimes & { scene: number; sky: number; post: number; total: number };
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
  physics: { buildMs: number; spanMs: number; longestJobMs: number; stageMs: Record<string, number>; counts: Record<string, number>; jobs: number };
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

const ws: WS = { ready: false, backend: "starting", painterly: true, frame: 0, paused: false, stage: "boot" };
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
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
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
  const { world, ms: genMs } = await built;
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
  canvas.setAttribute("aria-label", describeWorld(world));
  const recipe = RECIPES[world.recipe] ?? LONE_TREE_MEADOW;
  const cloudField = cloudShadowField(sw.seed ^ 0x3c6e, recipe.sky.cover);
  const look = lookAt(recipe, world.hour, world.accentColor);
  const rng = createRng(world.seed).fork("scene");
  const s = createShared(look, { painterly });
  s.noise = tex.noise;
  s.clouds = { texture: cloudField.texture };
  const ground = createGround(world);
  lap("look+ground");
  await breathe();
  ws.stage = "maps";
  const maps = createWorldMaps(world);
  lap("maps");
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
    s.u.cloudOffset.value.set(off[0], off[1]);
  };
  // Shadows: the still tree's dappled shadow is baked once on the ground around it
  // (shadow.ts); everything else casts into the sun shadow map, which follows the figure
  // and is redrawn every frame (sunshadow.ts). The plain control keeps three's stock
  // unshadowed lighting.
  const treeOcc = treeOccluders(world.tree);
  ws.stage = "shadow";
  const groundShadow = bakeGroundShadow(renderer, treeOcc, s.sunDir, maps.nearHeight, [treeBase[0], treeBase[2]]);
  lap("shadow:bake");
  await breathe();
  const sunShadow = painterly ? createSunShadow(renderer, s.sunDir, { heightAt: maps.height }) : null;
  const sunAt = sunShadow?.at;
  const sunGround = sunShadow?.ground;
  lap("shadow:sun");
  await breathe();

  ws.stage = "scene";
  const scene = new THREE.Scene();
  scene.name = "world";
  const terrain = createTerrain(world, maps, s, {
    strokes: tex.strokes,
    weave: tex.weave,
    groundShadow,
    sunGround,
    pathWear: recipe.path?.wear ?? 0,
    pathWidth: recipe.path?.width ?? 0,
    hole: sw.hole,
  });
  lap("terrain");
  await breathe();
  const tree = createTree(world.tree, treeOcc, s, rng.fork("leaves"), { leafAtlas: tex.leaf, strokes: tex.strokes, weave: tex.weave, sunAt });
  lap("tree");
  await breathe();
  const props = await createProps(world, treeOcc, s, { strokes: tex.strokes, sunAt }, slice);
  lap("props");
  await breathe();
  // The walker, standing at the arrival spot facing the view. Its model faces +z; facing
  // is an azimuth, atan2(z, x).
  const character = createCharacter(s, { sunAt, stillVis: stillVisAt(groundShadow, s.sunDir, maps.height) });
  character.object.position.set(...world.arrival.figure);
  character.object.rotation.y = Math.PI / 2 - world.arrival.facing;
  const idle = { speed: 0, grounded: true, sit: 0, seat: 0 };
  character.setStill(idle, FROZEN_TIME);
  if (sunShadow) for (const m of [...props.casters, character.mesh]) sunShadow.cast(m);
  const shadowFocus = new THREE.Vector3(...world.arrival.figure);
  lap("character");
  await breathe();
  const woods = createWoods(world, s, { leafAtlas: tex.leaf });
  lap("woods");
  const floraDeps = { maps, groundShadow, sunGround, blue: tex.blue, tree: [treeBase[0], treeBase[2]] as [number, number], hole: sw.hole };
  const grass = createGrass(s, { atlas: tex.grass, ...floraDeps });
  lap("grass");
  // ?flora=0, a planted frame for the gate's judges: bare ground, no grass and no flowers.
  grass.mesh.visible = sw.flora;
  const flowers = sw.flowers !== 0 && sw.flora ? createFlowers(s, { atlas: tex.flower, noise: tex.noise, heights: world.near.h, ...floraDeps }, { webgpu: isWebGPU }) : null;
  lap("flowers");
  await breathe();
  scene.add(terrain.mesh, tree.group, props.group, character.object, woods.mesh, grass.mesh);
  if (flowers) scene.add(flowers.mesh);
  const sky = createSky(s, rng.fork("sky"), {
    strokes: tex.strokes,
    atlas: world.seed === sw.seed ? cloudSprites : undefined,
    heroAz: Math.atan2(world.arrival.camera.target[2] - world.arrival.camera.eye[2], world.arrival.camera.target[0] - world.arrival.camera.eye[0]) + 17 * DEG,
    canopyAz: Math.atan2(world.tree.canopyCenter[2] - world.arrival.camera.eye[2], world.tree.canopyCenter[0] - world.arrival.camera.eye[0]),
  });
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
  const holes = [createHole(s, HOLE_CAP, "rift-0"), createHole(s, HOLE_CAP, "rift-1")] as [ReturnType<typeof createHole>, ReturnType<typeof createHole>];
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
  const figureAt = (): Vec3 => play?.player.shown.root ?? world.arrival.figure;

  // Under reduced motion a change of shot is a cut: the painting dips to bare canvas, the
  // camera jumps while nothing shows, and the painting comes back. A second cut asked for
  // during a dip replaces the first.
  let cutApply: (() => void) | null = null;
  let cutting = false;
  const dip = (apply: () => void) => {
    cutApply = apply;
    if (cutting) return;
    cutting = true;
    const from = getComputedStyle(canvas).opacity;
    const out = canvas.animate([{ opacity: from }, { opacity: 0 }], { duration: CUT_OUT_MS, easing: "ease-out", fill: "forwards" });
    out.onfinish = () => {
      cutApply?.();
      cutApply = null;
      invalidate();
      // Two frames, so the new view has been drawn before the painting comes back.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: CUT_IN_MS, easing: "ease-out" });
          out.cancel();
          cutting = false;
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
  const rig: Rig | null = sw.capture ? null : createRig({ camera, height: ground.height, reduced: sw.reducedMotion, cut: dip });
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

  const post = painterly ? createPost(s, { weave: tex.weave, strokes: tex.strokes, noise: tex.noise }, { brush: sw.brush ?? look.brush }) : null;
  ws.setBrush = (b: number) => {
    post?.setBrush(Math.max(0, Math.min(1, b)));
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

  const basis = { x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3() };

  // Play: the input, read once a frame; the player (walker, figure, sit, idle) once physics
  // has arrived; the rig every frame. simMs keeps each frame's main-thread simulation time
  // (input, physics steps, the figure's animation, the camera's sweeps), for the speed table.
  const input = rig ? createInput(canvas) : null;
  const knife: Knife | null = rig
    ? createKnife({
        camera,
        heading: () => rig.heading(),
        feet: figureAt,
        groundAt: ground.height,
        physics: () => play?.physics ?? null,
        strokes,
        lip,
        glow,
        holes,
        reduced: sw.reducedMotion,
        pxScale: () => sceneH / 900,
        plant: sw.knifePlant,
      })
    : null;
  const hook = createHook({ canvas, camera, rig, input, world, ground, client, play: () => play, knife, invalidate, stage: () => ws.stage });

  ws.play = hook.api;
  const simMs: number[] = [];
  let lastSimMs = 0;
  let settle = 0;
  const lastShown = { x: NaN, y: NaN, z: NaN, f: NaN, sit: -1 };
  let knifeChanged = false;
  let hint: ReturnType<typeof showKnifeHint> = null;
  const stepPlay = (dt: number): boolean => {
    if (!rig || !input) return false;
    // The test hook's pilot sets its virtual pad before the input reads it, as a pad would.
    hook.tick(dt);
    const t0 = performance.now();
    const intent = input.read(dt);
    let changed: boolean;
    if (play) {
      const { player } = play;
      // The knife first: a cut that lands holds the world still for its hit-stop, the
      // figure and the camera with it.
      const k = knife!.update(dt, intent);
      knifeChanged = k.changed;
      const pdt = k.held ? 0 : dt;
      player.update(pdt, intent);
      player.apply();
      const { root, facing } = player.shown;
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
      if (figMoved || knifeMoved || m.speed > 0.01 || !m.grounded) settle = 0;
      else settle += dt;
      const animate = !sw.reducedMotion || settle < SETTLE_S;
      if (animate) character.update(pdt, m);
      const vel: [number, number] = player.sitting ? [0, 0] : player.walker.state.vel;
      const moved = rig.update(pdt, root, vel, intent.look, intent.zoom, camera.aspect);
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
    terrain.update(camera);
    flowers?.update(camera);
    props.update(camera);
    sunShadow?.focus(shadowFocus);
  };

  // A frame is a list of labelled passes, so the bench can time each one alone.
  const steps: Step[] = [];
  if (sunShadow) for (const run of sunShadow.steps(scene)) steps.push(["shadow", run]);
  if (flowers?.computeNodes.length) steps.push(["flowers:cull", () => renderer.compute(flowers.computeNodes)]);
  steps.push(
    [
      "world",
      () => {
        renderer.setRenderTarget(post ? post.sceneRT : null);
        renderer.setMRT(post ? post.mrt : null);
        renderer.autoClear = true;
        renderer.render(scene, camera);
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
        renderer.render(sky.scene, camera);
        renderer.setMRT(null);
      },
    ]);
  if (post) steps.push(...post.steps(renderer));
  steps.splice(0, steps.length, ...labelSteps(steps, inspector));
  const renderFrame = () => {
    // The knife's kick nudges the camera for the picture only; the rig never sees it.
    const kick = knife?.kick;
    if (kick) camera.position.add(kick);
    updateFrame();
    for (const [, run] of steps) run();
    if (kick) camera.position.sub(kick);
    ws.frame++;
  };

  lap("sky+post+setup");
  await breathe();
  ws.stage = "compile";
  renderer.setRenderTarget(post ? post.sceneRT : null);
  renderer.setMRT(post ? post.mrt : null);
  // The knife's meshes are built now too, hidden or empty as they are, so the first cut
  // doesn't stop to compile them.
  for (const m of [strokes.mesh, lip.mesh, glow.mesh]) m.visible = true;
  character.blade.visible = true;
  await renderer.compileAsync(scene, camera);
  if (!skyInWorld) await renderer.compileAsync(sky.scene, camera);
  for (const m of [strokes.mesh, lip.mesh, glow.mesh]) m.visible = false;
  character.blade.visible = false;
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
  let raf = 0;
  let visible = document.visibilityState !== "hidden";
  let onScreen = true;
  let benching = false;
  window.addEventListener("resize", invalidate);
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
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
        sky.dome.visible = sky.clouds.visible = false;
        const bare = await amortized(renderer, worldPass);
        sky.dome.visible = sky.clouds.visible = true;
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

  // The handover: Rapier starts, the colliders are built a job at a time with the browser
  // given a turn between jobs, and the walker takes over from the arrival view. If physics
  // can't start, the arrival view stays: a painting to look at, not a broken page.
  ws.stage = "physics";
  const handT0 = performance.now();
  let rapierInitMs = 0;
  let build: ReturnType<typeof physicsBuild>;
  let physics: Physics;
  try {
    const R: Rapier = (await rapierMod).default;
    await yieldToBrowser();
    const initT0 = performance.now();
    await R.init();
    rapierInitMs = performance.now() - initT0;
    await yieldToBrowser();
    build = physicsBuild(R, world, world.arrival.figure);
    while (build.next()) await yieldToBrowser();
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
    { physics, ground, world, client, rig, character, reduced: sw.reducedMotion, onStep: hook.onStep },
    { feet: world.arrival.figure, facing: world.arrival.facing },
  );
  rig.setPhysics(physics);
  play = { player, physics };
  hook.attach(play);
  hint = sw.capture ? null : showKnifeHint();
  if (knife) warmInIdle(knife.warmUp());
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
      longTasks: inWindow.map((t) => ({ at: Math.round(t.at - worldAt), ms: Math.round(t.ms) })),
      mainMs: Object.fromEntries(laps.map(([k, v]) => [k, Math.round(v * 10) / 10])),
    };
  }, 1000);
}

const switches = readSwitches();
start(switches).catch((err: unknown) => {
  console.error(err);
  showStill(err instanceof Error ? err.message : String(err));
});
