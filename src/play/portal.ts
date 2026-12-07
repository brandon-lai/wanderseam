import * as THREE from "three/webgpu";
import type { Arrival, Vec3 } from "../world/types";

// The rift's portal: the rigid map from the world a doorway is cut in to the next world,
// and the virtual camera that draws the next world through it.
//
// A doorway stands on a frame: o on the ground under the plane's centre, u along the plane,
// n out of it toward the side it was cut from (knife.ts). Walking through it is walking
// along −n. The map takes o to the next world's exit anchor (generate.ts, pickExit) and −n
// to the anchor's facing, and turns about the vertical only: the doorway's base lands on the
// anchor's ground, so the figure steps out level, facing the composed view. A window maps
// the same way (its frame is the doorway's); it shows where a doorway cut there would lead.

export type Portal = {
  /** From the near world to the far one, and back. */
  M: THREE.Matrix4;
  Minv: THREE.Matrix4;
  /** The turn about the vertical, radians (azimuths add it). */
  yaw: number;
};

export function portalBetween(o: Vec3, n: [number, number], anchor: Pick<Arrival, "figure" | "facing">): Portal {
  // Through the doorway is −n; that goes to the anchor's facing.
  const yaw = Math.atan2(Math.sin(anchor.facing - Math.atan2(-n[1], -n[0])), Math.cos(anchor.facing - Math.atan2(-n[1], -n[0])));
  // three's rotation about y turns an azimuth atan2(z, x) by −angle.
  const R = new THREE.Matrix4().makeRotationY(-yaw);
  const M = new THREE.Matrix4()
    .makeTranslation(anchor.figure[0], anchor.figure[1], anchor.figure[2])
    .multiply(R)
    .multiply(new THREE.Matrix4().makeTranslation(-o[0], -o[1], -o[2]));
  return { M, Minv: M.clone().invert(), yaw };
}

const v4 = new THREE.Vector4();
const q4 = new THREE.Vector4();
const plane = new THREE.Plane();
const pinv = new THREE.Matrix4();

/**
 * Bends a camera's near plane onto a world plane (Lengyel's oblique near plane), so that
 * nothing between the camera and the plane draws: the virtual camera stands behind the exit
 * anchor, often inside a hill or the tree. `normal` and `point` give the plane, its normal
 * pointing away from the camera into what should draw. The camera's projection and world
 * matrices must be current; its projection matrix is overwritten (and its inverse).
 * Returns false, leaving the projection alone, when the plane faces the wrong way or the
 * camera stands on it.
 */
export function obliqueNear(camera: THREE.PerspectiveCamera, normal: THREE.Vector3, point: THREE.Vector3): boolean {
  plane.setFromNormalAndCoplanarPoint(normal, point).applyMatrix4(camera.matrixWorldInverse);
  // In camera space the camera is at the origin; it must stand behind the plane.
  if (plane.constant >= -1e-4) return false;
  const P = camera.projectionMatrix;
  const e = P.elements;
  v4.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  // The far corner of the frustum on the plane's side, in camera space.
  pinv.copy(P).invert();
  q4.set(Math.sign(v4.x), Math.sign(v4.y), 1, 1).applyMatrix4(pinv);
  // Row 4 of a perspective projection is (0, 0, −1, 0).
  const a = -q4.z;
  const cq = v4.dot(q4);
  // Nothing in view is beyond the plane (the camera faces away from it).
  if (cq < 1e-9) return false;
  if (camera.coordinateSystem === THREE.WebGPUCoordinateSystem) {
    // Depth 0..1: row 3 = C · (M4·Q)/(C·Q).
    const k = a / cq;
    e[2] = v4.x * k;
    e[6] = v4.y * k;
    e[10] = v4.z * k;
    e[14] = v4.w * k;
  } else {
    // Depth −1..1: row 3 = C · 2(M4·Q)/(C·Q) − M4.
    const k = (2 * a) / cq;
    e[2] = v4.x * k;
    e[6] = v4.y * k;
    e[10] = v4.z * k + 1;
    e[14] = v4.w * k;
  }
  camera.projectionMatrixInverse.copy(P).invert();
  return true;
}

/** The point and direction through a portal (point by M, direction by its turn). */
export function throughPoint(p: Portal, x: number, y: number, z: number, out: THREE.Vector3) {
  return out.set(x, y, z).applyMatrix4(p.M);
}
