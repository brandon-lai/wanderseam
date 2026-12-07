import * as THREE from "three/webgpu";
import type { Vec3 } from "../world/types.ts";
import { insideLoop } from "./crossing.ts";
import type { RiftView } from "./knife.ts";

// The Phase 3 gate's automated checks (docs/gates/phase-3-preregistration.md), run with the
// Phase 1 and 2 ones (checks.ts) after every drawn frame. They judge the crossing from the
// geometry, not from crossing.ts's own tests: each frame the figure (at chest height) and the
// eye are segments from where they were; one that passes a rift's plane near its opening must
// pass inside it, with the swap it makes, the eye only after the figure and clear of the lip,
// and never through a window.

/** Around the opening's outline, passing the plane is passing the rift (a lip, a post). */
const NEAR_EDGE = 0.3;
/** The figure is tested at its chest, where crossing.ts tests it. */
const CHEST = 0.9;
/** The open outline's longest edge: its points are the cloth's edge particles, which part
 *  to about 0.55 m as a doorway opens; a longer edge is a break in the loop. */
const LOOP_EDGE_MAX = 1;
/** The torn lip's band outside the outline (its widest ribbon and a margin): a corner of the
 *  camera's near plane passing the rift's plane there cuts the lip. */
const LIP_BAND = 0.2;
/** Knife marks (stroke segments and lip vertices) stay under Phase 2's bound: threads would be thousands. */
const MARKS_MAX = 2048;

export type RiftCheckName =
  | "worlds"
  | "figureEdge"
  | "figureWindow"
  | "figureNoSwap"
  | "cameraEdge"
  | "cameraLip"
  | "cameraWindow"
  | "cameraNoSwap"
  | "cameraBeforeFigure"
  | "portalNaN"
  | "outline"
  | "portalClip"
  | "thread";

export const RIFT_CHECKS: RiftCheckName[] = [
  "worlds",
  "figureEdge",
  "figureWindow",
  "figureNoSwap",
  "cameraEdge",
  "cameraLip",
  "cameraWindow",
  "cameraNoSwap",
  "cameraBeforeFigure",
  "portalNaN",
  "outline",
  "portalClip",
  "thread",
];

/** What a frame shows, from main.ts (the camera's world throughout). */
export type RiftFrame = {
  /** The camera's world. */
  seed: number;
  eye: Vec3;
  /** The figure's root in the camera's world, and which side it's on. */
  figure: Vec3;
  figureSide: "here" | "there";
  swaps: { figure: number; camera: number; back: number };
  /** Rifts with an opening in the camera's world (the open one and the one healing). */
  rifts: RiftView[];
  /** The map from a rift's far world into the camera's (after a camera crossing: from the
   *  world the camera left), if the rift has a link. */
  fromThere: (rift: number) => THREE.Matrix4 | null;
  worlds: number;
  portal: {
    vcam: THREE.PerspectiveCamera;
    oblique: boolean;
    M: THREE.Matrix4;
    /** The exit plane in the far world (point, normal into what draws). */
    point: THREE.Vector3;
    normal: THREE.Vector3;
    /** The hole shows the far world this frame. */
    showing: boolean;
    /** The camera's signed distance to the rift's plane (front positive). */
    s: number;
  } | null;
  /** Everything drawn this frame (scenes), for the thread check. */
  scenes: THREE.Object3D[];
  marks: number;
};

type Fail = (check: RiftCheckName, detail: Record<string, unknown>) => void;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const finite = (a: ArrayLike<number>) => {
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false;
  return true;
};

/** Plane coordinates of a point: along u, up from o, and out along n (the front). */
const planeOf = (r: RiftView, p: Vec3) => {
  const f = r.frame;
  const x = p[0] - f.o[0];
  const z = p[2] - f.o[2];
  return { a: x * f.u[0] + z * f.u[1], v: p[1] - f.o[1], s: x * f.n[0] + z * f.n[1] };
};

/** How many pairs of the loop's edges cross (0: a simple closed loop). */
function selfCrossing(loop: Float32Array, n: number) {
  let count = 0;
  const side = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  for (let i = 0; i < n; i++) {
    const i1 = (i + 1) % n;
    const ax = loop[i * 2];
    const ay = loop[i * 2 + 1];
    const bx = loop[i1 * 2];
    const by = loop[i1 * 2 + 1];
    for (let j = i + 2; j < n; j++) {
      const j1 = (j + 1) % n;
      if (j1 === i) continue;
      const cx = loop[j * 2];
      const cy = loop[j * 2 + 1];
      const dx = loop[j1 * 2];
      const dy = loop[j1 * 2 + 1];
      if (side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0) count++;
    }
  }
  return count;
}

export function createRiftChecks(fail: Fail) {
  let prev: { seed: number; eye: Vec3; figure: Vec3; corners: Vec3[]; side: "here" | "there"; swaps: RiftFrame["swaps"] } | null = null;
  const seen = { figure: 0, camera: 0 };
  let maxWorlds = 0;
  let maxLoopEdge = 0;
  let maxClipOff = 0;
  let maxMarks = 0;
  let maxSelfCross = 0;
  const v = new THREE.Vector3();
  const pv = new THREE.Matrix4();
  const plane = new THREE.Vector4();

  /** A segment against a rift's plane: where it passes it, if near the opening. */
  const passes = (r: RiftView, a: Vec3, b: Vec3, up: number, near = NEAR_EDGE) => {
    const p0 = planeOf(r, a);
    const p1 = planeOf(r, b);
    if (p0.s >= 0 === p1.s >= 0 || p0.s === p1.s) return null;
    const t = p0.s / (p0.s - p1.s);
    const u = p0.a + (p1.a - p0.a) * t;
    const h = p0.v + (p1.v - p0.v) * t + up;
    if (!insideLoop(r.loop, r.loopN, u, h, -near)) return null;
    return { u, h, inside: insideLoop(r.loop, r.loopN, u, h), front: p0.s >= 0 };
  };

  /** `corners`: the camera's near-plane corners this frame. */
  const frame = (f: RiftFrame, corners: Vec3[]) => {
    // Worlds alive.
    maxWorlds = Math.max(maxWorlds, f.worlds);
    if (f.worlds > 3) fail("worlds", { worlds: f.worlds });

    // The opening's outline: a closed loop of finite points, no gaps, some area.
    for (const r of f.rifts) {
      if (!r.open || r.healing) continue;
      const n = r.loopN;
      let area = 0;
      let edge = 0;
      let ok = n >= 3 && finite(r.loop.subarray(0, n * 2));
      if (ok)
        for (let i = 0, j = n - 1; i < n; j = i++) {
          const ax = r.loop[j * 2];
          const ay = r.loop[j * 2 + 1];
          const bx = r.loop[i * 2];
          const by = r.loop[i * 2 + 1];
          area += ax * by - bx * ay;
          edge = Math.max(edge, Math.hypot(bx - ax, by - ay));
        }
      maxLoopEdge = Math.max(maxLoopEdge, edge);
      const crossing = ok ? selfCrossing(r.loop, n) : -1;
      maxSelfCross = Math.max(maxSelfCross, crossing);
      ok = ok && edge <= LOOP_EDGE_MAX && Math.abs(area / 2) > 0.01 && crossing === 0;
      if (!ok) fail("outline", { rift: r.id, n, edge: r3(edge), area: r3(area / 2), crossing });
    }

    // The portal and its virtual camera: finite, and its near plane on the exit plane.
    const p = f.portal;
    if (p) {
      const nums = [
        ...p.M.elements,
        ...p.vcam.matrixWorld.elements,
        ...p.vcam.projectionMatrix.elements,
        p.point.x,
        p.point.y,
        p.point.z,
        p.normal.x,
        p.normal.y,
        p.normal.z,
      ];
      if (!finite(nums)) fail("portalNaN", { M: p.M.elements.map(r3), eye: p.vcam.position.toArray().map(r3) });
      else if (p.showing && p.s > p.vcam.near) {
        // The near clip plane in world space: z >= 0 (WebGPU) or z >= -w (WebGL) of P·V.
        pv.multiplyMatrices(p.vcam.projectionMatrix, p.vcam.matrixWorldInverse);
        const e = pv.elements;
        if (p.vcam.coordinateSystem === THREE.WebGPUCoordinateSystem) plane.set(e[2], e[6], e[10], e[14]);
        else plane.set(e[2] + e[3], e[6] + e[7], e[10] + e[11], e[14] + e[15]);
        const len = Math.hypot(plane.x, plane.y, plane.z);
        v.set(plane.x / len, plane.y / len, plane.z / len);
        const off = Math.abs(v.dot(p.point) + plane.w / len);
        const turn = 1 - v.dot(p.normal);
        maxClipOff = Math.max(maxClipOff, off);
        if (!p.oblique || off > 0.005 || turn > 1e-4)
          fail("portalClip", {
            oblique: p.oblique,
            off: r3(off),
            turn,
            s: r3(p.s),
            cs: p.vcam.coordinateSystem,
            row: [plane.x, plane.y, plane.z, plane.w].map(r3),
            point: p.point.toArray().map(r3),
            normal: p.normal.toArray().map(r3),
          });
      }
    }

    // Nothing drawn is a thread: no lines or points anywhere drawn, and the knife's marks few.
    maxMarks = Math.max(maxMarks, f.marks);
    if (f.marks >= MARKS_MAX) fail("thread", { marks: f.marks });
    for (const s of f.scenes)
      s.traverseVisible((o) => {
        const x = o as THREE.Object3D & { isLine?: boolean; isPoints?: boolean };
        if (x.isLine || x.isPoints) fail("thread", { object: o.name || o.type });
      });

    // Passing a rift's plane. Into the rift is front to back; on the frame the camera crosses,
    // last frame's points are mapped into the new world, where the rift behind faces the other
    // way, so there into it reads back to front.
    const swappedCamera = !!prev && f.swaps.camera !== prev.swaps.camera;
    const figIn = !!prev && f.swaps.figure !== prev.swaps.figure;
    const figBack = !!prev && f.swaps.back !== prev.swaps.back;
    if (prev && (prev.seed === f.seed || swappedCamera)) {
      let eye0 = prev.eye;
      let fig0 = prev.figure;
      let corners0 = prev.corners;
      let ok = true;
      const mapped = prev.seed !== f.seed;
      if (mapped) {
        ok = false;
        for (const r of f.rifts) {
          const m = f.fromThere(r.id);
          if (!m) continue;
          eye0 = v
            .set(...prev.eye)
            .applyMatrix4(m)
            .toArray() as Vec3;
          fig0 = v
            .set(...prev.figure)
            .applyMatrix4(m)
            .toArray() as Vec3;
          corners0 = prev.corners.map(
            (c) =>
              v
                .set(...c)
                .applyMatrix4(m)
                .toArray() as Vec3,
          );
          ok = true;
          break;
        }
      }
      let figPassed = false;
      let eyePassed = false;
      for (const r of ok ? f.rifts : []) {
        if (r.loopN < 3) continue;
        const fp = passes(r, fig0, f.figure, CHEST);
        if (fp) {
          figPassed = true;
          const into = fp.front !== mapped;
          const where = { rift: r.id, kind: r.kind, u: r3(fp.u), h: r3(fp.h), into, side: prev.side };
          if (r.kind === "window") fail("figureWindow", where);
          else if (!fp.inside) fail("figureEdge", where);
          // Into the rift swaps the figure's world; out of it swaps it back only if it was there
          // (from behind, a rift is its own world: nothing crosses).
          else if (into ? !figIn : figBack !== (prev.side === "there")) fail("figureNoSwap", { ...where, figIn, figBack });
          else if (into || figBack) seen.figure++;
        }
        const ep = passes(r, eye0, f.eye, 0);
        if (ep) {
          eyePassed = true;
          const into = ep.front !== mapped;
          const where = { rift: r.id, kind: r.kind, u: r3(ep.u), h: r3(ep.h), into, eye: f.eye.map(r3) };
          if (r.kind === "window") fail("cameraWindow", where);
          else if (!ep.inside) fail("cameraEdge", where);
          else if (into !== swappedCamera) fail("cameraNoSwap", { ...where, swapped: swappedCamera });
          else if (!into) continue;
          else if (prev.side !== "there") fail("cameraBeforeFigure", where);
          else seen.camera++;
        }
        // The near plane's corners pass the plane ahead of the eye: never through the lip.
        if (r.kind === "door")
          for (let i = 0; i < corners.length && i < corners0.length; i++) {
            const cp = passes(r, corners0[i], corners[i], 0, LIP_BAND);
            if (cp && !cp.inside) fail("cameraLip", { rift: r.id, corner: i, u: r3(cp.u), h: r3(cp.h), eye: f.eye.map(r3) });
          }
      }
      // A swap is a pass: the world changes only where the plane was crossed.
      if ((figIn || figBack) && !figPassed) fail("figureNoSwap", { swapNoPass: true, figure: f.figure.map(r3), mapped });
      if (swappedCamera && !eyePassed) fail("cameraNoSwap", { swapNoPass: true, eye: f.eye.map(r3), mapped });
    }
    prev = { seed: f.seed, eye: [...f.eye], figure: [...f.figure], corners: corners.map((c) => [...c] as Vec3), side: f.figureSide, swaps: { ...f.swaps } };
  };

  return {
    frame,
    /** The figure was put somewhere by the hook: no segment from where it was. */
    teleported() {
      prev = null;
    },
    reset() {
      prev = null;
      seen.figure = seen.camera = 0;
      maxWorlds = maxLoopEdge = maxClipOff = maxMarks = maxSelfCross = 0;
    },
    extremes: () => ({ crossingsSeen: { ...seen }, maxWorlds, maxLoopEdge: r3(maxLoopEdge), maxClipOff, maxMarks, maxSelfCross }),
  };
}
