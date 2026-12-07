import * as THREE from "three/webgpu";
import type { Vec3, World } from "../world/types";
import type { WorldView } from "../engine/worldview";
import type { Knife, RiftView } from "./knife";
import type { DoorShot, Rig } from "./rig";
import type { Player } from "./player";
import { portalBetween, type Portal } from "./portal";
import { addWalls, type Physics, type WallBox } from "./physics";

// Crossing a rift. A doorway's portal links the world it was cut in to the one it shows;
// the figure and the camera cross it one after the other, each on its own frame:
//
// - Everything but the walker lives in the camera's world ("cur"): the rig, the knife and
//   its marks, the figure's mesh. The walker lives in the figure's world, and once it has
//   crossed ahead of the camera it is shown mapped back (Minv), so the camera follows it
//   through the hole.
// - The figure crosses when its root passes the plane front to back inside the opening
//   (the walker carried to the other world's body). The camera, on the doorway shot (rig
//   door mode) close behind it on the doorway's axis, crosses when its eye passes the
//   plane inside the opening shrunk by the near plane's half-width and the lip: then the
//   rig and the knife are carried, the rift's frame mirrored (it is now behind, facing the
//   side the figure came out on), and the link turned around.
// - Until then the eye may not pass the plane inside the opening (the guard): the hole is
//   one-sided, so from behind it would vanish.
// - While the figure threads the doorway, the part of it beyond the plane is cut (character
//   clip) and drawn through the hole instead, in the other world (the portal pass).
// - The doorway's sides are posts the walker keeps off (physics POST), in both worlds,
//   so the capsule passes through the middle.

/** A world kept alive: the current one, the next (warming or ready) and the previous. */
export type Place = { seed: number; world: World; view: WorldView; physics: Physics; readyMs: number };

/** A rift's portal: the world it shows and the map there from the camera's world. */
export type Link = { rift: number; there: Place; portal: Portal };

/** Figure and camera, and which world each is in. */
export type CrossState = {
  figure: "here" | "there";
  phase: "none" | "in" | "out";
  door: number;
  threading: boolean;
  swaps: { figure: number; camera: number; back: number };
  last: { who: "figure" | "camera"; from: number; to: number; back: boolean; t: number } | null;
  /** Signed distance of the figure to the open rift's plane (front positive), metres. */
  s: number | null;
  /** Leaning in at a window, and how many times it has. */
  peeking: boolean;
  peeks: number;
  /** When the figure and the camera last crossed (ms since the epoch, as the events' t), or null. */
  at: { figure: number | null; camera: number | null };
  /** The open rift and where the figure (at its chest) and the eye are from it, in the camera's
   *  world: signed distance to its plane (front positive, metres), and whether they are in front
   *  of the opening (inside its outline seen straight on). For Phase 4's crossfade. */
  rift: {
    id: number;
    kind: "door" | "window";
    linked: boolean;
    figure: { s: number; inside: boolean };
    camera: { s: number; inside: boolean };
  } | null;
};

/** A frame at 60 Hz, for the planted faults. */
const FRAME_S = 1 / 60;
/** Chest height above the feet for the figure's crossing test. */
const CHEST = 0.9;
/** The near plane's half-width at the default field of view and the lip's width. */
const EYE_MARGIN = 0.26;
/** Planted (&cross=clip): how far inside the opening's edge the doorway shot's eye runs. */
const CLIP_PLANT_IN = 0.05;
/** Planted (&cross=slice): the figure's clip plane this far in front of the rift's. */
const SLICE_PLANT = 0.1;
/** How far in front of the plane the eye is held while it may not pass. */
const EYE_HOLD = 0.3;
/** The opening stops the follow's sweep this far in front of the plane, grown by PANE_GROW. */
const PANE = 0.3;
/** The doorway shot's eye is swept out from this far in front of the opening. */
const DOOR_FROM = 0.05;
const PANE_GROW = 1.0;
/** The doorway shot: distance behind the figure before and after it is through, metres. */
const SHOT_IN = 2.2;
const SHOT_THROUGH = 1.6;
/** It engages from this far in front (metres), all the way in by SHOT_FULL. */
const SHOT_FROM = 4.5;
const SHOT_FULL = 2.0;
const SHOT_PITCH = 0;
/** The exit assist walks the figure on to this far past the plane, for at most ASSIST_S. */
const ASSIST_PAST = 2.1;
const ASSIST_S = 3;
const ASSIST_MOVE = 0.55;
/** The doorway's posts: bands this tall from the ground up to POST_TOP, POST_W wide. */
const POST_BAND = 0.25;
const POST_TOP = 1.75;
const POST_W = 0.6;
const POST_T = 0.04;
/** The threading zone: this far either side of the plane. */
const ZONE = 0.7;
/** A window's pane: past the opening's sides by PANEL_PAD, from below the ground to
 *  PANEL_PAD above its top; only where the opening comes lower than PANEL_REACH above the
 *  ground (else the figure passes under it). */
const PANEL_PAD = 0.25;
const PANEL_REACH = 2.1;
/** Walking at a window slows from WIN_SLOW and stops at WIN_STOP in front of it (the
 *  leaning head and the hat's brim stay clear of the plane). */
const WIN_SLOW = 1.2;
const WIN_STOP = 0.55;
/** Lean in: within PEEK_FROM of a window, facing it within PEEK_FACE; it ends past
 *  PEEK_END, turned away past PEEK_AWAY, or PEEK_SIDE beyond its sides. */
const PEEK_FROM = 1.3;
const PEEK_END = 1.9;
const PEEK_FACE = 45 * (Math.PI / 180);
const PEEK_AWAY = 75 * (Math.PI / 180);
const PEEK_SIDE = 0.7;
/** The peek's eye: behind the feet, right of them, and above. */
const PEEK_BACK = 0.5;
const PEEK_RIGHT = 0.32;
const PEEK_EYE = 1.62;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Crossings of the closed loop (u v pairs) with the line v = y: the outermost two. */
export function spanAt(loop: Float32Array, n: number, y: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const vi = loop[i * 2 + 1];
    const vj = loop[j * 2 + 1];
    if (vi > y !== vj > y) {
      const x = loop[i * 2] + ((y - vi) / (vj - vi)) * (loop[j * 2] - loop[i * 2]);
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
  }
  return lo < hi ? [lo, hi] : null;
}

/** Crossings of the closed loop with the line u = x: the outermost two. */
export function vspanAt(loop: Float32Array, n: number, x: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ui = loop[i * 2];
    const uj = loop[j * 2];
    if (ui > x !== uj > x) {
      const y = loop[i * 2 + 1] + ((x - ui) / (uj - ui)) * (loop[j * 2 + 1] - loop[i * 2 + 1]);
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
  }
  return lo < hi ? [lo, hi] : null;
}

/** Inside the closed loop and at least `margin` from its edges (margin < 0: or within −margin of them). */
export function insideLoop(loop: Float32Array, n: number, x: number, y: number, margin = 0): boolean {
  let inside = false;
  let d2 = Infinity;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = loop[i * 2];
    const yi = loop[i * 2 + 1];
    const xj = loop[j * 2];
    const yj = loop[j * 2 + 1];
    if (yi > y !== yj > y && x < xi + ((y - yi) / (yj - yi)) * (xj - xi)) inside = !inside;
    if (margin !== 0) {
      const ex = xj - xi;
      const ey = yj - yi;
      const l2 = ex * ex + ey * ey;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - xi) * ex + (y - yi) * ey) / l2)) : 0;
      const dx = x - xi - t * ex;
      const dy = y - yi - t * ey;
      d2 = Math.min(d2, dx * dx + dy * dy);
    }
  }
  // A negative margin grows the loop instead.
  if (margin < 0) return inside || d2 <= margin * margin;
  return inside && (margin <= 0 || d2 >= margin * margin);
}

/** The loop's bounds on its plane. */
function bounds(loop: Float32Array, n: number) {
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (let i = 0; i < n; i++) {
    u0 = Math.min(u0, loop[i * 2]);
    u1 = Math.max(u1, loop[i * 2]);
    v0 = Math.min(v0, loop[i * 2 + 1]);
    v1 = Math.max(v1, loop[i * 2 + 1]);
  }
  return { u0, u1, v0, v1 };
}

/** A doorway's posts on its plane: for each band, a box beyond each side of the opening
 *  (or across it all where the opening doesn't reach). */
export function doorPosts(r: RiftView): WallBox[] {
  const f = r.frame;
  const out: WallBox[] = [];
  if (r.loopN < 3) return out;
  const b = bounds(r.loop, r.loopN);
  const half: [number, number, number] = [POST_W / 2, POST_BAND / 2, POST_T];
  const at = (u: number, v: number, hu = half[0]): WallBox => ({
    c: [f.o[0] + f.u[0] * u, f.o[1] + v, f.o[2] + f.u[1] * u],
    half: [hu, half[1], half[2]],
    u: [f.u[0], f.u[1]],
  });
  for (let v = POST_BAND / 2; v < POST_TOP; v += POST_BAND) {
    const sp = spanAt(r.loop, r.loopN, v);
    if (!sp) {
      const mid = (b.u0 + b.u1) / 2;
      out.push(at(mid, v, (b.u1 - b.u0) / 2 + POST_W));
      continue;
    }
    out.push(at(sp[0] - POST_W / 2, v), at(sp[1] + POST_W / 2, v));
  }
  return out;
}

export type CrossingDeps = {
  knife: Knife;
  rig: Rig;
  player: Player;
  camera: THREE.PerspectiveCamera;
  reduced: boolean;
  /** A planted fault (&cross=): `early`/`late` the figure's swap a frame off its crossing,
   *  `clip` the doorway shot's eye beside the opening's edge (through the torn paint),
   *  `slice` the figure's clip plane 10 cm off the rift's. */
  plant?: "early" | "late" | "clip" | "slice" | null;
  /** The camera's world. */
  cur: () => Place;
  /** The next world, once ready (null while it warms). */
  next: () => Place | null;
  /** The figure crossed into `to` (back: into the camera's world again); `rift` is the opening there (its centre, and the way out of it). */
  /** `map` carries a point from the figure's old world into its new one. */
  onFigure: (to: Place, from: Place, back: boolean, rift: { id: number; at: Vec3; out: [number, number] }, map: (p: Vec3) => Vec3) => void;
  /** The camera has crossed: make `to` the camera's world (the rig and the knife are carried already). */
  onCamera: (to: Place, from: Place) => void;
  /** The figure has leant in at a window showing `there` (at: the opening's middle). */
  onPeek?: (there: Place, at: Vec3, rift: number) => void;
};

export function createCrossing(d: CrossingDeps) {
  const { knife, rig, player, camera } = d;
  const links = new Map<number, Link>();
  /** The walls each rift has put in its two worlds. */
  const walls = new Map<number, (() => void)[]>();
  let figure: "here" | "there" = "here";
  /** The link the figure is through (while figure === "there"). */
  let figLink: Link | null = null;
  let phase: CrossState["phase"] = "none";
  let shot: DoorShot | null = null;
  let threading = false;
  /** Which side of the plane the figure was last outside the zone on (1 front, -1 behind). */
  let zoneSide = 1;
  let assistT = Infinity;
  let outW = 1;
  const swaps = { figure: 0, camera: 0, back: 0 };
  let last: CrossState["last"] = null;
  const at: CrossState["at"] = { figure: null, camera: null };
  /** Planted (&cross=late): the swap waiting a frame. */
  let late: { ol: { r: RiftView; link: Link }; fwd: boolean; left: number } | null = null;
  const epoch = () => performance.timeOrigin + performance.now();
  let sNow: number | null = null;
  let peeking = false;
  /** While leaning in: the way the figure keeps facing (into the window). */
  let faceHold: number | undefined;
  let peeks = 0;
  /** The open window's pane as put in (plane u either side), for the soft stop. */
  let panel: { id: number; u0: number; u1: number } | null = null;
  const prevEye = new THREE.Vector3().copy(camera.position);
  const tmp = new THREE.Vector3();

  const mapBy =
    (m: THREE.Matrix4) =>
    (p: Vec3): Vec3 => {
      tmp.set(p[0], p[1], p[2]).applyMatrix4(m);
      return [tmp.x, tmp.y, tmp.z];
    };
  /** The figure's root in the camera's world. */
  const toCam = (p: Vec3): Vec3 => (figure === "there" && figLink ? mapBy(figLink.portal.Minv)(p) : p);
  const figCam = () => toCam(player.shown.root);

  /** The rift the crossing is about: the open one, if it shows a world. */
  const openLink = (): { r: RiftView; link: Link } | null => {
    const r = knife.open;
    if (!r) return null;
    const link = links.get(r.id);
    return link ? { r, link } : null;
  };

  /** Plane coordinates of a point: along u, up from o, and out along n. */
  const plane = (r: RiftView, p: Vec3 | THREE.Vector3) => {
    const f = r.frame;
    const x = (Array.isArray(p) ? p[0] : (p as THREE.Vector3).x) - f.o[0];
    const y = (Array.isArray(p) ? p[1] : (p as THREE.Vector3).y) - f.o[1];
    const z = (Array.isArray(p) ? p[2] : (p as THREE.Vector3).z) - f.o[2];
    return { a: x * f.u[0] + z * f.u[1], v: y, s: x * f.n[0] + z * f.n[1] };
  };

  /** The doorway's axis (u at chest height) and the eye's height on it. */
  const axis = (r: RiftView) => {
    const sp = spanAt(r.loop, r.loopN, CHEST + 0.1) ?? [0, 0];
    const au = (sp[0] + sp[1]) / 2;
    const vs = vspanAt(r.loop, r.loopN, au) ?? [0, 1.8];
    const lo = vs[0] + 0.35;
    const hi = vs[1] - 0.35;
    const vEye = lo <= hi ? Math.max(lo, Math.min(hi, 1.0)) : (vs[0] + vs[1]) / 2;
    return { au, half: (sp[1] - sp[0]) / 2, vEye };
  };

  /** Makes and keeps the links: the open rift onto the next world once that is ready. */
  const keepLinks = () => {
    const r = knife.open;
    const next = d.next();
    if (r && !links.has(r.id) && next && !r.healing) {
      const f = r.frame;
      links.set(r.id, { rift: r.id, there: next, portal: portalBetween(f.o, f.n, next.world.exit) });
    }
    const keep = new Set<number>();
    if (knife.open) keep.add(knife.open.id);
    if (knife.closing) keep.add(knife.closing.id);
    for (const id of [...links.keys()]) if (!keep.has(id) && links.get(id) !== figLink) links.delete(id);
    // The posts: while a doorway with a link is open and not healing. A window's pane:
    // once it is open, until it has healed.
    const ol = openLink();
    const win = [knife.open, knife.closing].find((r) => r && r.kind === "window" && (r.open || r.healing) && r.loopN >= 3) ?? null;
    for (const [id, rm] of [...walls]) {
      if (ol && ol.r.id === id && !ol.r.healing) continue;
      if (win && win.id === id) continue;
      for (const f of rm) f();
      walls.delete(id);
      if (panel?.id === id) panel = null;
    }
    if (win && !walls.has(win.id)) {
      const box = windowPanel(win);
      walls.set(win.id, box ? [addWalls(d.cur().physics, [box.box], false)] : []);
      if (box) panel = { id: win.id, u0: box.u0, u1: box.u1 };
    }
    if (ol && ol.r.kind === "door" && ol.r.open && !ol.r.healing && !walls.has(ol.r.id)) {
      const boxes = doorPosts(ol.r);
      if (boxes.length) {
        const { M, yaw } = ol.link.portal;
        const c = Math.cos(yaw);
        const s = Math.sin(yaw);
        const there = boxes.map((b) => ({
          c: mapBy(M)(b.c),
          half: b.half,
          u: [b.u[0] * c - b.u[1] * s, b.u[0] * s + b.u[1] * c] as [number, number],
        }));
        walls.set(ol.r.id, [addWalls(d.cur().physics, boxes, true), addWalls(ol.link.there.physics, there, true)]);
      }
    }
  };

  /** A window's pane, or null where the opening is all above the figure. */
  const windowPanel = (r: RiftView) => {
    const f = r.frame;
    const b = bounds(r.loop, r.loopN);
    const ground = d.cur().view.ground;
    const u0 = b.u0 - PANEL_PAD;
    const u1 = b.u1 + PANEL_PAD;
    let lo = Infinity;
    let hi = -Infinity;
    for (const u of [u0, (u0 + u1) / 2, u1]) {
      const g = ground.height(f.o[0] + f.u[0] * u, f.o[2] + f.u[1] * u) - f.o[1];
      lo = Math.min(lo, g);
      hi = Math.max(hi, g);
    }
    if (b.v0 > hi + PANEL_REACH) return null;
    const bottom = lo - 0.3;
    const top = b.v1 + PANEL_PAD;
    const mid = (u0 + u1) / 2;
    const box: WallBox = {
      c: [f.o[0] + f.u[0] * mid, f.o[1] + (bottom + top) / 2, f.o[2] + f.u[1] * mid],
      half: [(u1 - u0) / 2, (top - bottom) / 2, POST_T],
      u: [f.u[0], f.u[1]],
    };
    return { box, u0, u1 };
  };

  /** What shows through: the open rift's link, or the healing one's while its hole shows. */
  const through = () => {
    for (const r of [knife.open, knife.closing]) {
      if (!r) continue;
      const link = links.get(r.id);
      if (link) return { r, link };
    }
    return null;
  };

  /** The walker's move (world, figure's world): drawn toward the doorway's axis on the way
   *  in, and on past the plane once through while the camera follows. */
  const steer = (m: [number, number]): [number, number] => {
    const win = knife.open;
    faceHold = undefined;
    if (figure === "here" && win && win.kind === "window" && panel?.id === win.id) {
      // Walking at a window slows and stops just short of it.
      const f = win.frame;
      const p = plane(win, figCam());
      const inward = -(m[0] * f.n[0] + m[1] * f.n[1]);
      // Leaning in, the figure keeps looking through until the stick pulls back from it.
      if (peeking && inward > -0.3 * Math.hypot(m[0], m[1])) faceHold = Math.atan2(-f.n[1], -f.n[0]);
      if (inward > 0 && p.s > 0 && p.s < WIN_SLOW && p.a > panel.u0 - 0.3 && p.a < panel.u1 + 0.3) {
        const cut = inward * (1 - smooth(WIN_STOP, WIN_SLOW, p.s));
        return [m[0] + f.n[0] * cut, m[1] + f.n[1] * cut];
      }
      return m;
    }
    const ol = openLink();
    if (!ol || ol.r.kind !== "door" || phase !== "in") return m;
    const yaw = figure === "there" && figLink ? figLink.portal.yaw : 0;
    const c = Math.cos(-yaw);
    const sn = Math.sin(-yaw);
    // Into the camera's world.
    let mx = m[0] * c - m[1] * sn;
    let mz = m[0] * sn + m[1] * c;
    const f = ol.r.frame;
    const len = Math.hypot(mx, mz);
    const p = plane(ol.r, figCam());
    const ax = axis(ol.r);
    let inward = -(mx * f.n[0] + mz * f.n[1]);
    const side = mx * f.u[0] + mz * f.u[1];
    if (figure === "there") {
      if (assistT < ASSIST_S && p.s > -ASSIST_PAST && inward >= -0.2 * Math.max(len, 0.01)) {
        inward = Math.max(inward, ASSIST_MOVE);
        const lat = Math.max(-0.5, Math.min(0.5, -(p.a - ax.au) * 1.5)) * inward;
        mx = -f.n[0] * inward + f.u[0] * lat;
        mz = -f.n[1] * inward + f.u[1] * lat;
      }
    } else if (len > 0.05 && p.s > 0 && p.s < 3 && inward > 0.5 * len && Math.abs(side) < 0.6 * len) {
      const lat = Math.max(-0.7, Math.min(0.7, -(p.a - ax.au) / Math.max(p.s, 0.4))) * inward;
      const nx = -f.n[0] * inward + f.u[0] * (side + lat);
      const nz = -f.n[1] * inward + f.u[1] * (side + lat);
      const k = len / Math.max(1e-6, Math.hypot(nx, nz));
      mx = nx * k;
      mz = nz * k;
    } else return m;
    const c2 = Math.cos(yaw);
    const s2 = Math.sin(yaw);
    return [mx * c2 - mz * s2, mx * s2 + mz * c2];
  };

  /** Before the walker steps: where its root was, in the camera's world. */
  let before: Vec3 = figCam();
  const beforePlayer = () => {
    before = figCam();
  };

  /** After the walker steps: has the figure crossed? */
  const afterPlayer = (dt: number) => {
    keepLinks();
    if (assistT < ASSIST_S) assistT += dt;
    const ol = openLink();
    const now = figCam();
    if (!ol || ol.r.kind !== "door" || !ol.r.open || ol.r.healing) return;
    // Planted: a frame late, the swap the last crossing should have made.
    if (late && (late.left -= dt) <= 0) {
      const l = late;
      late = null;
      if (links.get(l.ol.link.rift) === l.ol.link) swapFigure(l.ol, l.fwd);
      return;
    }
    // Planted: a frame early, the plane a frame's walk nearer.
    const off = d.plant === "early" ? Math.hypot(player.walker.state.vel[0], player.walker.state.vel[1]) * FRAME_S : 0;
    const p0 = plane(ol.r, before);
    const p1 = plane(ol.r, now);
    const fwd = figure === "here" && p0.s >= off && p1.s < off;
    const back = figure === "there" && p0.s < -off && p1.s >= -off;
    if (!fwd && !back) return;
    const t = (p0.s - (fwd ? off : -off)) / (p0.s - p1.s);
    const a = p0.a + (p1.a - p0.a) * t;
    const v = p0.v + (p1.v - p0.v) * t + CHEST;
    if (!insideLoop(ol.r.loop, ol.r.loopN, a, v)) return;
    if (d.plant === "late") {
      late = { ol, fwd, left: FRAME_S };
      return;
    }
    swapFigure(ol, fwd);
  };

  /** The figure's world changes: into the link's (fwd) or back into the camera's. */
  const swapFigure = (ol: { r: RiftView; link: Link }, fwd: boolean) => {
    const cur = d.cur();
    const { link } = ol;
    // The opening's centre, and a point a metre out of it on the side the figure comes out.
    const f = ol.r.frame;
    const b = bounds(ol.r.loop, ol.r.loopN);
    const cu = (b.u0 + b.u1) / 2;
    const c: Vec3 = [f.o[0] + f.u[0] * cu, f.o[1] + (b.v0 + b.v1) / 2, f.o[2] + f.u[1] * cu];
    const k = fwd ? -1 : 1;
    const ahead: Vec3 = [c[0] + k * f.n[0], c[1], c[2] + k * f.n[1]];
    const opening = (m: ((p: Vec3) => Vec3) | null) => {
      const at = m ? m(c) : c;
      const o = m ? m(ahead) : ahead;
      return { id: ol.r.id, at, out: [o[0] - at[0], o[2] - at[2]] as [number, number] };
    };
    if (fwd) {
      player.carry({ physics: link.there.physics, ground: link.there.view.ground, world: link.there.world }, mapBy(link.portal.M), link.portal.yaw);
      figure = "there";
      figLink = link;
      assistT = 0;
      swaps.figure++;
      at.figure = epoch();
      last = { who: "figure", from: cur.seed, to: link.there.seed, back: false, t: performance.now() };
      d.onFigure(link.there, cur, false, opening(mapBy(link.portal.M)), mapBy(link.portal.M));
    } else {
      player.carry({ physics: cur.physics, ground: cur.view.ground, world: cur.world }, mapBy(link.portal.Minv), -link.portal.yaw);
      figure = "here";
      figLink = null;
      assistT = Infinity;
      swaps.back++;
      at.figure = epoch();
      last = { who: "figure", from: link.there.seed, to: cur.seed, back: true, t: performance.now() };
      d.onFigure(cur, link.there, true, opening(null), mapBy(link.portal.Minv));
    }
  };

  /** The doorway shot for this frame (rig.setDoor), before the rig moves. */
  const door = (dt: number) => {
    const ol = openLink();
    const root = figCam();
    sNow = ol ? plane(ol.r, root).s : null;
    if (!ol || ol.r.kind !== "door") phase = "none";
    const vel = player.walker.state.vel;
    let w = 0;
    if (ol && ol.r.kind === "door") {
      const f = ol.r.frame;
      const p = plane(ol.r, root);
      const ax = axis(ol.r);
      const yaw = figure === "there" && figLink ? figLink.portal.yaw : 0;
      // The figure's velocity in the camera's world, along −n.
      const vx = vel[0] * Math.cos(-yaw) - vel[1] * Math.sin(-yaw);
      const vz = vel[0] * Math.sin(-yaw) + vel[1] * Math.cos(-yaw);
      const inward = -(vx * f.n[0] + vz * f.n[1]);
      const near = Math.abs(p.a - ax.au) < ax.half + 1.2;
      if (phase === "none" && figure === "here" && ol.r.open && !ol.r.healing && p.s > 0 && p.s < SHOT_FROM && near && inward > 0.4) phase = "in";
      if (phase === "in" && figure === "here" && (p.s > SHOT_FROM + 0.5 || Math.abs(p.a - ax.au) > ax.half + 1.8 || !ol.r.open || ol.r.healing)) phase = "none";
      if (phase === "out" && (p.s > 4 || (inward > 0.5 && p.s < 2.5) || (!d.reduced && ol.r.healing))) phase = "none";
      let s = 0;
      let az = 0;
      if (phase === "in") {
        const D = SHOT_THROUGH + (SHOT_IN - SHOT_THROUGH) * smooth(-0.5, 0.5, p.s);
        s = p.s + D;
        az = Math.atan2(-f.n[1], -f.n[0]);
        w = figure === "there" ? 1 : smooth(SHOT_FROM, SHOT_FULL, p.s);
      } else if (phase === "out") {
        s = p.s - SHOT_THROUGH;
        az = Math.atan2(f.n[1], f.n[0]);
        if (!d.reduced && ol.r.behind <= 0.8) outW = Math.max(0, outW - dt / 0.8);
        w = Math.min(outW, 1 - smooth(2.5, 4, p.s));
      }
      if (phase !== "none") {
        const au = ax.au + (d.plant === "clip" ? ax.half - CLIP_PLANT_IN : 0);
        const eye: Vec3 = [f.o[0] + f.u[0] * au + f.n[0] * s, f.o[1] + ax.vEye, f.o[2] + f.u[1] * au + f.n[1] * s];
        // Out from the opening (on the eye's side) to the eye: what's solid on the way brings it in.
        const from: Vec3 | undefined =
          s > DOOR_FROM ? [f.o[0] + f.u[0] * au + f.n[0] * DOOR_FROM, eye[1], f.o[2] + f.u[1] * au + f.n[1] * DOOR_FROM] : undefined;
        shot = { eye, az, pitch: SHOT_PITCH, weight: w, through: figure === "there" || phase === "out", from };
      }
    }
    // A window: lean in to look through it.
    const wasPeeking = peeking;
    if (ol && ol.r.kind === "window" && figure === "here" && phase === "none") {
      const f = ol.r.frame;
      const p = plane(ol.r, root);
      const b = bounds(ol.r.loop, ol.r.loopN);
      const toward = Math.atan2(-f.n[1], -f.n[0]);
      const face = player.shown.facing;
      const off = Math.abs(Math.atan2(Math.sin(face - toward), Math.cos(face - toward)));
      const can = ol.r.open && !ol.r.healing && b.v0 < p.v + PANEL_REACH && b.v1 > p.v + 0.6;
      if (!peeking && can && p.s > 0 && p.s < PEEK_FROM && p.a > b.u0 - 0.3 && p.a < b.u1 + 0.3 && off < PEEK_FACE) peeking = true;
      else if (peeking && (!can || p.s < 0 || p.s > PEEK_END || p.a < b.u0 - PEEK_SIDE || p.a > b.u1 + PEEK_SIDE || off > PEEK_AWAY)) peeking = false;
      if (peeking) {
        const right: [number, number] = [f.n[1], -f.n[0]];
        const back = Math.max(PEEK_BACK, EYE_HOLD + 0.2 - p.s);
        const eye: Vec3 = [root[0] + f.n[0] * back + right[0] * PEEK_RIGHT, root[1] + PEEK_EYE, root[2] + f.n[1] * back + right[1] * PEEK_RIGHT];
        // At the opening, level with the eye where it can be, straight ahead of the eye (over
        // the shoulder, so the figure sits to one side of the view).
        const ta = Math.max(b.u0 + 0.15, Math.min(b.u1 - 0.15, p.a + PEEK_RIGHT * (right[0] * f.u[0] + right[1] * f.u[1])));
        const tv = Math.max(b.v0 + 0.15, Math.min(b.v1 - 0.15, eye[1] - f.o[1]));
        const tx = f.o[0] + f.u[0] * ta;
        const tz = f.o[2] + f.u[1] * ta;
        const hx = tx - eye[0];
        const hz = tz - eye[2];
        const az = Math.atan2(hz, hx);
        const pitch = Math.atan2(f.o[1] + tv - eye[1], Math.max(0.3, Math.hypot(hx, hz)));
        shot = { eye, az, pitch, weight: 1, through: false, hold: true };
        if (!wasPeeking) {
          peeks++;
          const cu = (b.u0 + b.u1) / 2;
          d.onPeek?.(ol.link.there, [f.o[0] + f.u[0] * cu, f.o[1] + (b.v0 + b.v1) / 2, f.o[2] + f.u[1] * cu], ol.r.id);
        }
      }
    } else peeking = false;
    if (phase === "none" && !peeking && shot) shot = { ...shot, weight: 0 };
    if (shot && shot.weight === 0 && rig.door === 0) shot = null;
    rig.setDoor(shot);

    // Threading: in the zone, and either through or come in from the front.
    threading = false;
    if (ol && ol.r.kind === "door") {
      const p = plane(ol.r, root);
      const b = bounds(ol.r.loop, ol.r.loopN);
      const inZone = Math.abs(p.s) < ZONE && p.a > b.u0 - 0.5 && p.a < b.u1 + 0.5;
      if (!inZone && figure === "here") zoneSide = p.s >= 0 ? 1 : -1;
      threading = figure === "there" || (inZone && zoneSide > 0);
    } else if (figure === "there") threading = true;
  };

  /** How far the eye's ball gets from a toward b before the opening stops it, or null: while
   *  the figure is on the camera's side, a rift showing a world is a wall to the follow (from
   *  the front), so it closes in, rises or swings as at any wall, and eases out once clear. */
  const pane = (a: THREE.Vector3, b: THREE.Vector3): number | null => {
    if (figure === "there") return null;
    const t = through();
    if (!t || t.r.loopN < 3) return null;
    const p0 = plane(t.r, a);
    const p1 = plane(t.r, b);
    if (p0.s < PANE || p1.s >= PANE) return null;
    const k = (p0.s - PANE) / (p0.s - p1.s);
    if (!insideLoop(t.r.loop, t.r.loopN, p0.a + (p1.a - p0.a) * k, p0.v + (p1.v - p0.v) * k, -PANE_GROW)) return null;
    return k * a.distanceTo(b);
  };

  /** The rig's last word on the eye: it may not pass the open rift's plane inside the
   *  opening until the figure is through, and then only well inside it. */
  const guard = (eye: THREE.Vector3) => {
    const t = through();
    if (!t) return;
    const p0 = plane(t.r, prevEye);
    const p1 = plane(t.r, eye);
    if (p0.s < 0 || p1.s >= EYE_HOLD) return;
    const b = bounds(t.r.loop, t.r.loopN);
    const k = p1.s < p0.s ? p0.s / Math.max(1e-6, p0.s - p1.s) : 1;
    const a = p0.a + (p1.a - p0.a) * Math.min(1, k);
    const v = p0.v + (p1.v - p0.v) * Math.min(1, k);
    if (a < b.u0 - 0.4 || a > b.u1 + 0.4 || v < b.v0 - 0.4 || v > b.v1 + 0.4) return;
    if (figure === "there" && t.r.id === knife.open?.id && insideLoop(t.r.loop, t.r.loopN, a, v, d.plant === "clip" ? 0 : EYE_MARGIN)) return;
    const hold = Math.min(p0.s, EYE_HOLD);
    if (p1.s >= hold) return;
    const f = t.r.frame;
    eye.x += f.n[0] * (hold - p1.s);
    eye.z += f.n[1] * (hold - p1.s);
  };

  /** After the rig: has the camera crossed? */
  const afterRig = () => {
    const ol = openLink();
    const e = camera.position;
    if (ol && figure === "there" && figLink === ol.link) {
      const p0 = plane(ol.r, prevEye);
      const p1 = plane(ol.r, e);
      if (p0.s >= 0 && p1.s < 0) {
        const t = p0.s / (p0.s - p1.s);
        const a = p0.a + (p1.a - p0.a) * t;
        const v = p0.v + (p1.v - p0.v) * t;
        if (insideLoop(ol.r.loop, ol.r.loopN, a, v, d.plant === "clip" ? 0 : EYE_MARGIN * 0.5)) crossCamera(ol.link);
      }
    } else if (figure === "there" && figLink && !links.has(figLink.rift)) {
      // Its rift is gone (healed by the test hook): the camera can only follow.
      crossCamera(figLink);
    }
    prevEye.copy(camera.position);
  };

  const crossCamera = (link: Link) => {
    const from = d.cur();
    const { M, Minv, yaw } = link.portal;
    rig.carry(M, yaw);
    knife.carry(link.rift, mapBy(M), yaw);
    if (shot) {
      const e = mapBy(M)(shot.eye);
      shot = { ...shot, eye: e, az: shot.az + yaw };
    }
    const back: Link = { rift: link.rift, there: from, portal: { M: Minv, Minv: M, yaw: -yaw } };
    links.set(link.rift, back);
    // The walls stay as they are: the same boxes in the same two worlds.
    figure = "here";
    figLink = null;
    assistT = Infinity;
    phase = links.has(link.rift) && knife.open?.id === link.rift ? "out" : "none";
    outW = 1;
    zoneSide = 1;
    swaps.camera++;
    at.camera = epoch();
    last = { who: "camera", from: from.seed, to: link.there.seed, back: false, t: performance.now() };
    d.onCamera(link.there, from);
    prevEye.copy(camera.position);
  };

  /** The figure's clip plane in the camera's world (keep the front) while it threads. */
  const clip = (out: THREE.Vector4) => {
    const t = through();
    if (!threading || !t) return out.set(0, 0, 0, 1);
    const f = t.r.frame;
    const off = d.plant === "slice" ? SLICE_PLANT : 0;
    return out.set(f.n[0], 0, f.n[1], -(f.n[0] * f.o[0] + f.n[1] * f.o[2]) - off);
  };

  return {
    through,
    steer,
    beforePlayer,
    afterPlayer,
    door,
    guard,
    pane,
    afterRig,
    clip,
    toCam,
    /** The turn from the camera's world to the figure's (headingAdd). */
    get yaw() {
      return figure === "there" && figLink ? figLink.portal.yaw : 0;
    },
    get figure() {
      return figure;
    },
    /** The world the figure is in. */
    figPlace(): Place {
      return figure === "there" && figLink ? figLink.there : d.cur();
    },
    get threading() {
      return threading;
    },
    /** The facing the walker should hold, if any. */
    face: () => faceHold,
    get peeking() {
      return peeking;
    },
    /** Keeps the links and the posts current (once a frame, before the portal draws). */
    keep: keepLinks,
    /** Mid-crossing: no cut (it would seal the rift being crossed). */
    get busy() {
      return figure === "there" || threading;
    },
    /** On the doorway shot or mid-crossing: no sitting down, no idle shot. */
    get engaged() {
      return figure === "there" || threading || phase !== "none" || peeking;
    },
    /** The next world is ready to show through a new rift. */
    get ready() {
      return !!d.next();
    },
    canStitch() {
      return figure === "here" && !threading;
    },
    /** A rift's link, if it has one: the world it shows and the map there. */
    link: (rift: number): Link | null => links.get(rift) ?? null,
    /** The worlds the links keep alive. */
    linked(): Place[] {
      return [...links.values()].map((l) => l.there);
    },
    state(): CrossState {
      const r = knife.open;
      const from = (p: Vec3 | THREE.Vector3, up: number) => {
        const q = plane(r!, p);
        return { s: q.s, inside: insideLoop(r!.loop, r!.loopN, q.a, q.v + up) };
      };
      const rift = r ? { id: r.id, kind: r.kind, linked: links.has(r.id), figure: from(figCam(), CHEST), camera: from(camera.position, 0) } : null;
      return { figure, phase, door: rig.door, threading, swaps: { ...swaps }, last, s: sNow, peeking, peeks, at: { ...at }, rift };
    },
  };
}

export type Crossing = ReturnType<typeof createCrossing>;
