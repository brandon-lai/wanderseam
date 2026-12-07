import * as THREE from "three/webgpu";
import type { Ground, WorldClient } from "../world/client.ts";
import { edgeDistance } from "../world/edge.ts";
import type { CamPose, Vec3, World } from "../world/types.ts";
import { createChecks, type Checks } from "./checks.ts";
import type { RiftFrame } from "./riftchecks.ts";
import type { Input, PadState } from "./input.ts";
import type { Knife, KnifeEvent } from "./knife.ts";
import { SOLID_QUERY, type Physics } from "./physics.ts";
import type { Player } from "./player.ts";
import type { Rig } from "./rig.ts";
import type { CapIn, CapOut } from "./capture-worker.ts";

// window.__ws.play: the test hook. It plays the game the way a player does, through the
// same listeners and the same gamepad poller (src/play/input.ts), and reads back what
// happened. The Phase 1 gate's walks, the sweep and the planted frames are driven through
// it (tools/walk.mjs), and so is anyone's own check. It's harmless in production: it can
// only do what a player's keys, mouse and pad can, plus stand the walker somewhere (the
// sweep) and hold the camera at a pose (the planted frames), and both are visible on
// screen. It is documented in the README ("The test hook").

const DEG = Math.PI / 180;
/** Standard-mapping buttons the pilot presses. */
const A = 0;
const X = 2;
const L3 = 10;
/** The pilot counts a waypoint reached within this many metres (the last one: `within`). */
const WAYPOINT_R = 1.2;
/** No headway for this long and the pilot tries something: a hop, a sidestep, a new route. */
const NO_HEADWAY_S = 2;
const HEADWAY_M = 0.5;
const SIDESTEP_S = 0.8;
const MAX_RECOVERIES = 8;

export type HookDeps = {
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  rig: Rig | null;
  input: Input | null;
  /** The figure's world and land (a crossing changes them). */
  world: () => World;
  ground: () => Ground;
  /** The camera's world and land (it follows the figure through a rift a moment later). */
  camWorld: () => World;
  camGround: () => Ground;
  /** The figure's root in the camera's world (the same point unless they're in different worlds). */
  figureInCam: () => Vec3;
  client: WorldClient;
  play: () => { player: Player; physics: Physics } | null;
  knife: Knife | null;
  invalidate: () => void;
  stage: () => string;
  /** What the frame showed of rifts and worlds, for the Phase 3 checks. */
  rifts?: () => RiftFrame;
  hidden?: () => boolean;
  /** Leaning into a window (the stuck check lets the pane's stop be). */
  leaning?: () => boolean;
  /** More columns for the recording (the game's crossing state), after the hook's own. */
  extra?: { columns: string[]; row: () => number[] };
};

/** A drawn frame kept for the frame captures: a small copy for the diffs, and a larger one
 *  when it is a strip frame (tag). */
const CAP_W = 360;
const CAP_H = 225;
const SNAP_W = 720;
const SNAP_H = 450;
/** Frames after the camera's swap that the "after" strip frame is. */
const AFTER_FRAMES = 18;

export type WalkOptions = {
  /** Run (the pad's left-stick click) while more than `walkLast` metres from the goal. */
  run?: boolean;
  /** Metres from the goal to walk instead of run (default 20). */
  walkLast?: number;
  /** Done within this many metres of the goal (default 1.5). */
  within?: number;
  /** Give up after this long (default: from the route's length). */
  timeoutMs?: number;
  /** Hop every this many seconds on the way (0: never). */
  hopEvery?: number;
};

export type WalkResult = {
  ok: boolean;
  reason: string;
  ms: number;
  feet: Vec3;
  /** Metres left to the goal. */
  left: number;
  route: { points: number; length: number; planMs: number };
  recoveries: number;
  hops: number;
};

type Walk = {
  goal: [number, number];
  pts: number[];
  i: number;
  opts: Required<Omit<WalkOptions, "timeoutMs">> & { timeoutMs: number };
  t0: number;
  best: number;
  lastHeadway: number;
  recoveries: number;
  hops: number;
  nextHop: number;
  side: { until: number; dir: number } | null;
  replanning: boolean;
  running: boolean;
  /** Ticks left with the stick centred (to end a run latch). */
  rest: number;
  routeInfo: WalkResult["route"];
  resolve: (r: WalkResult) => void;
};

type Steer = { dir: [number, number]; until: number; run: boolean; resolve: (r: { maxEdge: number; steps: number; feet: Vec3 }) => void; maxEdge: number; steps: number };

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const KEY_NAMES: Record<string, string> = {
  Space: " ",
  ShiftLeft: "Shift",
  ShiftRight: "Shift",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  Comma: ",",
  Period: ".",
  Minus: "-",
  Equal: "=",
};

export function createHook(d: HookDeps) {
  const { canvas, camera, rig, input, client } = d;
  // The pilot's pad: sticks and buttons, sent through the input's virtual pad each frame.
  const axes = [0, 0, 0, 0];
  const buttons = new Array<boolean>(17).fill(false);
  const oneShot = new Set<number>();
  let manualPad: PadState | null = null;
  let plugged = false;
  let walk: Walk | null = null;
  let steer: Steer | null = null;
  let override: CamPose | null = null;
  // Recording: one row per drawn frame.
  let recording = false;
  let rows: number[][] = [];
  let checkMs = 0;
  const all = { frameMs: [] as number[], simMs: [] as number[] };
  const recordT0 = { at: 0 };
  let checks: Checks | null = null;
  const extraCols = d.extra?.columns ?? [];
  const swapCol = { f: extraCols.indexOf("swapsF"), c: extraCols.indexOf("swapsC") };

  // Frame captures: each drawn frame copied (on the GPU, at once, in the frame's own task, so
  // it is the frame as drawn) and read back later, while the page idles.
  let capOn = false;
  let frameN = 0;
  const diffs: number[][] = [];
  const snaps: { tag: string; t: number; url: string }[] = [];
  const wantTags: string[] = [];
  let lastSwaps = { f: -1, c: -1 };
  let afterIn = -1;
  let dropped = 0;
  let pending = 0;
  let capWorker: Worker | null = null;
  // The copies go to the worker in frame order (each waits for the one before).
  let sendChain: Promise<void> = Promise.resolve();
  const worker = () => {
    if (!capWorker) {
      capWorker = new Worker(new URL("./capture-worker.ts", import.meta.url), { type: "module" });
      capWorker.onmessage = (e: MessageEvent<CapOut>) => {
        pending--;
        if (e.data.diff) diffs.push(e.data.diff);
        if (e.data.snap) snaps.push(e.data.snap);
      };
    }
    return capWorker;
  };
  const capture = (now: number, extra: number[] | null) => {
    frameN++;
    if (!capOn) return;
    const tags = wantTags.splice(0);
    if (extra && swapCol.f >= 0) {
      const f = extra[swapCol.f];
      const c = extra[swapCol.c];
      if (lastSwaps.f >= 0 && f > lastSwaps.f) tags.push("figure");
      if (lastSwaps.c >= 0 && c > lastSwaps.c) {
        tags.push("camera");
        afterIn = AFTER_FRAMES;
      }
      lastSwaps = { f, c };
    }
    if (afterIn >= 0 && afterIn-- === 0) tags.push("after");
    // Never more than about 15 s behind: past that, copies are skipped (their diffs lost, counted).
    if (pending > 900 && !tags.length) {
      dropped++;
      return;
    }
    const canvas = d.canvas;
    const msg = {
      n: frameN,
      t: Math.round((performance.timeOrigin + now) * 10) / 10,
      hidden: d.hidden?.() || canvas.getAnimations().length > 0 ? 1 : 0,
      tag: tags.length ? tags.join("+") : undefined,
    };
    // Copied on the GPU now, in the frame's own task (the frame as drawn); read back in the worker.
    const small = createImageBitmap(canvas, { resizeWidth: CAP_W, resizeHeight: CAP_H, resizeQuality: "low" });
    const big = tags.length ? createImageBitmap(canvas, { resizeWidth: SNAP_W, resizeHeight: SNAP_H, resizeQuality: "medium" }) : null;
    pending++;
    const w = worker();
    sendChain = sendChain
      .then(async () => {
        const sm = await small;
        const bg = big ? await big : undefined;
        w.postMessage({ ...msg, small: sm, big: bg } satisfies CapIn, bg ? [sm, bg] : [sm]);
      })
      .catch(() => {
        pending--;
        dropped++;
      });
  };

  const need = () => {
    const p = d.play();
    if (!rig || !input) throw new Error("no play in capture mode");
    if (!p) throw new Error(`not playing yet (stage ${d.stage()})`);
    return p;
  };

  // ---- Input, the player's own path ----

  const key = (code: string, down: boolean) => {
    window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { code, key: KEY_NAMES[code] ?? code.replace(/^Key/, "").toLowerCase(), bubbles: true, cancelable: true }));
  };
  const tap = async (code: string, ms = 90) => {
    key(code, true);
    await sleep(ms);
    key(code, false);
  };
  const pointer = (type: string, init: PointerEventInit) =>
    canvas.dispatchEvent(new PointerEvent(type, { pointerId: 41, pointerType: "mouse", isPrimary: true, bubbles: true, cancelable: true, ...init }));
  /** A left-button drag of dx, dy CSS pixels spread over `ms` (mouse look). */
  const drag = async (dx: number, dy: number, ms = 600) => {
    const r = canvas.getBoundingClientRect();
    let x = r.left + r.width / 2;
    let y = r.top + r.height / 2;
    pointer("pointerdown", { button: 0, buttons: 1, clientX: x, clientY: y });
    const t0 = performance.now();
    let sentX = 0;
    let sentY = 0;
    for (;;) {
      await nextFrame();
      const k = Math.min(1, (performance.now() - t0) / Math.max(1, ms));
      const mx = Math.round(dx * k - sentX);
      const my = Math.round(dy * k - sentY);
      if (mx || my) {
        x += mx;
        y += my;
        sentX += mx;
        sentY += my;
        pointer("pointermove", { button: -1, buttons: 1, clientX: x, clientY: y, movementX: mx, movementY: my });
      }
      if (k >= 1) break;
    }
    pointer("pointerup", { button: 0, buttons: 0, clientX: x, clientY: y });
  };
  // The knife, as the mouse draws it: the right button held, and a left drag while it is
  // (the second button arrives as a pointermove, as a real chorded press does).
  const center = () => {
    const r = canvas.getBoundingClientRect();
    return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  };
  let knifeHeld = false;
  const draw = async (frames = 4) => {
    if (!knifeHeld) pointer("pointerdown", { button: 2, buttons: 2, ...center() });
    knifeHeld = true;
    for (let i = 0; i < frames; i++) await nextFrame();
  };
  const sheathe = () => {
    if (knifeHeld) pointer("pointerup", { button: 2, buttons: 0, ...center() });
    knifeHeld = false;
  };
  const toClient = (ndc: [number, number]) => {
    const r = canvas.getBoundingClientRect();
    return { clientX: r.left + ((ndc[0] + 1) / 2) * r.width, clientY: r.top + ((1 - ndc[1]) / 2) * r.height };
  };
  type CutOptions = {
    /** The curve passes this many metres to the left of the chord's middle (0: straight). */
    bend?: number;
    /** How long the drag takes. */
    ms?: number;
    /** Keep the knife drawn afterwards (the next cut follows at once). */
    keep?: boolean;
  };
  /**
   * A cut on the knife's plane from a to b: u metres right of its centre, v above the
   * ground there. The knife is drawn if it isn't, the drag is drawn over `ms`, released,
   * and the knife's state read a frame after the cut lands.
   */
  const cut = async (a: [number, number], b: [number, number], o: CutOptions = {}) => {
    need();
    const k = d.knife!;
    await draw();
    const ms = o.ms ?? 350;
    const bend = o.bend ?? 0;
    const cu = b[0] - a[0];
    const cv = b[1] - a[1];
    const l = Math.hypot(cu, cv) || 1;
    // The control point that puts the curve's middle `bend` to the chord's left.
    const c: [number, number] = [(a[0] + b[0]) / 2 - (cv / l) * bend * 2, (a[1] + b[1]) / 2 + (cu / l) * bend * 2];
    const at = (t: number): [number, number] => {
      const m = 1 - t;
      return [m * m * a[0] + 2 * m * t * c[0] + t * t * b[0], m * m * a[1] + 2 * m * t * c[1] + t * t * b[1]];
    };
    const screen = (t: number) => {
      const p = at(t);
      const s = k.toScreen(p[0], p[1]);
      if (!s) throw new Error(`cut point ${p.map(r3)} is behind the camera`);
      return toClient(s);
    };
    const before = k.cuts;
    pointer("pointermove", { button: 0, buttons: 3, ...screen(0) });
    const t0 = performance.now();
    for (;;) {
      await nextFrame();
      const t = Math.min(1, (performance.now() - t0) / Math.max(1, ms));
      pointer("pointermove", { button: -1, buttons: 3, ...screen(t) });
      if (t >= 1) break;
    }
    pointer("pointermove", { button: 0, buttons: 2, ...screen(1) });
    const releasedAt = performance.timeOrigin + performance.now();
    await nextFrame();
    await nextFrame();
    if (!o.keep) sheathe();
    return { landed: k.cuts > before, releasedAt, ...knifeState() };
  };
  const knifeEvents: (KnifeEvent & { t: number })[] = [];
  let stopEvents: (() => void) | null = null;
  const knifeState = () => {
    const st = d.knife!.state();
    const rift = (x: typeof st.active) =>
      x && { ...x, length: r3(x.length), angle: r3(x.angle), age: r3(x.age), width: r3(x.width) };
    return {
      ...st,
      reach: st.reach === null ? null : r3(st.reach),
      ms: r3(st.ms),
      last: st.last && { ...st.last, length: r3(st.last.length), angle: r3(st.last.angle) },
      active: rift(st.active),
      healing: rift(st.healing),
    };
  };

  /** Scroll: positive dy zooms out (wider), negative in. Sent in notches of at most 100 px. */
  const wheel = async (dy: number, ms = 300) => {
    const r = canvas.getBoundingClientRect();
    const notches = Math.max(1, Math.ceil(Math.abs(dy) / 100));
    for (let i = 0; i < notches; i++) {
      canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: dy / notches, deltaMode: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));
      if (i < notches - 1) await sleep(ms / notches);
    }
  };
  const press = (button: number) => oneShot.add(button);

  // ---- The pilot ----

  /** Stick axes for a world direction, given which way the camera's forward is. */
  const stickFor = (ux: number, uz: number): [number, number] => {
    const h = rig!.heading();
    const my = ux * Math.cos(h) + uz * Math.sin(h);
    const mx = -ux * Math.sin(h) + uz * Math.cos(h);
    // Stick up is negative y.
    return [mx, -my];
  };

  const routeLength = (from: [number, number], pts: number[], i = 0) => {
    let len = 0;
    let [px, pz] = from;
    for (let k = i * 2; k < pts.length; k += 2) {
      len += Math.hypot(pts[k] - px, pts[k + 1] - pz);
      px = pts[k];
      pz = pts[k + 1];
    }
    return len;
  };

  const finishWalk = (ok: boolean, reason: string) => {
    if (!walk) return;
    const w = walk;
    walk = null;
    axes[0] = axes[1] = 0;
    const feet = d.play()?.player.walker.state.feet ?? d.world().arrival.figure;
    w.resolve({
      ok,
      reason,
      ms: Math.round(performance.now() - w.t0),
      feet: feet.map(r3) as Vec3,
      left: r3(Math.hypot(w.goal[0] - feet[0], w.goal[1] - feet[2])),
      route: w.routeInfo,
      recoveries: w.recoveries,
      hops: w.hops,
    });
  };

  const replan = (w: Walk) => {
    if (w.replanning) return;
    w.replanning = true;
    const feet = d.play()!.player.walker.state.feet;
    void client
      .route([feet[0], feet[2]], w.goal)
      .then((r) => {
        if (walk !== w) return;
        if (r.route) {
          w.pts = r.route;
          w.i = 0;
        }
      })
      .catch(() => {})
      .finally(() => (w.replanning = false));
  };

  /** One frame of the pilot, before the input is read. */
  const tick = (dt: number) => {
    void dt;
    const p = d.play();
    const now = performance.now();
    if (p && walk) {
      const w = walk;
      const feet = p.player.walker.state.feet;
      let wx = w.pts[w.i * 2];
      let wz = w.pts[w.i * 2 + 1];
      const last = w.i * 2 >= w.pts.length - 2;
      const dw = Math.hypot(wx - feet[0], wz - feet[2]);
      if (!last && dw < WAYPOINT_R) {
        w.i++;
        wx = w.pts[w.i * 2];
        wz = w.pts[w.i * 2 + 1];
      }
      const toGoal = Math.hypot(w.goal[0] - feet[0], w.goal[1] - feet[2]);
      const left = routeLength([feet[0], feet[2]], w.pts, w.i);
      if (toGoal <= w.opts.within || (last && dw <= w.opts.within)) {
        finishWalk(true, "arrived");
      } else if (now - w.t0 > w.opts.timeoutMs) {
        finishWalk(false, "timeout");
      } else {
        if (left < w.best - HEADWAY_M) {
          w.best = left;
          w.lastHeadway = now;
        } else if (now - w.lastHeadway > NO_HEADWAY_S * 1000 && !w.side) {
          // No headway: hop, then sidestep, then a new route, in turn.
          w.recoveries++;
          w.lastHeadway = now;
          const k = w.recoveries % 3;
          if (k === 1) {
            press(A);
            w.hops++;
          } else if (k === 2) w.side = { until: now + SIDESTEP_S * 1000, dir: w.recoveries % 2 ? 1 : -1 };
          else replan(w);
          if (w.recoveries > MAX_RECOVERIES) finishWalk(false, "stuck");
        }
        if (walk) {
          let ux = wx - feet[0];
          let uz = wz - feet[2];
          const l = Math.hypot(ux, uz) || 1;
          ux /= l;
          uz /= l;
          if (w.side) {
            if (now > w.side.until) w.side = null;
            else {
              const s = w.side.dir;
              [ux, uz] = [-uz * s, ux * s];
            }
          }
          if (w.opts.hopEvery > 0 && now > w.nextHop) {
            press(A);
            w.hops++;
            w.nextHop = now + w.opts.hopEvery * 1000;
          }
          const wantRun = w.opts.run && left > w.opts.walkLast;
          if (w.rest > 0) {
            w.rest--;
            axes[0] = axes[1] = 0;
          } else {
            [axes[0], axes[1]] = stickFor(ux, uz);
            if (wantRun && !w.running) {
              press(L3);
              w.running = true;
            } else if (!wantRun && w.running) {
              // A pad's run latch ends when the stick comes back to rest: one frame of it.
              w.running = false;
              w.rest = 1;
              axes[0] = axes[1] = 0;
            }
          }
        }
      }
    } else if (p && steer) {
      const s = steer;
      const st = p.player.walker.state;
      s.maxEdge = Math.max(s.maxEdge, st.edge);
      s.steps++;
      if (now > s.until) {
        steer = null;
        axes[0] = axes[1] = 0;
        s.resolve({ maxEdge: r3(s.maxEdge), steps: s.steps, feet: st.feet.map(r3) as Vec3 });
      } else {
        [axes[0], axes[1]] = stickFor(s.dir[0], s.dir[1]);
        if (s.run && s.steps === 1) press(L3);
      }
    }
    if (!input) return;
    if (manualPad) {
      input.setVirtualPad(manualPad);
      plugged = true;
      return;
    }
    // Once the hook has touched the pad it stays plugged in, at rest when the pilot is idle:
    // the poller finds button edges by comparing with the pad's last state, so unplugging it
    // with a button down would swallow that button's next press. A pad at rest is not input.
    if (!plugged && !axes.some((v) => v !== 0) && oneShot.size === 0 && !buttons.some(Boolean)) return;
    plugged = true;
    const b = buttons.slice();
    for (const i of oneShot) b[i] = true;
    oneShot.clear();
    input.setVirtualPad({ axes: axes.slice(), buttons: b });
  };

  const walkTo = async (x: number, z: number, options: WalkOptions = {}): Promise<WalkResult> => {
    const p = need();
    if (walk) finishWalk(false, "replaced");
    steer = null;
    const feet = p.player.walker.state.feet;
    const t = performance.now();
    const r = await client.route([feet[0], feet[2]], [x, z]);
    const planMs = performance.now() - t;
    const pts = r.route ?? [x, z];
    const length = routeLength([feet[0], feet[2]], pts);
    const speed = options.run ? 3.6 : 1.3;
    const opts = {
      run: !!options.run,
      walkLast: options.walkLast ?? 20,
      within: options.within ?? 1.5,
      hopEvery: options.hopEvery ?? 0,
      timeoutMs: options.timeoutMs ?? Math.round((length / speed) * 1600 + 15000),
    };
    return new Promise<WalkResult>((resolve) => {
      const now = performance.now();
      walk = {
        goal: [x, z],
        pts,
        i: 0,
        opts,
        t0: now,
        best: Infinity,
        lastHeadway: now,
        recoveries: 0,
        hops: 0,
        nextHop: now + opts.hopEvery * 1000,
        side: null,
        replanning: false,
        running: false,
        rest: 0,
        routeInfo: { points: pts.length / 2, length: r3(length), planMs: r3(planMs) },
        resolve,
      };
      if (!r.route) walk.routeInfo.points = 0;
    });
  };

  /** Holds the stick toward a world direction for `seconds` (e.g. outward, into the edge). */
  const steerFor = (dirX: number, dirZ: number, seconds: number, run = false) => {
    need();
    if (walk) finishWalk(false, "replaced");
    const l = Math.hypot(dirX, dirZ) || 1;
    return new Promise<{ maxEdge: number; steps: number; feet: Vec3 }>((resolve) => {
      steer = { dir: [dirX / l, dirZ / l], until: performance.now() + seconds * 1000, run, resolve, maxEdge: 0, steps: 0 };
    });
  };

  const stop = () => {
    finishWalk(false, "stopped");
    if (steer) {
      const s = steer;
      steer = null;
      s.resolve({ maxEdge: s.maxEdge, steps: s.steps, feet: d.play()?.player.walker.state.feet ?? d.world().arrival.figure });
    }
    axes.fill(0);
    buttons.fill(false);
    oneShot.clear();
  };

  // ---- Reads ----

  const dir = new THREE.Vector3();
  const state = () => {
    const p = d.play();
    camera.getWorldDirection(dir);
    const cam = rig?.state();
    const base = {
      stage: d.stage(),
      seed: d.world().seed,
      hash: d.world().hash,
      t: Math.round(performance.now()),
      camera: {
        eye: [camera.position.x, camera.position.y, camera.position.z].map(r3) as Vec3,
        pitchDeg: r3(Math.asin(Math.max(-1, Math.min(1, dir.y))) / DEG),
        headingDeg: r3(Math.atan2(dir.z, dir.x) / DEG),
        fov: r3(camera.fov),
        mode: cam?.mode ?? "capture",
        yawDeg: cam ? r3(cam.yaw / DEG) : null,
        elDeg: cam ? r3(cam.el / DEG) : null,
        zoom: cam ? r3(cam.zoom) : null,
        distance: cam ? r3(cam.distance) : null,
        cleared: cam?.cleared ?? 0,
        blending: cam?.blending ?? false,
        posed: !!override,
      },
      pilot: walk ? { goal: walk.goal, waypoint: walk.i, of: walk.pts.length / 2, running: walk.running } : steer ? { steer: steer.dir } : null,
    };
    if (!p) return { ...base, playing: false as const };
    const w = p.player.walker.state;
    return {
      ...base,
      playing: true as const,
      feet: w.feet.map(r3) as Vec3,
      shown: p.player.shown.root.map(r3) as Vec3,
      facingDeg: r3(w.facing / DEG),
      grounded: w.grounded,
      steep: w.steep,
      speed: r3(w.speed),
      vy: r3(w.vy),
      edge: r3(w.edge),
      steer: r3(w.steer),
      groundDeg: Number.isFinite(w.groundDeg) ? r3(w.groundDeg) : null,
      sitting: p.player.sitting,
      seat: p.player.seatIndex,
      idle: r3(p.player.idle),
      held: input?.held() ?? [],
    };
  };

  const pct = (xs: number[], q: number) => {
    if (!xs.length) return NaN;
    const s = xs.slice().sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.max(0, Math.round((q / 100) * (s.length - 1))))];
  };

  /** After every drawn frame (frameMs: since the last drawn frame, NaN after a pause): the
   *  row for the recording, and the frame checks. */
  const onFrame = (now: number, frameMs: number, simMs: number) => {
    const share = checks?.frame() ?? NaN;
    const extra = d.extra && (recording || capOn) ? d.extra.row() : null;
    capture(now, extra);
    if (!recording) return;
    if (Number.isFinite(frameMs)) all.frameMs.push(frameMs);
    all.simMs.push(simMs);
    const p = d.play();
    const w = p?.player.walker.state;
    camera.getWorldDirection(dir);
    rows.push([
      Math.round((performance.timeOrigin + now) * 10) / 10,
      r3(frameMs),
      r3(simMs),
      p?.player.steps ?? 0,
      r3(Math.asin(Math.max(-1, Math.min(1, dir.y))) / DEG),
      r3(camera.fov),
      r3(share),
      r3(camera.position.x),
      r3(camera.position.y),
      r3(camera.position.z),
      w ? r3(w.feet[0]) : NaN,
      w ? r3(w.feet[1]) : NaN,
      w ? r3(w.feet[2]) : NaN,
      w ? r3(w.speed) : NaN,
      ["follow", "arrival", "wide", "sit"].indexOf(rig?.mode ?? "") ,
      p?.player.sitting ? 1 : 0,
      r3(d.knife?.ms ?? 0),
      d.knife?.state().marks ?? 0,
      d.knife?.holding ? 1 : 0,
      ...(extra ?? []).map(r3),
    ]);
  };

  const frameStats = () => {
    const f = all.frameMs;
    const s = all.simMs;
    return {
      seconds: recordT0.at ? r3((performance.now() - recordT0.at) / 1000) : 0,
      frames: f.length,
      frameMs: { median: r3(pct(f, 50)), p95: r3(pct(f, 95)), p99: r3(pct(f, 99)), max: r3(pct(f, 100)) },
      /** Frames over 25 ms (a dropped frame at 60 Hz, with room for jitter). */
      dropped: f.filter((v) => v > 25).length,
      simMs: { median: r3(pct(s, 50)), p95: r3(pct(s, 95)), p99: r3(pct(s, 99)), max: r3(pct(s, 100)) },
    };
  };

  /** Stands the walker at a point (the nearest free spot within 12 m), facing `facingDeg`,
   *  with the follow camera snapped behind at its defaults. */
  const place = async (x: number, z: number, facingDeg: number) => {
    const p = need();
    stop();
    const spot = (await client.free([x, z], 12)) ?? [x, z];
    const y = d.ground().height(spot[0], spot[1]);
    const facing = facingDeg * DEG;
    p.player.teleport([spot[0], y, spot[1]], facing);
    checks?.teleported();
    rig!.snap([spot[0], y, spot[1]], facing);
    d.invalidate();
    // Two frames: the walker settles onto the ground and the camera is drawn there.
    await nextFrame();
    await nextFrame();
    return state();
  };

  return {
    tick,
    onFrame,
    /** The camera pose override (planted frames), applied after the rig each frame. */
    applyPose(): boolean {
      if (!override) return false;
      camera.position.set(...override.eye);
      camera.lookAt(...override.target);
      if (Math.abs(camera.fov - override.fov) > 1e-6) {
        camera.fov = override.fov;
        camera.updateProjectionMatrix();
      }
      camera.updateMatrixWorld();
      return true;
    },
    /** Called by the player after every physics step. */
    onStep: (...a: Parameters<Checks["step"]>) => {
      if (!checks?.on) return;
      const t = performance.now();
      checks.step(...a);
      checkMs += performance.now() - t;
    },
    /** The figure crossed into another world (crossing.ts): the checks' windows go with it. */
    carried(map: (p: [number, number, number]) => [number, number, number]) {
      checks?.carried(map);
    },
    /** Time the checks took inside the physics steps since the last call (not the game's). */
    takeCheckMs() {
      const v = checkMs;
      checkMs = 0;
      return v;
    },
    attach(p: { player: Player; physics: Physics }) {
      checks = createChecks({
        ground: d.ground,
        camWorld: d.camWorld,
        camGround: d.camGround,
        camera,
        rig: rig!,
        physics: () => p.physics,
        figure: () => ({ root: d.figureInCam(), sitting: !!p.player.sitting, speed: p.player.walker.state.speed, grounded: p.player.walker.state.grounded }),
        shareBand: [0.085, 0.115],
        rifts: d.rifts,
        hidden: d.hidden,
        leaning: d.leaning,
      });
    },
    api: {
      // Input: the same listeners a player's keys, mouse and pad reach.
      key,
      tap,
      drag,
      wheel,
      /** A whole pad state (standard mapping), or null to hand the pad back to the pilot. */
      pad: (s: PadState | null) => {
        manualPad = s ? { axes: s.axes.slice(), buttons: s.buttons.slice() } : null;
      },
      hop: () => press(A),
      knife: {
        draw,
        sheathe,
        cut,
        /** Space with F held: a doorway straight ahead. */
        doorway: async () => {
          need();
          const before = d.knife!.cuts;
          key("KeyF", true);
          await nextFrame();
          await nextFrame();
          const releasedAt = performance.timeOrigin + performance.now();
          await tap("Space");
          await nextFrame();
          key("KeyF", false);
          await nextFrame();
          return { landed: d.knife!.cuts > before, releasedAt, ...knifeState() };
        },
        /** Heals the open rift now. */
        heal: () => d.knife?.heal(),
        /** Starts keeping the knife's events (draw, slash, snap, stitch), each with the
         *  page's time; events() hands over those since the last call. */
        listen: () => {
          if (stopEvents) return;
          stopEvents = d.knife?.on((e) => knifeEvents.push({ ...e, t: r3(performance.timeOrigin + performance.now()) })) ?? null;
        },
        events: () => knifeEvents.splice(0),
        state: knifeState,
        /** A plane point (u, v) on screen, in NDC, or null behind the camera. */
        toScreen: (u: number, v: number) => d.knife?.toScreen(u, v) ?? null,
      },
      sit: () => press(X),
      release: () => {
        stop();
        manualPad = null;
        for (const c of input?.held() ?? []) key(c, false);
      },
      // The pilot.
      walkTo,
      steer: steerFor,
      stop,
      // Reads.
      state,
      pois: () => d.world().pois.map((p) => ({ kind: p.kind, pos: p.pos.map(r3), radius: p.radius, facing: r3(p.facing), height: p.height })),
      seats: () => d.world().seats.map((s) => ({ kind: s.kind, pos: s.pos.map(r3), facing: r3(s.facing), poi: s.poi, reach: r3(s.reach), sides: s.sides?.map(r3) })),
      accent: () => ({ ...d.world().accent, pos: d.world().accent.pos.map(r3) }),
      /** Every rock: kind, centre, radii and top above the centre (metres). */
      rocks: () => d.world().rocks.map((r) => ({ kind: r.kind, c: r.c.map(r3), r: r.r.map(r3), top: r3(r.top), rise: r3(r.c[1] + r.top - d.ground().height(r.c[0], r.c[2])) })),
      arrival: () => d.world().arrival,
      world: () => ({ seed: d.world().seed, hash: d.world().hash, recipe: d.world().recipe, hour: d.world().hour, nudge: d.world().nudge, genMs: d.world().genMs }),
      /** The edge distance at x, z: the rounded-square distance with the world's wobble (core < 520). */
      edge: (x: number, z: number) => r3(edgeDistance(d.world().edgeWobble, x, z)),
      /** Nearest free spot (the route planner's grid) within reach metres. */
      free: (x: number, z: number, reach = 12) => client.free([x, z], reach),
      route: (fromX: number, fromZ: number, toX: number, toZ: number) => client.route([fromX, fromZ], [toX, toZ]),
      /** The first solid (land, rock, wall, bench, wood) along a ray: the hit point and its
       *  distance, or null within `reach` metres. */
      raycast: (from: Vec3, dir: Vec3, reach = 100) => {
        const { physics } = need();
        const l = Math.hypot(...dir) || 1;
        const u = { x: dir[0] / l, y: dir[1] / l, z: dir[2] / l };
        const hit = physics.world.castRay(new physics.R.Ray({ x: from[0], y: from[1], z: from[2] }, u), reach, true, undefined, SOLID_QUERY);
        if (!hit) return null;
        const t = hit.timeOfImpact;
        return { at: [from[0] + u.x * t, from[1] + u.y * t, from[2] + u.z * t].map(r3) as Vec3, distance: r3(t) };
      },
      // Recording and checks.
      record: {
        start() {
          recording = true;
          rows = [];
          all.frameMs = [];
          all.simMs = [];
          recordT0.at = performance.now();
        },
        /** Rows since the last drain: epoch ms, frame ms, sim ms, physics steps, camera pitch
         *  and fov (degrees), figure share (NaN unless measured), eye xyz, feet xyz, speed,
         *  camera mode (0 follow, 1 arrival, 2 wide, 3 sit), seated, the knife's ms (its
         *  fabric steps and drawing, inside sim ms), marks drawn (stroke segments and lip
         *  vertices), in the hit-stop. */
        drain() {
          const out = rows;
          rows = [];
          return out;
        },
        stop() {
          recording = false;
          return frameStats();
        },
        columns: ["t", "frameMs", "simMs", "steps", "pitchDeg", "fovDeg", "share", "eyeX", "eyeY", "eyeZ", "feetX", "feetY", "feetZ", "speed", "mode", "seated", "knifeMs", "marks", "hitStop", ...extraCols],
      },
      /** Frame captures: every drawn frame copied as drawn (360×225) for the frame-to-frame
       *  diffs, and strip frames (720×450 JPEG) at the swaps (tags "figure", "camera", and
       *  "after", 18 frames after the camera's) and whenever snap(tag) asks for the next. */
      frames: {
        start() {
          capOn = true;
          const w = worker();
          sendChain = sendChain.then(() => w.postMessage("reset"));
          lastSwaps = { f: -1, c: -1 };
        },
        stop() {
          capOn = false;
        },
        snap(tag: string) {
          wantTags.push(tag);
          d.invalidate();
        },
        /** What has been read back since the last take: diffs ([epoch ms, mean, p99, share
         *  over 32 levels, hidden], each the change from the frame before, 0-255) and snaps. */
        take: () => ({ diffs: diffs.splice(0), snaps: snaps.splice(0), pending, dropped }),
        /** Waits until every captured frame is read back. */
        async flush(ms = 20000) {
          const end = performance.now() + ms;
          while (pending > 0 && performance.now() < end) await new Promise((r) => setTimeout(r, 50));
          return pending;
        },
      },
      frameStats,
      checks: {
        /** Starts counting; `shareBand` replaces the figure-share band (the pre-registered one). */
        start: (shareBand?: [number, number]) => {
          need();
          checks!.start(shareBand);
        },
        stop: () => checks?.stop(),
        report: () => checks?.report() ?? null,
      },
      // Placement and pose, for the sweep and the planted frames.
      place,
      pose: (p: { eye: Vec3; target: Vec3; fov?: number } | null) => {
        override = p ? { eye: p.eye, target: p.target, fov: p.fov ?? camera.fov, score: 0 } : null;
        d.invalidate();
      },
    },
  };
}

export type Hook = ReturnType<typeof createHook>;
export type HookApi = Hook["api"];
