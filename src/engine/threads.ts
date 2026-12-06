// The knife's drawing: thread lattices as instanced thin lines, and each rift's hole as a
// flat colour. src/play/knife.ts fills both every frame from the fabric (src/play/cloth.ts).
//
// A thread is one quad between two world points, as wide as a few screen pixels at any
// distance, faded across its width so it stays smooth when it's thinner than a pixel's
// worth of coverage. All threads of all patches share one draw.

import * as THREE from "three/webgpu";
import { T, type Shared } from "./paint";

/** Cream 50, linear. The night's pale gold comes with the night (later). */
const CREAM: [number, number, number] = [0.954, 0.918, 0.823];
/** The rift's flat colour for now: ultramarine 900, #192b81, the page's own colour behind
 *  the painting (linear sRGB). */
export const RIFT: [number, number, number] = [0.0097, 0.0242, 0.2195];

/** Marks the first count values of attr for upload, through one range object kept for it
 *  (the knife writes these every frame without allocating; the renderer empties the list
 *  after each upload). */
const uploadFirst = (attr: THREE.BufferAttribute, range: { start: number; count: number }, count: number) => {
  range.count = count;
  const u = attr.updateRanges;
  if (u.length !== 1 || u[0] !== range) {
    u.length = 0;
    u.push(range);
  }
  attr.needsUpdate = true;
};

export type Threads = ReturnType<typeof createThreads>;

export function createThreads(s: Shared, capacity: number) {
  const A = new Float32Array(capacity * 4);
  const B = new Float32Array(capacity * 4);
  const attrA = new THREE.InstancedBufferAttribute(A, 4).setUsage(THREE.DynamicDrawUsage);
  const attrB = new THREE.InstancedBufferAttribute(B, 4).setUsage(THREE.DynamicDrawUsage);
  const rangeA = { start: 0, count: 0 };
  const rangeB = { start: 0, count: 0 };
  const iA = T.instancedDynamicBufferAttribute(attrA);
  const iB = T.instancedDynamicBufferAttribute(attrB);
  const a = iA.xyz;
  const b = iB.xyz;
  const alpha = iA.w;
  const px = iB.w;
  const corner = T.attribute("position", "vec3").xy; // ±0.5
  const along = corner.x.add(0.5);
  const p = T.mix(a, b, along);
  const toCam = T.cameraPosition.sub(p);
  const dist = T.length(toCam);
  const dir = b.sub(a);
  const across = T.normalize(T.cross(dir, toCam).add(T.vec3(0, 1e-6, 0)));
  // At least 2 px of quad, so a thin thread is covered by a soft profile rather than lost
  // between pixels; the profile keeps its total weight at the asked width.
  const quadPx = T.max(px, 2.0).add(1.0);
  const halfW = quadPx.mul(0.5).mul(dist).div(s.u.pixelScale);
  const world = p.add(across.mul(corner.y.mul(2).mul(halfW)));
  const cy = T.abs(T.varying(corner.y)).mul(2); // 0 centre to 1 edge
  const weight = T.varying(px.div(quadPx));
  const profile = T.float(1).sub(T.smoothstep(0.35, 1.0, cy));

  const m = new THREE.MeshBasicNodeMaterial();
  m.positionNode = world;
  m.colorNode = T.vec3(...CREAM);
  m.opacityNode = T.varying(alpha).mul(profile).mul(T.min(weight.mul(1.6), 1));
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.fog = false;
  // Kept clear of the brush: the threads are drawn, not painted.
  if (s.painterly) m.mrtNode = T.mrt({ detail: T.varying(alpha).mul(profile) });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
  const inst = mesh as unknown as { count: number };
  inst.count = 0;
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  mesh.name = "threads";

  let n = 0;
  return {
    mesh,
    capacity,
    get count() {
      return n;
    },
    begin() {
      n = 0;
    },
    /** One thread: p holds a (world xyz), b (world xyz), its opacity and its width in
     *  pixels. One typed array rather than eight numbers, so a call that isn't inlined
     *  doesn't box them (an allocation a garbage collection can land in). */
    add(p: Float32Array) {
      if (n >= capacity || p[6] < 0.004) return;
      const o = n * 4;
      A[o] = p[0];
      A[o + 1] = p[1];
      A[o + 2] = p[2];
      A[o + 3] = p[6];
      B[o] = p[3];
      B[o + 1] = p[4];
      B[o + 2] = p[5];
      B[o + 3] = p[7];
      n++;
    },
    end() {
      inst.count = n;
      mesh.visible = n > 0;
      if (n) {
        uploadFirst(attrA, rangeA, n * 4);
        uploadFirst(attrB, rangeB, n * 4);
      }
    },
  };
}

export type Hole = ReturnType<typeof createHole>;

/** A rift's opening: a flat colour, opaque, drawn into the world's depth. */
export function createHole(s: Shared, capacity: number, name: string) {
  const geo = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const posRange = { start: 0, count: 0 };
  const index = new THREE.BufferAttribute(new Uint16Array(capacity * 3), 1);
  geo.setAttribute("position", pos);
  geo.setIndex(index);
  geo.setDrawRange(0, 0);
  const m = new THREE.MeshBasicNodeMaterial();
  m.colorNode = T.vec3(...RIFT);
  m.side = THREE.DoubleSide;
  m.fog = false;
  // Flat: the brush leaves it alone.
  if (s.painterly) m.mrtNode = T.mrt({ detail: T.float(1) });
  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false;
  mesh.name = name;
  return {
    mesh,
    /** A new cut's triangles (indices into the vertices set() writes). */
    setIndex(tris: ArrayLike<number>) {
      const n = Math.min(tris.length, capacity * 3);
      (index.array as Uint16Array).set(Array.prototype.slice.call(tris, 0, n));
      index.clearUpdateRanges();
      index.addUpdateRange(0, n);
      index.needsUpdate = true;
      geo.setDrawRange(0, n);
    },
    /** This frame's vertices, xyz in world space; count of them. */
    setVertices(xyz: Float32Array, count: number) {
      const to = pos.array as Float32Array;
      const k = Math.min(count, capacity) * 3;
      for (let i = 0; i < k; i++) to[i] = xyz[i];
      uploadFirst(pos, posRange, k);
    },
    clear() {
      geo.setDrawRange(0, 0);
    },
  };
}
