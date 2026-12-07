import * as THREE from "three/webgpu";
import { lin, type Recipe, type Rgb } from "./recipe";
import { T, type N, type Shared, makeSurface } from "./paint";

// The walker: one small figure in a white shirt, dark trousers and a straw hat, seen
// mostly from behind. Modelled here in code as one low-poly skinned mesh (no face), and
// animated procedurally: idle, walk, run, a hop and two ways of sitting, blended by
// weight each frame. Nothing is keyframed, so a pose always follows from the motion
// that the controller reports (speed, grounded, sitting) and from nothing else.
//
// Local frame: +z is forward, +x is the figure's left, y is up, the origin is on the
// ground between the feet. 1 unit is 1 metre at the default height of 1.74 m.

export const FIGURE_HEIGHT = 1.74;

const BONES = [
  "root",
  "hips",
  "spine",
  "chest",
  "neck",
  "head",
  "upperArmL",
  "foreArmL",
  "handL",
  "upperArmR",
  "foreArmR",
  "handR",
  "thighL",
  "shinL",
  "footL",
  "thighR",
  "shinR",
  "footR",
] as const;
export type BoneName = (typeof BONES)[number];
const B = Object.fromEntries(BONES.map((b, i) => [b, i])) as Record<BoneName, number>;

type V3 = [number, number, number];
const mirror = (v: V3): V3 => [-v[0], v[1], v[2]];

// Joint positions in the bind pose (model space): standing straight, arms hanging a little
// away from the body.
const SHOULDER: V3 = [0.185, 1.405, -0.005];
const ELBOW: V3 = [0.212, 1.135, -0.02];
const WRIST: V3 = [0.228, 0.875, 0.0];
const HIP: V3 = [0.092, 0.9, 0];
const KNEE: V3 = [0.098, 0.49, 0.008];
const ANKLE: V3 = [0.1, 0.085, -0.015];
const JOINT: Record<BoneName, V3> = {
  root: [0, 0, 0],
  hips: [0, 0.95, 0],
  spine: [0, 1.08, 0],
  chest: [0, 1.27, 0],
  neck: [0, 1.455, 0],
  head: [0, 1.56, 0.008],
  upperArmL: SHOULDER,
  foreArmL: ELBOW,
  handL: WRIST,
  upperArmR: mirror(SHOULDER),
  foreArmR: mirror(ELBOW),
  handR: mirror(WRIST),
  thighL: HIP,
  shinL: KNEE,
  footL: ANKLE,
  thighR: mirror(HIP),
  shinR: mirror(KNEE),
  footR: mirror(ANKLE),
};
const PARENT: Record<BoneName, BoneName | null> = {
  root: null,
  hips: "root",
  spine: "hips",
  chest: "spine",
  neck: "chest",
  head: "neck",
  upperArmL: "chest",
  foreArmL: "upperArmL",
  handL: "foreArmL",
  upperArmR: "chest",
  foreArmR: "upperArmR",
  handR: "foreArmR",
  thighL: "hips",
  shinL: "thighL",
  footL: "shinL",
  thighR: "hips",
  shinR: "thighR",
  footR: "shinR",
};
const THIGH = HIP[1] - KNEE[1];
const SHIN = KNEE[1] - ANKLE[1];
const ANKLE_H = ANKLE[1];

// ---------------------------------------------------------------------------------------
// Geometry

/** Skin binding for a vertex: two bones and the second one's weight. */
type Skin = [a: number, b: number, wb: number];

class Builder {
  pos: number[] = [];
  nrm: number[] = [];
  col: number[] = [];
  ao: number[] = [];
  cloth: number[] = [];
  si: number[] = [];
  sw: number[] = [];
  idx: number[] = [];

  /** Append an indexed geometry (positions and normals already in model space). */
  add(geo: THREE.BufferGeometry, color: Rgb, skin: (p: THREE.Vector3) => Skin, opts: { ao?: (p: THREE.Vector3, n: THREE.Vector3) => number; cloth?: number } = {}) {
    const g = geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    const P = g.attributes.position;
    const Nn = g.attributes.normal;
    const base = this.pos.length / 3;
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    for (let i = 0; i < P.count; i++) {
      p.fromBufferAttribute(P, i);
      n.fromBufferAttribute(Nn, i);
      this.pos.push(p.x, p.y, p.z);
      this.nrm.push(n.x, n.y, n.z);
      // A little value drift per vertex, so a flat colour reads as paint, not plastic.
      const j = 1 + 0.05 * (hash3(p.x * 31.7, p.y * 27.1, p.z * 41.3) - 0.5);
      this.col.push(color[0] * j, color[1] * j, color[2] * j);
      this.ao.push(opts.ao ? opts.ao(p, n) : 1);
      this.cloth.push(opts.cloth ?? 0);
      const [a, b, w] = skin(p);
      this.si.push(a, b, 0, 0);
      this.sw.push(1 - w, w, 0, 0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(base + g.index.getX(i));
    else for (let i = 0; i < P.count; i++) this.idx.push(base + i);
  }

  build(): THREE.BufferGeometry {
    const out = new THREE.BufferGeometry();
    out.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    out.setAttribute("normal", new THREE.Float32BufferAttribute(this.nrm, 3));
    out.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    out.setAttribute("ao", new THREE.Float32BufferAttribute(this.ao, 1));
    out.setAttribute("cloth", new THREE.Float32BufferAttribute(this.cloth, 1));
    out.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(this.si, 4));
    out.setAttribute("skinWeight", new THREE.Float32BufferAttribute(this.sw, 4));
    out.setIndex(this.idx);
    out.computeBoundingSphere();
    return out;
  }
}

function hash3(x: number, y: number, z: number) {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

type Ring = { c: V3; rx: number; rz: number };

/**
 * A tube through rings whose planes are horizontal (limbs hang down in the bind pose), with
 * an optional cap at either end. Smooth normals.
 */
function tube(rings: Ring[], seg: number, capTop = false, capBottom = false): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const r of rings)
    for (let k = 0; k < seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      pos.push(r.c[0] + Math.sin(a) * r.rx, r.c[1], r.c[2] + Math.cos(a) * r.rz);
    }
  for (let j = 0; j < rings.length - 1; j++)
    for (let k = 0; k < seg; k++) {
      const a = j * seg + k;
      const b = j * seg + ((k + 1) % seg);
      const c = a + seg;
      const d = b + seg;
      // Rings run top to bottom, so this winding faces outward.
      idx.push(a, c, b, b, c, d);
    }
  const cap = (j: number, down: boolean) => {
    const r = rings[j];
    const centre = pos.length / 3;
    pos.push(r.c[0], r.c[1] + (down ? -0.4 : 0.4) * Math.min(r.rx, r.rz), r.c[2]);
    for (let k = 0; k < seg; k++) {
      const a = j * seg + k;
      const b = j * seg + ((k + 1) % seg);
      if (down) idx.push(a, centre, b);
      else idx.push(a, b, centre);
    }
  };
  if (capTop) cap(0, false);
  if (capBottom) cap(rings.length - 1, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function ellipsoid(c: V3, r: V3, w = 10, h = 7): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, w, h);
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...c), new THREE.Quaternion(), new THREE.Vector3(...r)));
  return g;
}

/** A sphere pushed toward a box (a superellipsoid), for shoes and padded cloth. */
function softBox(c: V3, r: V3, square = 0.55, w = 10, h = 8): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, w, h);
  const p = g.attributes.position;
  const f = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), square);
  for (let i = 0; i < p.count; i++) p.setXYZ(i, c[0] + r[0] * f(p.getX(i)), c[1] + r[1] * f(p.getY(i)), c[2] + r[2] * f(p.getZ(i)));
  g.computeVertexNormals();
  return g;
}

const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Weights along a limb: parent → upper → lower, blended across each joint. */
function limbSkin(parent: number, upper: number, lower: number, top: number, joint: number, blend = 0.05) {
  return (p: THREE.Vector3): Skin => {
    if (p.y > top - blend) return [upper, parent, sstep(top - blend, top + blend, p.y) * 0.5];
    if (p.y > joint + blend) return [upper, lower, 0];
    if (p.y > joint - blend) return [upper, lower, 1 - sstep(joint - blend, joint + blend, p.y)];
    return [lower, upper, 0];
  };
}

function buildGeometry(recipe: Recipe): THREE.BufferGeometry {
  const g = new Builder();
  const shirt = recipe.shirt;
  const trousers = recipe.trousers;
  const skin = recipe.skin;
  const hair = recipe.hair;
  const straw = recipe.straw;
  const shoe: Rgb = [hair[0] * 0.8, hair[1] * 0.8, hair[2] * 0.8];
  // Inner faces and the undersides of folds sit in their own ambient shade.
  const innerLeg = (p: THREE.Vector3, n: THREE.Vector3) => 1 - 0.22 * Math.max(0, -Math.sign(p.x) * n.x) * sstep(0.95, 0.6, p.y);
  const underArm = (p: THREE.Vector3, n: THREE.Vector3) => 1 - 0.2 * sstep(0.13, 0.19, Math.abs(p.x)) * sstep(1.12, 1.25, p.y) * Math.max(0, Math.sign(p.x) * n.x);

  for (const side of [1, -1]) {
    const L = side > 0;
    const m = (v: V3): V3 => (L ? v : mirror(v));
    const hip = m(HIP);
    const knee = m(KNEE);
    const ankle = m(ANKLE);
    const thigh = L ? B.thighL : B.thighR;
    const shin = L ? B.shinL : B.shinR;
    const foot = L ? B.footL : B.footR;
    // Trouser leg: full at the seat, easing to the knee, a straight loose leg to the hem.
    const legRings: Ring[] = [
      { c: [hip[0] * 0.7, 1.0, 0], rx: 0.085, rz: 0.09 },
      { c: hip, rx: 0.09, rz: 0.096 },
      { c: lerp3(hip, knee, 0.3), rx: 0.082, rz: 0.085 },
      { c: lerp3(hip, knee, 0.65), rx: 0.072, rz: 0.075 },
      { c: [knee[0], knee[1] + 0.04, knee[2]], rx: 0.064, rz: 0.068 },
      { c: [knee[0], knee[1] - 0.04, knee[2]], rx: 0.062, rz: 0.066 },
      { c: lerp3(knee, ankle, 0.45), rx: 0.06, rz: 0.062 },
      { c: [ankle[0], ankle[1] + 0.05, ankle[2]], rx: 0.058, rz: 0.06 },
      { c: [ankle[0], ankle[1] + 0.025, ankle[2]], rx: 0.059, rz: 0.061 },
    ];
    g.add(tube(legRings, 9, false, true), trousers, limbSkin(B.hips, thigh, shin, hip[1], knee[1], 0.06), { ao: innerLeg, cloth: 0.3 });
    // Shoe: a low soft box, toe forward.
    g.add(softBox([ankle[0], 0.05, ankle[2] + 0.05], [0.052, 0.05, 0.125], 0.5), shoe, () => [foot, shin, 0]);

    const sh = m(SHOULDER);
    const el = m(ELBOW);
    const wr = m(WRIST);
    const upper = L ? B.upperArmL : B.upperArmR;
    const fore = L ? B.foreArmL : B.foreArmR;
    const hand = L ? B.handL : B.handR;
    // Sleeve, rolled up to just above the elbow with a fat cuff.
    const sleeve: Ring[] = [
      { c: [sh[0] * 0.8, sh[1] + 0.03, sh[2]], rx: 0.07, rz: 0.075 },
      { c: sh, rx: 0.07, rz: 0.074 },
      { c: lerp3(sh, el, 0.45), rx: 0.06, rz: 0.062 },
      { c: lerp3(sh, el, 0.8), rx: 0.064, rz: 0.066 },
      { c: lerp3(sh, el, 0.93), rx: 0.066, rz: 0.068 },
      { c: lerp3(sh, el, 0.99), rx: 0.05, rz: 0.052 },
    ];
    const armSkin = (p: THREE.Vector3): Skin => {
      if (p.y > sh[1] - 0.04) return [upper, B.chest, sstep(sh[1] - 0.04, sh[1] + 0.05, p.y) * 0.6];
      if (p.y > el[1] + 0.05) return [upper, fore, 0];
      if (p.y > el[1] - 0.05) return [upper, fore, 1 - sstep(el[1] - 0.05, el[1] + 0.05, p.y)];
      return [fore, upper, 0];
    };
    g.add(tube(sleeve, 8, false, false), shirt, armSkin, { ao: underArm, cloth: 1 });
    // Forearm and hand.
    const forearm: Ring[] = [
      { c: lerp3(sh, el, 0.86), rx: 0.044, rz: 0.046 },
      { c: el, rx: 0.044, rz: 0.046 },
      { c: lerp3(el, wr, 0.5), rx: 0.038, rz: 0.04 },
      { c: wr, rx: 0.03, rz: 0.034 },
    ];
    g.add(tube(forearm, 7, false, true), skin, armSkin);
    g.add(ellipsoid([wr[0] + side * 0.004, wr[1] - 0.06, wr[2] + 0.008], [0.03, 0.06, 0.04], 8, 6), skin, () => [hand, fore, 0]);
  }

  // The seat of the trousers and the belt line, bound to the hips.
  g.add(ellipsoid([0, 0.93, -0.01], [0.165, 0.12, 0.11], 12, 7), trousers, () => [B.hips, B.spine, 0], { cloth: 0.3 });

  // Shirt: a lathe from the loose hem (worn out over the trousers) to the collar, flattened
  // front to back, with the chest a little forward of the back.
  // The hem hangs loose, clear of the trouser tops: a striding or running thigh stays
  // inside it (checked at the run's 0.6 rad swing).
  const prof: [number, number][] = [
    [0.0, 0.8],
    [0.212, 0.8],
    [0.214, 0.835],
    [0.205, 0.92],
    [0.188, 1.02],
    [0.18, 1.1],
    [0.182, 1.17],
    [0.192, 1.27],
    [0.205, 1.35],
    [0.198, 1.4],
    [0.15, 1.445],
    [0.07, 1.47],
    [0.0, 1.475],
  ];
  const torso = new THREE.LatheGeometry(
    prof.map(([r, y]) => new THREE.Vector2(r, y)),
    16,
  );
  {
    const p = torso.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      let z = p.getZ(i) * (0.66 + 0.04 * sstep(0.95, 0.82, y));
      // The chest sits forward of the shoulder blades; the shirt's back hangs straight.
      z += 0.018 * sstep(1.1, 1.3, y) * (z > 0 ? 1 : 0.3);
      p.setZ(i, z);
    }
    torso.computeVertexNormals();
  }
  const torsoSkin = (p: THREE.Vector3): Skin => {
    const y = p.y;
    if (y < 1.0) {
      // The front of the hem follows its thigh a little, so a stride lifts it and a seated
      // lap carries it, instead of the leg passing through it.
      const w = 0.5 * sstep(0.95, 0.82, y) * sstep(0.02, 0.1, p.z) * sstep(0.0, 0.05, Math.abs(p.x));
      if (w > 0) return [B.hips, p.x > 0 ? B.thighL : B.thighR, w];
      return [B.hips, B.spine, 0];
    }
    if (y < 1.12) return [B.hips, B.spine, sstep(1.0, 1.12, y)];
    if (y < 1.22) return [B.spine, B.chest, 0];
    if (y < 1.32) return [B.spine, B.chest, sstep(1.22, 1.32, y)];
    return [B.chest, B.neck, sstep(1.44, 1.48, y) * 0.3];
  };
  g.add(torso, shirt, torsoSkin, { ao: underArm, cloth: 1 });
  // An open collar.
  g.add(
    tube(
      [
        { c: [0, 1.495, -0.006], rx: 0.07, rz: 0.06 },
        { c: [0, 1.46, 0.0], rx: 0.085, rz: 0.075 },
      ],
      10,
    ),
    shirt,
    () => [B.chest, B.neck, 0.3],
    { cloth: 1 },
  );

  // Neck, head and hair. No face: the head is one skin-coloured volume.
  g.add(
    tube(
      [
        { c: [0, 1.56, 0.012], rx: 0.045, rz: 0.045 },
        { c: [0, 1.44, 0.0], rx: 0.052, rz: 0.05 },
      ],
      8,
    ),
    skin,
    (p) => [B.neck, B.head, sstep(1.5, 1.56, p.y) * 0.5],
  );
  const underBrim = (p: THREE.Vector3) => 1 - 0.3 * sstep(1.69, 1.58, p.y);
  g.add(ellipsoid([0, 1.618, 0.014], [0.088, 0.108, 0.098], 10, 8), skin, () => [B.head, B.neck, 0], { ao: underBrim });
  g.add(ellipsoid([0, 1.632, -0.012], [0.094, 0.098, 0.094], 10, 8), hair, () => [B.head, B.neck, 0], { ao: underBrim });

  // Straw hat: a wide, slightly drooping brim and a low crown with a dark band, tipped back.
  const brim = (() => {
    const seg = 20;
    const rings: [number, number][] = [
      [0.1, 0.0],
      [0.17, -0.006],
      [0.235, -0.022],
    ];
    const pos: number[] = [];
    const idx: number[] = [];
    for (let s = 0; s < 2; s++) {
      // Two layers 1.4 cm apart so the brim has an edge and reads from below.
      const dy = s === 0 ? 0.007 : -0.007;
      for (const [r, y] of rings)
        for (let k = 0; k < seg; k++) {
          const a = (k / seg) * Math.PI * 2;
          const wob = 1 + 0.035 * Math.sin(a * 3 + 0.6) + 0.02 * Math.sin(a * 5 + 2.1);
          // The brim dips a touch at front and back.
          const dip = r > 0.2 ? -0.012 * Math.cos(a) ** 2 : 0;
          pos.push(Math.sin(a) * r * wob, y + dy + dip, Math.cos(a) * r * wob);
        }
    }
    const n = rings.length * seg;
    for (let j = 0; j < rings.length - 1; j++)
      for (let k = 0; k < seg; k++) {
        const a = j * seg + k;
        const b = j * seg + ((k + 1) % seg);
        idx.push(a, b, a + seg, b, b + seg, a + seg);
        idx.push(n + a, n + a + seg, n + b, n + b, n + a + seg, n + b + seg);
      }
    // The rim joins the two layers.
    const o = (rings.length - 1) * seg;
    for (let k = 0; k < seg; k++) {
      const a = o + k;
      const b = o + ((k + 1) % seg);
      idx.push(a, b, n + a, b, n + b, n + a);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  })();
  const crown = tube(
    [
      { c: [0, 0.11, -0.004], rx: 0.07, rz: 0.075 },
      { c: [0, 0.1, 0], rx: 0.094, rz: 0.1 },
      { c: [0, 0.04, 0], rx: 0.1, rz: 0.106 },
      { c: [0, 0.0, 0], rx: 0.106, rz: 0.112 },
    ],
    14,
    true,
    false,
  );
  const band = tube(
    [
      { c: [0, 0.034, 0], rx: 0.104, rz: 0.11 },
      { c: [0, 0.004, 0], rx: 0.109, rz: 0.115 },
    ],
    14,
  );
  const hatM = new THREE.Matrix4().compose(
    new THREE.Vector3(0, 1.685, 0.004),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.1, 0, 0.03)),
    new THREE.Vector3(1, 1, 1),
  );
  for (const [geo, c] of [
    [brim, straw],
    [crown, straw],
    [band, trousers],
  ] as [THREE.BufferGeometry, Rgb][]) {
    geo.applyMatrix4(hatM);
    g.add(geo, c, () => [B.head, B.neck, 0], { cloth: 0.5 });
  }
  return g.build();
}

// ---------------------------------------------------------------------------------------
// Poses

type Rot = [number, number, number];
type Pose = { rot: Partial<Record<BoneName, Rot>>; hips: V3 };

const zeroPose = (): Pose => ({ rot: {}, hips: [0, 0, 0] });

function addScaled(out: Pose, p: Pose, w: number) {
  if (w <= 0) return;
  for (const k of Object.keys(p.rot) as BoneName[]) {
    const r = p.rot[k]!;
    const o = (out.rot[k] ??= [0, 0, 0]);
    o[0] += r[0] * w;
    o[1] += r[1] * w;
    o[2] += r[2] * w;
  }
  out.hips[0] += p.hips[0] * w;
  out.hips[1] += p.hips[1] * w;
  out.hips[2] += p.hips[2] * w;
}

/** Standing at ease: weight on the right leg, the left knee soft, arms loose, breathing. */
function idlePose(t: number, look: number): Pose {
  const breath = Math.sin((t * Math.PI * 2) / 4.4);
  return {
    rot: {
      hips: [0, 0.04, 0.045],
      spine: [0.03 + 0.01 * breath, -0.02, -0.035],
      chest: [-0.03 - 0.018 * breath, -0.03, -0.012],
      neck: [0.05, look * 0.45, 0.01],
      head: [-0.02, look * 0.55, 0.0],
      upperArmL: [0.05, 0, 0.085 + 0.01 * breath],
      foreArmL: [-0.2, 0, 0],
      handL: [0.05, 0, 0.05],
      upperArmR: [-0.03, 0, -0.1 - 0.01 * breath],
      foreArmR: [-0.26, 0, 0],
      handR: [0.05, 0, -0.05],
      thighL: [-0.07, 0.05, 0.05],
      shinL: [0.16, 0, 0],
      footL: [-0.09, 0.1, -0.03],
      thighR: [0.01, -0.06, -0.045],
      shinR: [0.02, 0, 0],
      footR: [-0.03, -0.05, 0.03],
    },
    hips: [-0.03, 0, 0],
  };
}

/** Walk (run = 0) to run (run = 1) at gait phase φ (radians, one cycle = two steps). */
function gaitPose(phi: number, run: number): Pose {
  const lerp = (a: number, b: number) => a + (b - a) * run;
  const A = lerp(0.42, 0.6);
  const bias = lerp(0.02, 0.16);
  const rot: Pose["rot"] = {};
  for (const side of [0, 1]) {
    const ph = phi + side * Math.PI;
    const s = Math.sin(ph);
    const c = Math.cos(ph);
    const swing = A * s + bias;
    const knee = lerp(0.07 + 0.62 * Math.max(0, c) ** 1.4 + 0.12 * Math.max(0, s) ** 4, 0.3 + 1.55 * Math.max(0, Math.cos(ph - 0.35)) ** 1.3);
    // The foot's pitch on the ground is thigh + shin + foot; (swing - knee) levels it, then
    // the toes push down at toe-off and lift a little before the heel strikes.
    const roll = lerp(0.3 * Math.max(0, -s) ** 3 - 0.15 * Math.max(0, s) ** 3, 0.45 * Math.max(0, -Math.cos(ph + 0.5)) ** 2 - 0.1 * Math.max(0, s) ** 3);
    const L = side === 0;
    rot[L ? "thighL" : "thighR"] = [-swing, 0, L ? 0.02 : -0.02];
    rot[L ? "shinL" : "shinR"] = [knee, 0, 0];
    rot[L ? "footL" : "footR"] = [swing - knee + roll, 0, 0];
    // Arms swing against the legs; elbows bend more as the arm comes forward, and a lot
    // more when running.
    const armFwd = -lerp(0.32, 0.6) * s;
    rot[L ? "upperArmL" : "upperArmR"] = [-armFwd + lerp(0.02, -0.1), 0, L ? lerp(0.1, 0.16) : -lerp(0.1, 0.16)];
    rot[L ? "foreArmL" : "foreArmR"] = [-(lerp(0.22, 1.35) + lerp(0.25, 0.25) * Math.max(0, armFwd)), 0, 0];
  }
  const s = Math.sin(phi);
  const twist = lerp(0.07, 0.12) * s;
  rot.hips = [0.0, -twist, 0.035 * Math.cos(phi * 2) * (1 - run)];
  rot.spine = [lerp(0.04, 0.17), twist * 0.6, 0];
  rot.chest = [lerp(0.0, 0.05), twist * 0.9, 0];
  rot.neck = [lerp(-0.02, -0.12), -twist * 0.7, 0];
  rot.head = [lerp(-0.02, -0.06), -twist * 0.5, 0];
  // A run has a flight phase: the hips rise between footfalls.
  return { rot, hips: [0.012 * s * (1 - run), run * 0.035 * Math.max(0, -Math.cos(phi * 2)), 0] };
}

/** In the air (a hop): knees tucked, arms out a little. */
function airPose(): Pose {
  return {
    rot: {
      spine: [0.08, 0, 0],
      thighL: [-0.55, 0, 0.05],
      shinL: [0.95, 0, 0],
      footL: [0.25, 0, 0],
      thighR: [-0.3, 0, -0.05],
      shinR: [0.75, 0, 0],
      footR: [0.3, 0, 0],
      upperArmL: [-0.35, 0, 0.38],
      foreArmL: [-0.55, 0, 0],
      upperArmR: [-0.2, 0, -0.38],
      foreArmR: [-0.5, 0, 0],
      neck: [-0.05, 0, 0],
    },
    hips: [0, 0, 0],
  };
}

/**
 * Sitting. seat: the seat's height above the ground under the feet (0 for the grass).
 * On the grass: knees up, forearms resting on them. On a rock or bench: thighs level,
 * shins down to the ground (or hanging if the seat is high), hands on the thighs.
 */
function sitPose(seat: number, t: number): Pose {
  const breath = Math.sin((t * Math.PI * 2) / 5.2);
  if (seat < 0.2) {
    const hipY = 0.13 + seat;
    const a1 = Math.PI / 2 + 0.72; // thighs up at about 41° above level
    const kneeY = hipY + THIGH * -Math.cos(a1);
    const a2 = Math.acos(Math.min(1, Math.max(-1, (kneeY - ANKLE_H) / SHIN)));
    const knee = a1 - a2;
    return {
      rot: {
        hips: [0, 0, 0],
        spine: [0.28 + 0.01 * breath, 0, 0],
        chest: [0.12 - 0.015 * breath, 0, 0],
        neck: [-0.22, 0.12, 0],
        head: [-0.12, 0.1, 0],
        thighL: [-a1, -0.08, 0.16],
        shinL: [knee, 0, 0],
        footL: [a2, 0, -0.08],
        thighR: [-a1 + 0.06, 0.1, -0.18],
        shinR: [knee - 0.1, 0, 0],
        footR: [a2 - 0.04, 0, 0.08],
        upperArmL: [-0.78, 0.1, 0.02],
        foreArmL: [-0.95, 0, 0],
        handL: [0.2, 0, 0],
        upperArmR: [-0.72, -0.1, -0.02],
        foreArmR: [-1.0, 0, 0],
        handR: [0.2, 0, 0],
      },
      hips: [0, hipY - JOINT.hips[1], -0.04],
    };
  }
  const hipY = seat + 0.1;
  const a1 = Math.PI / 2 - 0.05;
  const kneeY = hipY + THIGH * -Math.cos(a1);
  const a2 = Math.acos(Math.min(1, Math.max(0, (kneeY - ANKLE_H) / SHIN)));
  const knee = a1 - a2;
  return {
    rot: {
      spine: [0.1 + 0.01 * breath, 0, 0],
      chest: [0.06 - 0.015 * breath, 0, 0],
      neck: [-0.1, 0.1, 0],
      head: [-0.04, 0.08, 0],
      thighL: [-a1, -0.06, 0.1],
      shinL: [knee, 0, 0],
      footL: [a2, 0, -0.05],
      thighR: [-a1, 0.06, -0.1],
      shinR: [knee + 0.12, 0, 0],
      footR: [a2 + 0.1, 0, 0.05],
      upperArmL: [-0.42, 0, 0.12],
      foreArmL: [-0.75, 0, 0],
      upperArmR: [-0.4, 0, -0.12],
      foreArmR: [-0.8, 0, 0],
    },
    hips: [0, hipY - JOINT.hips[1], -0.06],
  };
}

// ---------------------------------------------------------------------------------------
// The character

/** What the controller reports each frame; the animation follows it. */
export type Motion = {
  /** Horizontal ground speed, m/s. */
  speed: number;
  grounded: boolean;
  /** 1 while sitting (or sitting down), 0 otherwise. */
  sit: number;
  /** The seat's height above the ground under the feet, metres. */
  seat: number;
  /** The knife: 1 drawn, 0 put away (the arm eases between them). */
  knife?: number;
  /** Seconds since the last slash landed (Infinity for none). */
  slash?: number;
  /** The knife refuses (too close to a wall): the blade flickers. */
  refused?: boolean;
  /** 1 while leaning in to look through a window, 0 otherwise. */
  lean?: number;
};

/** Leaning in at a window: bent a little at the waist and chest, the head kept level. */
const LEAN_POSE: Pose = {
  rot: { spine: [0.1, 0, 0], chest: [0.08, 0, 0], neck: [0.04, 0, 0], head: [-0.12, 0, 0] },
  hips: [0, 0, 0],
};

// The knife arm. Drawn, the right arm reaches forward with the blade pointing ahead, toward
// where the cut will land; a slash snaps the arm down and across the body, then it eases
// back. Negative x raises an arm forward; positive z brings the right arm across.
const KNIFE_ARM: Partial<Record<BoneName, V3>> = {
  upperArmR: [-1.05, 0.05, -0.15],
  foreArmR: [-0.6, 0, 0],
  handR: [-0.2, 0, 0.1],
};
const STRIKE_ARM: Partial<Record<BoneName, V3>> = {
  upperArmR: [-0.45, 0.1, 0.28],
  foreArmR: [-0.25, 0, 0],
  handR: [0.35, 0, 0.1],
};
/** The slash: into the strike over SLASH_IN seconds, back over SLASH_OUT. */
const SLASH_IN = 0.06;
const SLASH_OUT = 0.45;

export type CharacterDeps = {
  /** Sun visibility from the shadow map at a surface point (sunshadow.ts). */
  sunAt?: (p: N, n: N) => N;
  /** Sun visibility from the still shadows (the tree's dapple) at a world point. */
  stillVis?: (p: N) => N;
};

export type Character = ReturnType<typeof createCharacter>;

export function createCharacter(s: Shared, deps: CharacterDeps, opts: { height?: number } = {}) {
  const height = opts.height ?? FIGURE_HEIGHT;
  const geo = buildGeometry(s.recipe);

  const bones = BONES.map((name) => {
    const b = new THREE.Bone();
    b.name = name;
    return b;
  });
  for (const name of BONES) {
    const b = bones[B[name]];
    const parent = PARENT[name];
    const j = JOINT[name];
    if (parent) {
      const pj = JOINT[parent];
      b.position.set(j[0] - pj[0], j[1] - pj[1], j[2] - pj[2]);
      bones[B[parent]].add(b);
    } else b.position.set(...j);
  }
  const skeleton = new THREE.Skeleton(bones);
  const bindRest = bones.map((b) => b.position.clone());

  const col = T.attribute("color", "vec3");
  const nw = T.normalize(T.normalWorld);
  const pw = T.positionWorld;
  let vis: N = T.float(1);
  if (deps.stillVis) vis = vis.mul(deps.stillVis(pw));
  if (deps.sunAt) vis = vis.mul(deps.sunAt(pw, nw));
  // Folds: soft creases hanging down the shirt and trousers, fixed to the bind pose so they
  // move with the cloth. Without them the cloth was one smooth plane of colour, and the
  // figure read as a mannequin (gemini-4-carbon, Phase 1 recheck).
  const clothW = T.attribute("cloth", "float");
  const bp = T.positionGeometry;
  const foldN = T.mx_noise_float(T.vec3(bp.x.mul(13), bp.y.mul(2.6), bp.z.mul(13)));
  const crease = T.float(1).sub(T.smoothstep(0.0, 0.22, T.abs(foldN)))    // On the shirt (cloth 1) and trousers (0.3), not the straw hat (0.5).
    .mul(T.smoothstep(0.2, 0.3, clothW).mul(T.float(1).sub(T.smoothstep(0.4, 0.5, clothW))).add(T.smoothstep(0.6, 0.95, clothW)));
  const folded = col.mul(T.float(1).sub(crease.mul(0.13)));
  const mat = makeSurface(s, {
    name: "figure",
    lit: folded,
    // Cloth in shade takes the cool of the sky but not its green: red-heavy, so under the
    // recipe's cyan shadow colour the white shirt lands on a blue-lavender, not on cyan.
    // Skin, hair and shoes in shade stay warm (a grey-green face read as a mannequin's).
    shade: folded.mul(T.mix(T.vec3(1.45, 0.88, 0.78), T.vec3(1.7, 0.9, 0.95), T.smoothstep(0.1, 0.3, clothW))),
    base: col,
    edgeBreak: foldN.mul(0.22).mul(T.smoothstep(0.6, 0.95, clothW)),
    n: nw,
    vis,
    ao: T.attribute("ao", "float"),
    form: 0.45,
    // Thin cotton glows a little with the sun behind it.
    translucency: clothW.mul(0.22),
    side: THREE.DoubleSide,
    // The brush spares the figure's small shapes (hat brim, hands, the gap between the legs).
    detail: T.float(0.6),
  });

  // Threading a rift, the figure is drawn in each world only on that world's side of the
  // rift's plane: here, what's still on the near side (xyz·p + w >= 0 keeps); the far side
  // shows through the hole, cut by the portal camera's near plane. (0, 0, 0, 1) keeps all.
  const clip = T.uniform(new THREE.Vector4(0, 0, 0, 1));
  mat.maskNode = T.dot(clip.xyz, pw).add(clip.w).greaterThanEqual(0);
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.name = "figure";

  // The knife's blade, held in the right hand: a slim leaf of pale steel, in the hand bone's
  // own frame (its origin at the wrist, pointing down the hand at rest).
  const bladeGeo = new THREE.CylinderGeometry(0.004, 0.016, 0.24, 6, 1);
  bladeGeo.scale(1, 1, 0.45);
  bladeGeo.translate(0, -0.22, 0.008);
  const bladeCol = T.vec3(...lin("cobalt", 100));
  const blade = new THREE.Mesh(
    bladeGeo,
    makeSurface(s, {
      name: "blade",
      lit: bladeCol,
      shade: bladeCol.mul(T.vec3(0.62, 0.7, 0.86)),
      n: T.normalize(T.normalWorld),
      form: 0.3,
      detail: T.float(0.9),
    }),
  );
  blade.name = "blade";
  blade.frustumCulled = false;
  blade.visible = false;
  mesh.frustumCulled = false;
  mesh.add(bones[0]);
  mesh.bind(skeleton);

  bones[B.handR].add(blade);

  const object = new THREE.Group();
  object.name = "character";
  object.add(mesh);
  object.scale.setScalar(height / FIGURE_HEIGHT);

  // Animation state.
  let time = 0;
  let phase = 0;
  let runW = 0;
  let moveW = 0;
  let airW = 0;
  let sitW = 0;
  let seat = 0;
  let look = 0;
  let lookTarget = 0;
  let lookTimer = 3;
  let knifeW = 0;
  let leanW = 0;
  let slash = Infinity;
  let refused = false;
  const pose = zeroPose();
  const footL = new THREE.Vector3();
  const footR = new THREE.Vector3();
  const tmp = new THREE.Matrix4();

  const approach = (cur: number, target: number, rate: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

  /** Advance the animation by dt seconds of the given motion, and pose the bones. */
  const update = (dt: number, m: Motion) => {
    time += dt;
    const speed = Math.max(0, m.speed);
    runW = approach(runW, sstep(1.6, 3.6, speed), 6, dt);
    moveW = approach(moveW, sstep(0.05, 0.5, speed), 10, dt);
    airW = approach(airW, m.grounded ? 0 : 1, m.grounded ? 14 : 8, dt);
    sitW = approach(sitW, m.sit, 3.2, dt);
    if (m.sit > 0.5) seat = m.seat;
    // Gait phase advances with distance, so the feet don't skate: one cycle is a stride.
    const stride = 1.5 + (2.9 - 1.5) * runW;
    phase = (phase + (speed * dt * Math.PI * 2) / stride) % (Math.PI * 2);
    // Now and then the figure looks somewhere else while standing.
    lookTimer -= dt;
    if (lookTimer <= 0) {
      lookTimer = 3 + 4 * hash3(time, phase, 1.7);
      lookTarget = (hash3(time * 1.3, 2.1, phase) - 0.5) * 0.9;
    }
    look = approach(look, lookTarget * (1 - moveW), 1.2, dt);
    knifeW = approach(knifeW, m.knife ?? 0, (m.knife ?? 0) > knifeW ? 9 : 6, dt);
    leanW = approach(leanW, m.lean ?? 0, 2.5, dt);
    slash = m.slash ?? Infinity;
    refused = !!m.refused;
    applyPose(time);
  };

  const applyPose = (t: number) => {
    for (const k of Object.keys(pose.rot) as BoneName[]) pose.rot[k]![0] = pose.rot[k]![1] = pose.rot[k]![2] = 0;
    pose.hips[0] = pose.hips[1] = pose.hips[2] = 0;
    const standW = 1 - sitW;
    const groundW = standW * (1 - airW);
    // Each pose only while it shows: the weights ease toward 0 and never quite reach it.
    const wIdle = groundW * (1 - moveW);
    const wGait = groundW * moveW;
    const wAir = standW * airW;
    if (wIdle > 1e-4) addScaled(pose, idlePose(t, look), wIdle);
    if (wGait > 1e-4) addScaled(pose, gaitPose(phase, runW), wGait);
    if (wAir > 1e-4) addScaled(pose, airPose(), wAir);
    if (sitW > 1e-4) addScaled(pose, sitPose(seat, t), sitW);
    if (leanW * groundW > 1e-4) addScaled(pose, LEAN_POSE, leanW * groundW);
    // The knife arm over whatever the rest of the body is doing.
    const kw = knifeW * standW;
    if (kw > 0.001) {
      const k = slash < SLASH_IN ? sstep(0, SLASH_IN, slash) : 1 - sstep(SLASH_IN, SLASH_OUT, slash);
      for (const name of Object.keys(KNIFE_ARM) as BoneName[]) {
        const r = (pose.rot[name] ??= [0, 0, 0]);
        const a = KNIFE_ARM[name]!;
        const b = STRIKE_ARM[name]!;
        for (let c = 0; c < 3; c++) r[c] += (a[c] + (b[c] - a[c]) * k - r[c]) * kw;
      }
    }
    blade.visible = kw > 0.05 && !(refused && Math.sin(t * 47) > 0.2);
    blade.scale.setScalar(Math.max(0.001, sstep(0.05, 0.6, knifeW)));
    for (let i = 0; i < bones.length; i++) {
      const r = pose.rot[BONES[i]];
      if (r) bones[i].rotation.set(r[0], r[1], r[2]);
      else bones[i].rotation.set(0, 0, 0);
    }
    const hips = bones[B.hips];
    hips.position.copy(bindRest[B.hips]);
    hips.position.x += pose.hips[0];
    hips.position.y += pose.hips[1];
    hips.position.z += pose.hips[2];
    // Standing or walking, the lower foot rests on the ground: the hips drop or rise to
    // meet it, which gives the walk its bob and keeps the stance foot planted.
    if (groundW > 0.001) {
      bones[0].updateMatrixWorld(true);
      tmp.copy(mesh.matrixWorld).invert();
      footL.setFromMatrixPosition(bones[B.footL].matrixWorld).applyMatrix4(tmp);
      footR.setFromMatrixPosition(bones[B.footR].matrixWorld).applyMatrix4(tmp);
      const low = Math.min(footL.y, footR.y);
      hips.position.y += (ANKLE_H - low) * groundW;
    }
  };

  /** Freeze into one pose for a still (capture): standing at ease, or mid-stride at a gait phase. */
  const setStill = (m: Motion, t: number, gaitPhase = 0) => {
    time = t;
    phase = gaitPhase;
    runW = sstep(1.6, 3.6, m.speed);
    moveW = sstep(0.05, 0.5, m.speed);
    airW = m.grounded ? 0 : 1;
    sitW = m.sit;
    seat = m.seat;
    look = 0.25;
    applyPose(t);
  };

  return { object, mesh, blade, skeleton, update, setStill, height, clip };
}
