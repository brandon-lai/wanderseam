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
  fov: number;
};

export const VIEWS: View[] = [
  // Arrival: from up the meadow, the tree on the left third with its canopy filling the
  // top-left, the figure right of it looking out over the valley, far hills under cumulus.
  { name: "arrival", eye: [-30, -20, 1.7], look: [5.1, 15.6, 6], fov: 40 },
  // From the shade side, against the light: the tree right of centre, the boulder at its
  // foot, and a diagonal of sunlit meadow across the foreground.
  { name: "shade", eye: [19, -22, 2.4], look: [-2, 2, 7.5], fov: 46 },
  // Down among the flowers, looking up the slope at the tree.
  { name: "flowers", eye: [-6, -30, 1.2], look: [0, 0, 9], fov: 42 },
  // From down the meadow, low in a drift of flowers: the flowers frame the foreground,
  // the whole tree stands on its rise against the cumulus, and the valley runs out behind.
  { name: "rise", eye: [-50, -62, 1.4], look: [6, 8, 7], fov: 36 },
];

export function viewPose(layout: Layout, index: number) {
  const v = VIEWS[Math.max(0, Math.min(VIEWS.length - 1, index))];
  const [ex, ez, eh] = v.eye;
  const [lx, lz, lh] = v.look;
  return {
    view: v,
    position: [ex, layout.height(ex, ez) + eh, ez] as [number, number, number],
    target: [lx, layout.height(lx, lz) + lh, lz] as [number, number, number],
  };
}
