// The knife's drawing, in the painting's own look: no threads (Brandon, 6 Dec 2026, a
// change from the PRD's p.13). src/play/knife.ts fills these every frame:
//
// - strokes: the blade's trail and the landed slash, brushstrokes of light as instanced
//   quads between world points, a few screen pixels wide at any distance;
// - the lip: a pale torn edge round each rift's opening, where the paint has lifted off the
//   canvas, from the fabric's outline (src/play/cloth.ts);
// - the glow: the aim, a soft dab of light on the plane where a cut will land;
// - each rift's hole, a flat colour.

import * as THREE from "three/webgpu";
import { T, type Shared } from "./paint";

/** Cream 50, linear. The night's pale gold comes with the night (later). */
const CREAM: [number, number, number] = [0.954, 0.918, 0.823];
/** The lip's inner edge, where it curls back: cream in its own shade. */
const LIP_SHADE: [number, number, number] = [0.62, 0.58, 0.5];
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

export type Strokes = ReturnType<typeof createStrokes>;

export function createStrokes(s: Shared, capacity: number) {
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
  // At least 2 px of quad, so a thin stroke is covered by a soft profile rather than lost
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
  // Mostly clear of the brush, so a fast stroke reads at once; the brush still softens it.
  if (s.painterly) m.mrtNode = T.mrt({ detail: T.varying(alpha).mul(profile).mul(0.6) });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
  const inst = mesh as unknown as { count: number };
  inst.count = 0;
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  mesh.name = "strokes";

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
    /** One stroke segment: p holds a (world xyz), b (world xyz), its opacity and its width in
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

/** A rift's opening: a flat colour, opaque, drawn into the world's depth. `webgpu` says
 *  which depth range the clip space has (0..1, or -1..1 on WebGL2). */
export function createHole(s: Shared, capacity: number, name: string, webgpu = true) {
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
  // Flat: the brush leaves it alone. Where it shows the next world it marks the portal
  // mask too (post.ts), and the next world's painting is drawn there instead.
  const portal = T.uniform(0);
  if (s.painterly) m.mrtNode = T.mrt({ detail: T.float(1), portal });
  // The rift's depth: where the camera comes within its near distance of the opening (a
  // crossing), the opening is held on the near plane instead of being cut by it, so the
  // other world still fills it and the camera never sees the flat plane's edge.
  // Only while it shows a world: held there, an opening the camera stands just in front of
  // and looks away from would reach round it and fill the view.
  const clip = T.cameraProjectionMatrix.mul(T.modelViewMatrix).mul(T.vec4(T.positionLocal, 1));
  m.vertexNode = T.vec4(clip.x, clip.y, T.select(portal.greaterThan(0.5), T.max(clip.z, clip.w.mul(webgpu ? 1e-4 : -1 + 1e-4)), clip.z), clip.w);
  // One-sided while it shows the other world: from behind, the rift is a hole in nothing,
  // and the camera sees its own world (front: the side it was cut from). A rift onto a world
  // that shows nothing this frame (seen from behind, or out of view) draws nothing (shut).
  const front = T.uniform(new THREE.Vector3(0, 0, 1));
  const shut = T.uniform(0);
  m.maskNode = shut.lessThan(0.5).and(portal.lessThan(0.5).or(T.dot(T.cameraPosition.sub(T.positionWorld), front).greaterThanEqual(0)));
  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false;
  mesh.name = name;
  return {
    mesh,
    /** Whether this hole shows the next world (1) or its flat colour (0). */
    portal,
    /** The side it shows the other world to (unit, horizontal), while portal is 1. */
    front,
    /** 1: draws nothing (a rift onto another world that shows nothing this frame). */
    shut,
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

export type Lip = ReturnType<typeof createLip>;

/**
 * The torn lip round the rifts' openings: a ribbon along each outline, from the hole's edge
 * out over the paint, pale where the paint has lifted and fading into it, with a shadow
 * where it curls back. Transparent, depth-tested, writing no depth. Painted by the brush.
 */
export function createLip(s: Shared, capacity: number) {
  const geo = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
  /** Per vertex: its opacity, and across the lip (0 at the hole, 1 at the paint). */
  const lip = new THREE.BufferAttribute(new Float32Array(capacity * 2), 2).setUsage(THREE.DynamicDrawUsage);
  const posRange = { start: 0, count: 0 };
  const lipRange = { start: 0, count: 0 };
  const index = new THREE.BufferAttribute(new Uint16Array(capacity * 3), 1).setUsage(THREE.DynamicDrawUsage);
  const idxRange = { start: 0, count: 0 };
  geo.setAttribute("position", pos);
  geo.setAttribute("lip", lip);
  geo.setIndex(index);
  geo.setDrawRange(0, 0);
  const a = T.attribute("lip", "vec2");
  const alpha = T.varying(a.x);
  const across = T.varying(a.y);
  const m = new THREE.MeshBasicNodeMaterial();
  m.colorNode = T.mix(T.vec3(...LIP_SHADE), T.vec3(...CREAM), T.smoothstep(0.0, 0.35, across));
  const op = alpha.mul(T.float(1).sub(T.smoothstep(0.4, 1.0, across)));
  m.opacityNode = op;
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.fog = false;
  if (s.painterly) m.mrtNode = T.mrt({ detail: op.mul(0.3) });
  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 19;
  mesh.name = "lip";
  const P = pos.array as Float32Array;
  const A = lip.array as Float32Array;
  const I = index.array as Uint16Array;
  let nv = 0;
  let ni = 0;
  return {
    mesh,
    begin() {
      nv = 0;
      ni = 0;
    },
    /** Room for this many more vertices? */
    room(v: number) {
      return nv + v <= capacity && ni + v * 3 <= capacity * 3;
    },
    get vertices() {
      return nv;
    },
    /** One vertex (world xyz, opacity, across); returns its index. */
    vertex(x: number, y: number, z: number, o: number, t: number) {
      const k = nv++;
      P[k * 3] = x;
      P[k * 3 + 1] = y;
      P[k * 3 + 2] = z;
      A[k * 2] = o;
      A[k * 2 + 1] = t;
      return k;
    },
    tri(i: number, j: number, k: number) {
      I[ni++] = i;
      I[ni++] = j;
      I[ni++] = k;
    },
    end() {
      geo.setDrawRange(0, ni);
      mesh.visible = ni > 0;
      if (ni) {
        uploadFirst(pos, posRange, nv * 3);
        uploadFirst(lip, lipRange, nv * 2);
        uploadFirst(index, idxRange, ni);
      }
    },
  };
}

export type Glow = ReturnType<typeof createGlow>;

/**
 * The aim: a soft dab of light standing on the knife's plane, a little brighter round its
 * rim and broken up into a few slow dabs, so it reads as paint rather than a disc. Painted by the
 * brush. The knife places it (position, orientation and size) and sets its opacity.
 */
export function createGlow(s: Shared) {
  const opacity = T.uniform(0);
  const time = T.uniform(0);
  const uv = T.uv().mul(2).sub(1);
  const r = T.length(uv);
  const body = T.float(1).sub(T.smoothstep(0.15, 1.0, r));
  const ring = T.smoothstep(0.5, 0.82, r).mul(T.float(1).sub(T.smoothstep(0.82, 1.0, r)));
  const dabs = T.sin(uv.x.mul(5.3).add(time.mul(0.9)))
    .mul(T.sin(uv.y.mul(4.1).sub(time.mul(0.7))))
    .mul(0.22)
    .add(0.78);
  const m = new THREE.MeshBasicNodeMaterial();
  m.colorNode = T.vec3(...CREAM);
  m.opacityNode = opacity.mul(body.mul(0.7).add(ring.mul(0.22))).mul(dabs);
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.fog = false;
  if (s.painterly) m.mrtNode = T.mrt({ detail: T.float(0) });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 18;
  mesh.name = "aim";
  mesh.visible = false;
  return {
    mesh,
    /** The glow's opacity at its strongest, and the clock its dabs drift by. */
    set(a: number, t: number) {
      opacity.value = a;
      time.value = t;
      mesh.visible = a > 0.004;
    },
  };
}
