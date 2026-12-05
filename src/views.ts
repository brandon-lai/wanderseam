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
  { name: "arrival", eye: [-2, -62, 1.75], look: [9, 0, 7.5], fov: 40 },
  { name: "shade", eye: [-9.5, 6.5, 1.6], look: [-60, -48, 5], fov: 46 },
  { name: "flowers", eye: [24, -30, 0.55], look: [0, 0, 9], fov: 42 },
  { name: "hillside", eye: [-120, -150, 9], look: [8, 10, 6], fov: 36 },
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
