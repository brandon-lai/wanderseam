import * as THREE from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { readSwitches, type Switches } from "./switches";
import { createRng } from "./world/rng";
import { viewPose } from "./views";
import { createLayout } from "./engine/layout";
import { LONE_TREE_MEADOW } from "./engine/recipe";
import { T, composeCloudShadows, createShared, type N } from "./engine/paint";
import { canvasWeave, lowNoise, cloudShadowField, flowerAtlas, grassAtlas, groundStrokes, leafAtlas } from "./engine/textures";
import { createHeightField, createTerrain } from "./engine/terrain";
import { buildTreeModel, createTree, treeOccluders } from "./engine/tree";
import { createProps } from "./engine/props";
import { createWoods } from "./engine/woods";
import { bakeGroundShadow, shadowUv, stillVisAt } from "./engine/shadow";
import { createCharacter } from "./engine/character";
import { createSunShadow } from "./engine/sunshadow";
import { createGrass } from "./engine/grass";
import { createFlowers, FLOWER_DEFAULT } from "./engine/flowers";
import { createSky } from "./engine/sky";
import { createPost } from "./engine/post";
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

// Phase 0: one static painting, Lone Tree Meadow, with an orbit camera. There is no
// HUD and nothing to press: the page is the canvas.

// The canvas and the painterly passes run at no more than this many pixels. On a high-DPR
// screen the browser scales the finished painting up; the brush work is softer than a device
// pixel anyway.
const SCENE_PIXEL_CAP = 1.3e6;
const FROZEN_TIME = 7.3; // seconds of world time shown when motion is frozen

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

  // The world.
  ws.stage = "layout";
  const layout = createLayout(sw.seed);
  const rng = createRng(sw.seed).fork("scene");
  const s = createShared(LONE_TREE_MEADOW, { painterly });
  ws.stage = "textures";
  const tex = {
    grass: grassAtlas(sw.seed ^ 0x9e37),
    leaf: leafAtlas(sw.seed ^ 0x51ed),
    flower: flowerAtlas(sw.seed ^ 0x2f1b),
    strokes: groundStrokes(sw.seed ^ 0x7c15),
    weave: canvasWeave(sw.seed ^ 0x0b5e),
    noise: lowNoise(sw.seed ^ 0x51a7),
  };
  s.noise = tex.noise;
  ws.stage = "height";
  const height = createHeightField(layout);
  const model = buildTreeModel(layout, rng.fork("tree"));
  // Cloud shadows, phased for the view the player actually opens on (its pose at the real
  // aspect, in capture mode the requested view): its foreground in shade, and the tree,
  // boulder and figure in sun. fitView() calls this while the view is still composed.
  const cloudField = cloudShadowField(sw.seed ^ 0x3c6e);
  s.clouds = { texture: cloudField.texture };
  const phaseClouds = (eye: [number, number, number], target: [number, number, number], time: number) => {
    const tb = layout.tree.base;
    const keepLit: [number, number][] = [
      [tb[0], tb[2]],
      [layout.boulder.center[0], layout.boulder.center[2]],
      [layout.figure.base[0], layout.figure.base[2]],
    ];
    for (let i = 0; i < 8; i++) keepLit.push([tb[0] + 14 * Math.cos((i * Math.PI) / 4), tb[2] + 14 * Math.sin((i * Math.PI) / 4)]);
    const off = composeCloudShadows(cloudField.sample, [eye[0], eye[2]], [target[0], target[2]], keepLit, time);
    s.u.cloudOffset.value.set(off[0], off[1]);
  };
  // Shadows: the still tree's dappled shadow is baked once on the ground (shadow.ts);
  // everything else casts into the sun shadow map, redrawn every frame (sunshadow.ts).
  // The plain control keeps three's stock unshadowed lighting.
  const treeOcc = treeOccluders(model);
  ws.stage = "shadow";
  const shadowRT = bakeGroundShadow(renderer, treeOcc, s.sunDir, height.texture, height.uvOf);
  const groundAt = (xz: N) => T.texture(height.texture, height.uvOf(xz)).r;
  const sunShadow = painterly ? createSunShadow(renderer, s.sunDir, { heightAt: groundAt }) : null;
  const shadowDeps = { shadowTex: shadowRT.texture, shadowUv, sunGround: sunShadow?.ground };
  const sunAt = sunShadow?.at;

  ws.stage = "scene";
  const world = new THREE.Scene();
  world.name = "world";
  const terrain = createTerrain(layout, s, { strokes: tex.strokes, ...shadowDeps });
  const tree = createTree(model, treeOcc, s, rng.fork("leaves"), { leafAtlas: tex.leaf, strokes: tex.strokes, weave: tex.weave, sunAt });
  const props = createProps(layout, treeOcc, s, rng.fork("props"), { strokes: tex.strokes, sunAt });
  // The walker, standing at ease where Phase 0's figure stood, facing the view.
  const character = createCharacter(s, { sunAt, stillVis: stillVisAt(shadowRT.texture, s.sunDir, groundAt) }, { height: layout.figure.height });
  character.object.position.set(...layout.figure.base);
  character.object.rotation.y = layout.figure.facing;
  const idle = { speed: 0, grounded: true, sit: 0, seat: 0 };
  character.setStill(idle, FROZEN_TIME);
  if (sunShadow) for (const m of [...props.casters, character.mesh]) sunShadow.cast(m);
  // The shadow window holds the figure and the boulder (Phase 1 centres it on the player).
  const shadowFocus = new THREE.Vector3(...layout.figure.base).lerp(new THREE.Vector3(...layout.boulder.center), 0.5);
  const woods = createWoods(layout, s, rng.fork("woods"), { leafAtlas: tex.leaf });
  const grass = createGrass(s, { atlas: tex.grass, height, ...shadowDeps, tree: [layout.tree.base[0], layout.tree.base[2]] });
  const flowerCount = sw.flowers ?? FLOWER_DEFAULT;
  const flowers =
    flowerCount > 0
      ? createFlowers(layout, rng.fork("flowers"), s, { atlas: tex.flower, noise: tex.noise, height, ...shadowDeps }, { webgpu: isWebGPU, count: flowerCount })
      : null;
  world.add(terrain.mesh, tree.group, props.group, character.object, woods.mesh, grass.mesh);
  if (flowers) world.add(flowers.mesh);
  const sky = createSky(s, rng.fork("sky"), { strokes: tex.strokes });
  // On WebGL2 the sky draws inside the world pass. Each render() into the multisampled
  // scene target ends in a resolve, so a separate sky pass made ANGLE store, resolve and
  // reload the 4x attachments: about 0.8 ms of the sky's 1.2 ms on this Mac. Drawn after
  // the world's opaque objects (the dome) and as the only transparent ones (the clouds),
  // it composites exactly as its own pass does. WebGPU keeps the separate pass.
  const skyInWorld = !isWebGPU;
  if (skyInWorld) {
    sky.dome.renderOrder = 10;
    world.add(sky.dome, sky.clouds);
  }

  if (!painterly) {
    // The control: plain three.js lighting, a sun and a hemisphere light.
    const r = LONE_TREE_MEADOW;
    const lin = (c: number[]) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);
    const sun = new THREE.DirectionalLight(lin(r.sun), 3.2);
    sun.position.copy(s.sunDir).multiplyScalar(100);
    const hemi = new THREE.HemisphereLight(lin(r.skyMid), lin(r.grassDeep[0]), 1.1);
    world.add(sun, sun.target, hemi);
    // Where the clouds render in the sky's own scene, they need the same lights there, or
    // the control's standard material draws them black.
    if (!skyInWorld) sky.scene.add(sun.clone(), hemi.clone());
  }

  const frozen = sw.capture || sw.reducedMotion;
  const clock = new THREE.Timer();
  let worldTime = FROZEN_TIME;

  // Camera and controls.
  const viewIndex = sw.view ?? 0;
  const pose = viewPose(layout, viewIndex);
  const camera = new THREE.PerspectiveCamera(pose.fov, 1, 0.3, 9000);
  camera.position.set(...pose.position);
  camera.lookAt(...pose.target);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(...pose.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  // The limits must admit every composed pose, or update() silently moves the camera
  // off it: the arrival and flowers views look up at the tree (polar 94 and 106
  // degrees) and the rise view stands about 90 m from its target. The ground clamp in
  // the loop keeps an orbiting camera above the land instead.
  controls.minDistance = 8;
  controls.maxDistance = 220;
  controls.minPolarAngle = 0.18 * Math.PI;
  controls.maxPolarAngle = 0.6 * Math.PI;
  controls.rotateSpeed = 0.6;
  controls.zoomSpeed = 0.7;
  controls.enabled = !sw.capture;
  // Until someone drags, the composed pose follows the frame's shape: a phone held
  // upright turns toward the tree and widens (src/views.ts). After that the camera is
  // theirs, and only the field of view keeps fitting the frame. resize() calls this.
  let composed = true;
  controls.addEventListener("start", () => (composed = false));
  const fitView = (aspect: number) => {
    const p = viewPose(layout, viewIndex, aspect);
    camera.fov = p.fov;
    if (!composed) return;
    phaseClouds(p.position, p.target, worldTime);
    camera.position.set(...p.position);
    controls.target.set(...p.target);
    camera.lookAt(...p.target);
    controls.update();
    if (camera.position.distanceTo(new THREE.Vector3(...p.position)) > 0.01) {
      console.warn(`[wanderseam] orbit limits moved view ${viewIndex} off its composed pose`);
    }
  };

  const post = painterly ? createPost(s, { weave: tex.weave, strokes: tex.strokes, noise: tex.noise }, { brush: sw.brush ?? LONE_TREE_MEADOW.brush }) : null;
  // Set whenever something on screen changes outside the camera and the clock (see the loop).
  let dirty = true;
  const invalidate = () => {
    dirty = true;
  };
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

  // Advances time and the camera; says whether anything on screen can have changed.
  const advance = () => {
    clock.update();
    const dt = Math.min(clock.getDelta(), 0.1);
    let changed = false;
    if (!frozen) {
      worldTime += dt;
      character.update(dt, idle);
      changed = true;
    }
    if (controls.enabled && controls.update()) {
      changed = true;
      // Stay above the ground.
      const floor = layout.height(camera.position.x, camera.position.z) + 0.5;
      if (camera.position.y < floor) camera.position.y = floor;
    }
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
    flowers?.update(camera);
    sunShadow?.focus(shadowFocus);
  };

  // A frame is a list of labelled passes, so the bench can time each one alone.
  const steps: Step[] = [];
  if (sunShadow) steps.push(["shadow", () => sunShadow.render(world)]);
  if (flowers?.computeNodes.length) steps.push(["flowers:cull", () => renderer.compute(flowers.computeNodes)]);
  steps.push(
    [
      "world",
      () => {
        renderer.setRenderTarget(post ? post.sceneRT : null);
        renderer.setMRT(post ? post.mrt : null);
        renderer.autoClear = true;
        renderer.render(world, camera);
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
    updateFrame();
    for (const [, run] of steps) run();
    ws.frame++;
  };

  ws.stage = "compile";
  renderer.setRenderTarget(post ? post.sceneRT : null);
  renderer.setMRT(post ? post.mrt : null);
  await renderer.compileAsync(world, camera);
  if (!skyInWorld) await renderer.compileAsync(sky.scene, camera);
  renderer.setMRT(null);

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
    const changed = advance();
    if (!changed && !dirty && !sw.perf) {
      lastT = 0;
      return;
    }
    dirty = false;
    if (lastT) {
      frameMs.push(now - lastT);
      if (frameMs.length > 60) frameMs.shift();
    }
    lastT = now;
    for (let i = 0; i < draws; i++) renderFrame();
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

  if (import.meta.env.DEV) Object.assign(window, { __wsDev: { camera, controls, invalidate, layout, s, character } });
  ws.stage = "warm";
  // A few frames so every pipeline and texture is warm before anyone looks.
  for (let i = 0; i < 3; i++) renderFrame();
  ws.stats = {
    ...(ws.stats ?? {}),
    grassTufts: grass.tufts,
    flowers: flowers?.count ?? 0,
    leafCards: tree.cards,
    clouds: sky.count,
    woods: woods.count,
    frozen,
    view: viewIndex,
    seed: sw.seed,
    brush: sw.brush ?? LONE_TREE_MEADOW.brush,
  };
  run();
  await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  ws.stage = "ready";
  ws.ready = true;
  if (sw.perf && !isWebGPU && !sw.capture) {
    // WebGL2 has no per-pass GPU timer here, so the overlay shows one fence-timed bench.
    setTimeout(() => void ws.bench?.(5).then((r) => (ws.perf = r.amortized)), 1500);
  }
}

const switches = readSwitches();
start(switches).catch((err: unknown) => {
  console.error(err);
  showStill(err instanceof Error ? err.message : String(err));
});
