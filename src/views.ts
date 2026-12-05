import type { Layout } from "./engine/layout";

// The composed camera poses. View 0 is the arrival view (PRD rule 6): foreground grass
// framing, the tree as a clear midground subject, a far horizon. The gate captures views
// 0 to 3 with ?capture=1&view=N.

export type View = {
  name: string;
  /** Camera x, z and eye height above the ground. */
  eye: [number, number, number];
  /** Look target x, z and height above the ground there. */
  look: [number, number, number];
  /** Vertical field of view in degrees, for a landscape frame. */
  fov: number;
  /**
   * Where to look in a tall frame. The view eases from `look` to this as the frame's
   * aspect falls from 1 to 0.5, so a phone held upright still holds the subject.
   */
  portraitLook?: [number, number, number];
};

/** The narrowest horizontal field of view a frame keeps, in degrees. */
const MIN_HFOV = 28;
/** How far a tall frame may widen its vertical field of view to keep MIN_HFOV. */
const MAX_VFOV = 60;
const DEG = Math.PI / 180;

/** 0 for a frame at least as wide as it is tall, easing to 1 at half as wide. */
export function portraitness(aspect: number): number {
  const t = Math.max(0, Math.min(1, (1 - aspect) / 0.5));
  return t * t * (3 - 2 * t);
}

/**
 * The vertical field of view for a frame of this aspect. Landscape frames get the
 * composed value untouched; a tall frame widens just enough to keep MIN_HFOV across,
 * up to MAX_VFOV, instead of narrowing to a slot (19 degrees across on a 390x844 phone).
 */
export function fitFov(fov: number, aspect: number): number {
  const keep = (2 * Math.atan(Math.tan((MIN_HFOV / 2) * DEG) / aspect)) / DEG;
  return Math.max(fov, Math.min(keep, MAX_VFOV));
}

export const VIEWS: View[] = [
  // Arrival: from up the meadow, the tree on the left third with its canopy filling the
  // top-left, the figure right of it looking out over the valley, far hills under cumulus.
  // Upright, the view turns about 3.5 degrees toward the tree, so the trunk and the figure sit
  // either side of centre (about 21% and 79% across at 390x844).
  { name: "arrival", eye: [-30, -20, 1.7], look: [5.1, 15.6, 6], fov: 40, portraitLook: [7.2, 13.4, 6] },
  // From the shade side, against the light: the tree right of centre, the boulder at its
  // foot, and a diagonal of sunlit meadow across the foreground.
  { name: "shade", eye: [19, -22, 2.4], look: [-2, 2, 7.5], fov: 46 },
  // Down among the flowers, looking up the slope at the tree.
  { name: "flowers", eye: [-6, -30, 1.2], look: [0, 0, 9], fov: 42 },
  // From down the meadow, low in a drift of flowers: the flowers frame the foreground,
  // the whole tree stands on its rise against the cumulus, and the valley runs out behind.
  { name: "rise", eye: [-50, -62, 1.4], look: [6, 8, 7], fov: 36 },
];

/** The composed pose of a view for a frame of this aspect (landscape by default). */
export function viewPose(layout: Layout, index: number, aspect = 16 / 9) {
  const v = VIEWS[Math.max(0, Math.min(VIEWS.length - 1, index))];
  const [ex, ez, eh] = v.eye;
  const t = v.portraitLook ? portraitness(aspect) : 0;
  const [lx, lz, lh] = v.look.map((a, i) => a + ((v.portraitLook?.[i] ?? a) - a) * t);
  return {
    view: v,
    fov: fitFov(v.fov, aspect),
    position: [ex, layout.height(ex, ez) + eh, ez] as [number, number, number],
    target: [lx, layout.height(lx, lz) + lh, lz] as [number, number, number],
  };
}
