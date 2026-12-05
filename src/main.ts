import * as THREE from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { readSwitches, type Switches } from "./switches";
import { createRng } from "./rng";
import { viewPose } from "./views";
import { createLayout } from "./engine/layout";
import { LONE_TREE_MEADOW } from "./engine/recipe";
import { createShared } from "./engine/paint";
import { canvasWeave, flowerAtlas, grassAtlas, groundStrokes, leafAtlas } from "./engine/textures";
import { createHeightField, createTerrain } from "./engine/terrain";
import { buildTreeModel, createTree, treeOccluders } from "./engine/tree";
import { createProps, propOccluders } from "./engine/props";
import { bakeGroundShadow, shadowUv } from "./engine/shadow";
import { createGrass } from "./engine/grass";
import { createFlowers, FLOWER_DEFAULT } from "./engine/flowers";
import { createSky } from "./engine/sky";
import { createPost } from "./engine/post";
import { PassInspector, budgetLines, collectGpu, finishTimer, gpuTimersAvailable, median, type PassTimes } from "./engine/perf";

// Phase 0: one static painting, Lone Tree Meadow, with an orbit camera. There is no
// HUD and nothing to press: the page is the canvas.

const SCENE_PIXEL_CAP = 1.3e6; // the painterly passes run at no more than this many pixels
const FROZEN_TIME = 7.3; // seconds of world time shown when motion is frozen

type Bench = {
  backend: string;
  frames: number;
  drawingBuffer: [number, number];
  scene: [number, number];
  timer: "timestamp-query" | "gl.finish";
  medians: PassTimes & { scene: number; sky: number; post: number; total: number };
};

type WS = {
  ready: boolean;
  backend: "WebGPU" | "WebGL2" | "still" | "starting";
  painterly: boolean;
  frame: number;
  paused: boolean;
  error?: string;
  stats?: Record<string, unknown>;
  perf?: PassTimes;
  bench?: (frames?: number) => Promise<Bench>;
  setBrush?: (b: number) => void;
};

declare global {
  interface Window {
    __ws: WS;
  }
}

const ws: WS = { ready: false, backend: "starting", painterly: true, frame: 0, paused: false };
window.__ws = ws;

function showStill(reason: string) {
  const canvas = document.getElementById("world");
  const still = document.getElementById("still");
  if (canvas) canvas.hidden = true;
  if (still) still.hidden = false;
  ws.backend = "still";
  ws.error = reason;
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
    forceWebGL: !webgpu,
    trackTimestamp: sw.perf,
    powerPreference: "high-performance",
  });
  await renderer.init();
  const isWebGPU = !!(renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend;
  ws.backend = isWebGPU ? "WebGPU" : "WebGL2";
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
  const layout = createLayout(sw.seed);
  const rng = createRng(sw.seed).fork("scene");
  const s = createShared(LONE_TREE_MEADOW, { painterly });
  const tex = {
    grass: grassAtlas(sw.seed ^ 0x9e37),
    leaf: leafAtlas(sw.seed ^ 0x51ed),
    flower: flowerAtlas(sw.seed ^ 0x2f1b),
    strokes: groundStrokes(sw.seed ^ 0x7c15),
    weave: canvasWeave(sw.seed ^ 0x0b5e),
  };
  const height = createHeightField(layout);
  const model = buildTreeModel(layout, rng.fork("tree"));
  const treeOcc = treeOccluders(model);
  const propOcc = propOccluders(layout);
  const occ = { spheres: [...treeOcc.spheres, ...propOcc.spheres], capsules: [...treeOcc.capsules, ...propOcc.capsules] };
  const shadowRT = bakeGroundShadow(renderer, occ, s.sunDir, height.texture, height.uvOf);
  const shadowDeps = { shadowTex: shadowRT.texture, shadowUv };

  const world = new THREE.Scene();
  world.name = "world";
  const terrain = createTerrain(layout, s, { strokes: tex.strokes, ...shadowDeps });
  const tree = createTree(model, occ, s, rng.fork("leaves"), { leafAtlas: tex.leaf, strokes: tex.strokes });
  const props = createProps(layout, treeOcc, s, rng.fork("props"), { strokes: tex.strokes });
  const grass = createGrass(s, { atlas: tex.grass, height, ...shadowDeps });
  const flowers = createFlowers(layout, rng.fork("flowers"), s, { atlas: tex.flower, height, ...shadowDeps }, {
    webgpu: isWebGPU,
    count: sw.flowers ?? FLOWER_DEFAULT,
  });
  world.add(terrain.mesh, tree.group, props.group, grass.mesh, flowers.mesh);
  const sky = createSky(s, rng.fork("sky"), { strokes: tex.strokes });

  if (!painterly) {
    // The control: plain three.js lighting, a sun and a hemisphere light.
    const r = LONE_TREE_MEADOW;
    const lin = (c: number[]) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);
    const sun = new THREE.DirectionalLight(lin(r.sun), 3.2);
    sun.position.copy(s.sunDir).multiplyScalar(100);
    const hemi = new THREE.HemisphereLight(lin(r.skyMid), lin(r.grassDeep[0]), 1.1);
    world.add(sun, sun.target, hemi);
  }

  // Camera and controls.
  const viewIndex = sw.view ?? 0;
  const pose = viewPose(layout, viewIndex);
  const camera = new THREE.PerspectiveCamera(pose.view.fov, 1, 0.3, 9000);
  camera.position.set(...pose.position);
  camera.lookAt(...pose.target);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(...pose.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.minDistance = 8;
  controls.maxDistance = 160;
  controls.minPolarAngle = 0.18 * Math.PI;
  controls.maxPolarAngle = 0.5 * Math.PI - 0.02;
  controls.rotateSpeed = 0.6;
  controls.zoomSpeed = 0.7;
  controls.enabled = !sw.capture;
  controls.update();

  const post = painterly ? createPost(s, { weave: tex.weave, strokes: tex.strokes }, { brush: sw.brush ?? LONE_TREE_MEADOW.brush }) : null;
  ws.setBrush = (b: number) => post?.setBrush(Math.max(0, Math.min(1, b)));

  const buffer = new THREE.Vector2();
  let sceneH = 1;
  const resize = () => {
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.getDrawingBufferSize(buffer);
    camera.aspect = buffer.x / buffer.y;
    camera.updateProjectionMatrix();
    const auto = Math.min(1, Math.sqrt(SCENE_PIXEL_CAP / (buffer.x * buffer.y)));
    const scale = sw.scale ?? auto;
    const w = Math.max(1, Math.round(buffer.x * scale));
    const h = Math.max(1, Math.round(buffer.y * scale));
    post?.setSize(w, h, buffer.x, buffer.y);
    sceneH = post ? h : buffer.y;
    ws.stats = {
      ...(ws.stats ?? {}),
      drawingBuffer: [buffer.x, buffer.y],
      scene: post ? [w, h] : [buffer.x, buffer.y],
      scale: post ? w / buffer.x : 1,
      dpr,
    };
  };
  resize();
  window.addEventListener("resize", resize);

  const frozen = sw.capture || sw.reducedMotion;
  const clock = new THREE.Timer();
  let worldTime = FROZEN_TIME;
  const basis = { x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3() };

  const updateFrame = () => {
    clock.update();
    if (!frozen) worldTime += Math.min(clock.getDelta(), 0.1);
    s.u.time.value = worldTime;
    if (controls.enabled) {
      controls.update();
      // Stay above the ground.
      const floor = layout.height(camera.position.x, camera.position.z) + 1.2;
      if (camera.position.y < floor) camera.position.y = floor;
    }
    camera.updateMatrixWorld();
    camera.matrixWorld.extractBasis(basis.x, basis.y, basis.z);
    s.u.camRight.value.copy(basis.x);
    s.u.camUp.value.copy(basis.y);
    s.u.camForward.value.copy(basis.z).negate();
    s.u.pixelScale.value = sceneH / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    flowers.update(camera);
  };

  type Around = (label: string, run: () => void) => void;
  const direct: Around = (_l, run) => run();
  const renderFrame = (around: Around = direct) => {
    updateFrame();
    if (flowers.computeNodes.length) around("flowers:cull", () => renderer.compute(flowers.computeNodes));
    renderer.setRenderTarget(post ? post.sceneRT : null);
    renderer.autoClear = true;
    around("world", () => renderer.render(world, camera));
    renderer.autoClear = false;
    around("sky", () => renderer.render(sky.scene, camera));
    if (post) post.render(renderer, around === direct ? undefined : around);
    ws.frame++;
  };

  renderer.setRenderTarget(post ? post.sceneRT : null);
  await renderer.compileAsync(world, camera);
  await renderer.compileAsync(sky.scene, camera);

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
  const updateOverlay = (now: number) => {
    if (!overlay || now - lastOverlay < 500) return;
    lastOverlay = now;
    const t = ws.perf ?? {};
    const g = budgetLines(t);
    const st = ws.stats ?? {};
    const sc = st.scene as number[] | undefined;
    const db = st.drawingBuffer as number[] | undefined;
    overlay.textContent = [
      `${ws.backend}${painterly ? "" : " · control"}`,
      `frame ${median(frameMs).toFixed(2)} ms`,
      `gpu   ${g.total.toFixed(2)} ms`,
      `  terrain+foliage+flowers ${g.scene.toFixed(2)}`,
      `  sky ${g.sky.toFixed(2)}`,
      `  post ${g.post.toFixed(2)}`,
      `buffer ${db?.join("×")} · scene ${sc?.join("×")} (scale ${Number(st.scale ?? 1).toFixed(2)})`,
    ].join("\n");
  };

  // The loop. Rendering stops while the tab is hidden or the canvas is off-screen.
  let raf = 0;
  let visible = document.visibilityState !== "hidden";
  let onScreen = true;
  let benching = false;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    if (lastT) {
      frameMs.push(now - lastT);
      if (frameMs.length > 60) frameMs.shift();
    }
    lastT = now;
    renderFrame();
    if (sw.perf && !collecting) {
      collecting = true;
      collectGpu(renderer, inspector)
        .then((t) => {
          if (Object.keys(t).length) ws.perf = t;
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

  ws.bench = async (frames = 60) => {
    benching = true;
    run();
    renderFrame();
    await collectGpu(renderer, inspector); // flush anything pending
    const useTimestamps = gpuTimersAvailable(renderer);
    const samples: PassTimes[] = [];
    for (let i = 0; i < frames; i++) {
      if (useTimestamps) {
        renderFrame();
        samples.push(await collectGpu(renderer, inspector));
      } else {
        const ft = finishTimer(renderer);
        renderFrame(ft.around);
        samples.push(ft.out);
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    benching = false;
    run();
    const keys = [...new Set(samples.flatMap((x) => Object.keys(x)))];
    const medians: Record<string, number> = {};
    for (const k of keys) medians[k] = median(samples.map((x) => x[k] ?? 0));
    const lines = samples.map(budgetLines);
    const result: Bench = {
      backend: ws.backend,
      frames,
      drawingBuffer: [buffer.x, buffer.y],
      scene: (ws.stats?.scene as [number, number]) ?? [buffer.x, buffer.y],
      timer: useTimestamps ? "timestamp-query" : "gl.finish",
      medians: {
        ...medians,
        scene: median(lines.map((l) => l.scene)),
        sky: median(lines.map((l) => l.sky)),
        post: median(lines.map((l) => l.post)),
        total: median(lines.map((l) => l.total)),
      },
    };
    return result;
  };

  // A few frames so every pipeline and texture is warm before anyone looks.
  for (let i = 0; i < 3; i++) renderFrame();
  ws.stats = {
    ...(ws.stats ?? {}),
    grassTufts: grass.tufts,
    flowers: flowers.count,
    leafCards: tree.cards,
    cloudPuffs: sky.puffs,
    frozen,
    view: viewIndex,
    seed: sw.seed,
    brush: sw.brush ?? LONE_TREE_MEADOW.brush,
  };
  run();
  await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  ws.ready = true;
}

const switches = readSwitches();
start(switches).catch((err: unknown) => {
  console.error(err);
  showStill(err instanceof Error ? err.message : String(err));
});
