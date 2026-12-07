import * as THREE from "three/webgpu";
import { createRng, type Rng } from "../world/rng";
import { T, type Shared } from "./paint";

// The sky: a painted gradient dome with long horizontal brush sweeps and a soft glow
// around the sun, and sculpted cumulus. Each cloud is one card carrying a sprite baked at
// start-up from a hundred or so overlapping spheres (a flat-bottomed body, a cauliflower
// crown and a base skirt), so the card stores a sculpted normal, a crevice mask and a
// soft-edged silhouette. The shader lights that normal with the sun in two soft steps:
// cream tops, lavender-blue undersides, deeper crevices between puffs. Clouds sit beyond
// the terrain, are drawn far to near and turn slowly around the world.

export const SKY_RADIUS = 8000;
const DRIFT = 0.0011; // radians per second around the world's vertical axis

const CELL_W = 512;
const CELL_H = 256;
const COLS = 2;
const ROWS = 4;
const ATLAS = 1024;
const BASE_V = 0.05; // the flat base, as a share of the cell height

export type SkyKitDeps = {
  strokes: THREE.Texture;
  /** skyCloudAtlas(seed), built ahead (main.ts builds it while the worker makes the world). */
  atlas: THREE.DataTexture;
};

export type SkyDeps = {
  /** Azimuth (atan2(z, x), radians) of the arrival view's tall sculpted cumulus (rule 6). */
  heroAz: number;
  /** Azimuth of the tree's canopy as the arrival view sees it; high cloud keeps clear of it. */
  canopyAz: number;
};

type Puff = { u: number; v: number; z: number; r: number };
type SpriteKind = { towers: number; bodyW: number; bodyH: number; towerH: [number, number]; towerW: [number, number] };

// Sprite shapes, one per atlas cell: three towering cumulus, one medium, four low banks.
const KINDS: SpriteKind[] = [
  { towers: 2, bodyW: 0.82, bodyH: 0.24, towerH: [0.62, 0.86], towerW: [0.3, 0.42] },
  { towers: 1, bodyW: 0.7, bodyH: 0.22, towerH: [0.7, 0.88], towerW: [0.36, 0.46] },
  { towers: 3, bodyW: 0.86, bodyH: 0.22, towerH: [0.44, 0.7], towerW: [0.22, 0.32] },
  { towers: 2, bodyW: 0.74, bodyH: 0.26, towerH: [0.38, 0.52], towerW: [0.24, 0.34] },
  { towers: 4, bodyW: 0.9, bodyH: 0.16, towerH: [0.26, 0.4], towerW: [0.14, 0.24] },
  { towers: 3, bodyW: 0.9, bodyH: 0.18, towerH: [0.28, 0.44], towerW: [0.16, 0.26] },
  { towers: 5, bodyW: 0.92, bodyH: 0.14, towerH: [0.22, 0.34], towerW: [0.12, 0.2] },
  { towers: 3, bodyW: 0.88, bodyH: 0.2, towerH: [0.32, 0.5], towerW: [0.18, 0.28] },
];

/** Bake the cloud sprites: RGBA = sprite normal xy, crevice, coverage. Row 0 is the base. */
/** The cumulus sprites for the world `seed`, the same as createSky would draw. They depend on
 *  the seed alone, so they can be built before the world arrives. */
export function skyCloudAtlas(seed: number): THREE.DataTexture {
  return cloudAtlas(createRng(seed).fork("scene").fork("sky").fork("cloud-atlas"));
}

function cloudAtlas(rng: Rng): THREE.DataTexture {
  const data = new Uint8Array(ATLAS * ATLAS * 4);
  // Outside the silhouette the normal faces the viewer, so filtered edges stay neutral.
  for (let i = 0; i < ATLAS * ATLAS; i++) {
    data[i * 4] = 128;
    data[i * 4 + 1] = 128;
  }
  const px = CELL_H; // pixels per unit (the cell spans u in [-1, 1] and v in [0, 1])
  const z = new Float32Array(CELL_W * CELL_H);
  const nx = new Float32Array(CELL_W * CELL_H);
  const ny = new Float32Array(CELL_W * CELL_H);
  const cov = new Float32Array(CELL_W * CELL_H);
  const tmp = new Float32Array(CELL_W * CELL_H);
  const wz = new Float32Array(CELL_W * CELL_H);
  const ww = new Float32Array(CELL_W * CELL_H);
  const bx = new Float32Array(CELL_W * CELL_H);
  const by = new Float32Array(CELL_W * CELL_H);

  KINDS.forEach((k, cell) => {
    z.fill(-1e9);
    nx.fill(0);
    ny.fill(0);
    cov.fill(0);
    const towers: { u: number; h: number; w: number }[] = [];
    for (let t = 0; t < k.towers; t++) {
      const span = k.bodyW * 0.72;
      const slot = k.towers === 1 ? 0 : -span + (2 * span * (t + rng.range(0.25, 0.75))) / k.towers;
      towers.push({ u: slot, h: rng.range(k.towerH[0], k.towerH[1]), w: rng.range(k.towerW[0], k.towerW[1]) });
    }
    // The envelope: a rounded body with towers rising out of it.
    const top = (u: number) => {
      const b = Math.abs(u) < k.bodyW ? k.bodyH * Math.pow(1 - (u / k.bodyW) ** 2, 0.45) : 0;
      let t = 0;
      for (const w of towers) {
        const q = (u - w.u) / w.w;
        if (Math.abs(q) < 1) t = Math.max(t, w.h * Math.pow(1 - q * q, 0.6));
      }
      return Math.max(b, t);
    };
    const depth = (u: number) => 0.18 * Math.max(0, 1 - (u / k.bodyW) ** 2);
    const puffs: Puff[] = [];
    // Body: big rounded masses filling the envelope.
    for (let i = 0; i < 46; i++) {
      const u = rng.range(-k.bodyW, k.bodyW) * 0.92;
      const h = top(u);
      if (h < 0.05) continue;
      const r = Math.min(0.17, rng.range(0.07, 0.13) * (0.7 + 1.1 * h));
      const v = BASE_V + rng.range(r * 0.25, Math.max(r * 0.3, h - r * 0.9));
      puffs.push({ u, v, z: depth(u) + rng.range(-0.06, 0.04), r });
    }
    // Crown: rounded puffs riding the top of the envelope, a little forward.
    for (let i = 0; i < 46; i++) {
      const u = rng.range(-k.bodyW, k.bodyW) * 0.97;
      const h = top(u);
      if (h < 0.04) continue;
      const r = rng.range(0.05, 0.11) * (0.8 + 0.5 * h);
      const v = BASE_V + Math.max(r * 0.4, h - r * rng.range(0.55, 1.05));
      puffs.push({ u, v, z: depth(u) + rng.range(0.0, 0.08), r });
    }
    // Skirt: low puffs along the base, so the flat bottom has a soft rolled edge above it.
    for (let i = 0; i < 26; i++) {
      const u = rng.range(-k.bodyW, k.bodyW) * 0.95;
      if (top(u) < 0.04) continue;
      const r = rng.range(0.045, 0.09);
      puffs.push({ u, v: BASE_V + r * rng.range(0.1, 0.45), z: depth(u) + rng.range(0.02, 0.1), r });
    }
    // Raster each sphere into the cell: keep the nearest surface and its normal.
    for (const p of puffs) {
      const cx = (p.u + 1) * px;
      const cy = p.v * px;
      const rp = p.r * px;
      const x0 = Math.max(0, Math.floor(cx - rp - 2));
      const x1 = Math.min(CELL_W - 1, Math.ceil(cx + rp + 2));
      const y0 = Math.max(0, Math.floor(cy - rp - 2));
      const y1 = Math.min(CELL_H - 1, Math.ceil(cy + rp + 2));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - cx;
          const dy = y + 0.5 - cy;
          const d = Math.hypot(dx, dy);
          const c = Math.min(1, Math.max(0, (rp - d) / 1.5 + 0.5));
          if (c <= 0) continue;
          const i = y * CELL_W + x;
          if (c > cov[i]) cov[i] = c;
          const dd = Math.min(d, rp * 0.999);
          const h = Math.sqrt(rp * rp - dd * dd);
          const zz = p.z * px + h;
          if (zz > z[i]) {
            z[i] = zz;
            nx[i] = dx / rp;
            ny[i] = dy / rp;
          }
        }
      }
    }
    // Gaps between puffs that the sky can't reach from outside the cloud (a judge in the
    // Phase 0 gate spotted one as a hole of sky inside a cumulus) are part of the cloud.
    const holes = enclosedGaps(cov, 2);
    // Crevices: where the surface sits below its neighbourhood, between puffs.
    for (let i = 0; i < z.length; i++) {
      wz[i] = cov[i] > 0 ? z[i] * cov[i] : 0;
      ww[i] = cov[i];
    }
    const blur = (src: Float32Array, rad: number) => {
      for (let y = 0; y < CELL_H; y++) {
        let acc = 0;
        for (let x = -rad; x <= rad; x++) acc += src[y * CELL_W + Math.min(CELL_W - 1, Math.max(0, x))];
        for (let x = 0; x < CELL_W; x++) {
          tmp[y * CELL_W + x] = acc / (2 * rad + 1);
          acc += src[y * CELL_W + Math.min(CELL_W - 1, x + rad + 1)] - src[y * CELL_W + Math.max(0, x - rad)];
        }
      }
      for (let x = 0; x < CELL_W; x++) {
        let acc = 0;
        for (let y = -rad; y <= rad; y++) acc += tmp[Math.min(CELL_H - 1, Math.max(0, y)) * CELL_W + x];
        for (let y = 0; y < CELL_H; y++) {
          src[y * CELL_W + x] = acc / (2 * rad + 1);
          acc += tmp[Math.min(CELL_H - 1, y + rad + 1) * CELL_W + x] - tmp[Math.max(0, y - rad) * CELL_W + x];
        }
      }
    };
    blur(wz, 9);
    blur(ww, 9);
    // A filled gap sits a little behind the puffs around it, so it reads as a shaded fold.
    for (const i of holes) {
      z[i] = (ww[i] > 1e-3 ? wz[i] / ww[i] : 0) - 0.02 * px;
      nx[i] = 0;
      ny[i] = 0;
      cov[i] = 1;
    }
    // Soft normals: each puff's normal averaged with its neighbours', so the puffs merge
    // into a few big painted masses instead of reading as a pile of separate balls.
    for (let i = 0; i < z.length; i++) {
      bx[i] = nx[i] * cov[i];
      by[i] = ny[i] * cov[i];
    }
    blur(bx, 15);
    blur(by, 15);
    const ox = (cell % COLS) * CELL_W;
    const oy = Math.floor(cell / COLS) * CELL_H;
    // The underside: a painted base rather than one ruler-straight cut. It wanders a few
    // pixels along the cloud, lifts toward the ends so the corners round off, and fades
    // over about ten pixels, so the post's relief finds no hard edge to draw a rim on.
    const knots = 11;
    const wob = Array.from({ length: knots + 1 }, () => rng.range(-1, 1));
    const baseY = new Float32Array(CELL_W);
    for (let x = 0; x < CELL_W; x++) {
      const u = (x + 0.5) / px - 1;
      const t = ((u + 1) / 2) * knots;
      const j = Math.min(knots - 1, Math.floor(t));
      const f = t - j;
      const sm = f * f * (3 - 2 * f);
      const w = wob[j] * (1 - sm) + wob[j + 1] * sm;
      const end = Math.min(1, Math.max(0, (Math.abs(u) / k.bodyW - 0.55) / 0.45));
      baseY[x] = (BASE_V + 0.016 * w + 0.075 * end * end) * px;
    }
    for (let y = 0; y < CELL_H; y++) {
      for (let x = 0; x < CELL_W; x++) {
        const i = y * CELL_W + x;
        const q = Math.min(1, Math.max(0, (y + 0.5 - (baseY[x] - 3)) / 11));
        const a = cov[i] * q * q * (3 - 2 * q);
        // Keep a margin so mip levels never bleed between cells.
        const edge = Math.min(x, CELL_W - 1 - x, y, CELL_H - 1 - y) < 6 ? 0 : 1;
        const o = ((oy + y) * ATLAS + ox + x) * 4;
        if (a * edge <= 0) continue;
        const near = ww[i] > 1e-3 ? wz[i] / ww[i] : z[i];
        const crev = Math.min(1, Math.max(0, (near - z[i]) / (0.05 * px)));
        const sx = ww[i] > 1e-3 ? bx[i] / ww[i] : nx[i];
        const sy = ww[i] > 1e-3 ? by[i] / ww[i] : ny[i];
        let fx = nx[i] * 0.25 + sx * 0.75;
        let fy = ny[i] * 0.25 + sy * 0.75;
        const fl = Math.hypot(fx, fy);
        if (fl > 0.98) {
          fx *= 0.98 / fl;
          fy *= 0.98 / fl;
        }
        data[o] = Math.round((fx * 0.5 + 0.5) * 255);
        data[o + 1] = Math.round((fy * 0.5 + 0.5) * 255);
        data[o + 2] = Math.round(crev * 255);
        data[o + 3] = Math.round(a * edge * 255);
      }
    }
  });
  const tex = new THREE.DataTexture(data, ATLAS, ATLAS, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pixels inside a sprite's outline that no puff covers. The coverage is closed by R pixels
 * (so a gap narrower than 2R between puffs seals), and every pixel the sky then reaches from
 * the cell's border is outside. Each gap comes with its soft rim, or a faint ring of sky
 * would stay behind.
 */
function enclosedGaps(cov: Float32Array, R: number): number[] {
  const n = CELL_W * CELL_H;
  const solid = new Uint8Array(n);
  for (let i = 0; i < n; i++) solid[i] = cov[i] >= 0.5 ? 1 : 0;
  dilate(solid, R);
  const outside = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  const push = (i: number) => {
    if (solid[i] || outside[i]) return;
    outside[i] = 1;
    queue[tail++] = i;
  };
  for (let x = 0; x < CELL_W; x++) {
    push(x);
    push(n - CELL_W + x);
  }
  for (let y = 0; y < CELL_H; y++) {
    push(y * CELL_W);
    push(y * CELL_W + CELL_W - 1);
  }
  while (head < tail) {
    const i = queue[head++];
    const x = i % CELL_W;
    if (x > 0) push(i - 1);
    if (x < CELL_W - 1) push(i + 1);
    if (i >= CELL_W) push(i - CELL_W);
    if (i < n - CELL_W) push(i + CELL_W);
  }
  // Grow the sky back by R, so the outline keeps its shape.
  dilate(outside, R);
  const gap = new Uint8Array(n);
  for (let i = 0; i < n; i++) gap[i] = !outside[i] && cov[i] < 0.5 ? 1 : 0;
  dilate(gap, 2);
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (gap[i] && !outside[i] && cov[i] < 1) out.push(i);
  return out;
}

/** In-place max filter of a cell-sized mask over a (2R+1)-pixel square. */
function dilate(m: Uint8Array, R: number) {
  const t = new Uint8Array(m.length);
  for (let y = 0; y < CELL_H; y++) {
    const row = y * CELL_W;
    let c = 0;
    for (let k = 0; k < Math.min(CELL_W, R); k++) c += m[row + k];
    for (let x = 0; x < CELL_W; x++) {
      if (x + R < CELL_W) c += m[row + x + R];
      if (x - R - 1 >= 0) c -= m[row + x - R - 1];
      t[row + x] = c > 0 ? 1 : 0;
    }
  }
  for (let x = 0; x < CELL_W; x++) {
    let c = 0;
    for (let k = 0; k < Math.min(CELL_H, R); k++) c += t[k * CELL_W + x];
    for (let y = 0; y < CELL_H; y++) {
      if (y + R < CELL_H) c += t[(y + R) * CELL_W + x];
      if (y - R - 1 >= 0) c -= t[(y - R - 1) * CELL_W + x];
      m[y * CELL_W + x] = c > 0 ? 1 : 0;
    }
  }
}

type Cloud = { az: number; dist: number; width: number; base: number; sprite: number; flip: number };

// The arrival view always has its large sculpted cloud: main.ts places it a little right
// of where the arrival camera looks (heroAz).
function layoutClouds(rng: Rng, HERO_AZ: number, CANOPY_AZ: number): Cloud[] {
  const clouds: Cloud[] = [{ az: HERO_AZ, dist: 6600, width: 3400, base: 380, sprite: 0, flip: 1 }];
  const off = (a: number, c: number) => Math.abs(Math.atan2(Math.sin(a - c), Math.cos(a - c)));
  const far = (a: number) => off(a, HERO_AZ) > 0.3;
  // High cloud never sits behind the arrival view's canopy, so the sky holes between its
  // leaves read as blue rather than as white flecks.
  const clearOfCanopy = (a: number) => off(a, CANOPY_AZ) > 0.35;
  // Low banks sitting on the far mountains.
  const banks = 8;
  for (let i = 0; i < banks; i++) {
    const az = ((i + rng.range(0.1, 0.9)) / banks) * Math.PI * 2;
    if (!far(az)) continue;
    clouds.push({ az, dist: rng.range(6200, 7600), width: rng.range(2600, 4200), base: rng.range(120, 360), sprite: 4 + (i % 4), flip: rng.next() < 0.5 ? -1 : 1 });
  }
  // Higher cumulus.
  const high = 10;
  for (let i = 0; i < high; i++) {
    const az = ((i + rng.range(0.1, 0.9)) / high) * Math.PI * 2 + 0.2;
    if (!far(az) || !clearOfCanopy(az)) continue;
    clouds.push({ az, dist: rng.range(5800, 7400), width: rng.range(1300, 2500), base: rng.range(650, 1400), sprite: 1 + (i % 3), flip: rng.next() < 0.5 ? -1 : 1 });
  }
  // Far to near, for blending.
  clouds.sort((a, b) => b.dist - a.dist);
  return clouds;
}

/** The atlas a world's sky would make for itself (createSky's before the kit). */
export const worldCloudAtlas = (rng: Rng) => cloudAtlas(rng.fork("cloud-atlas"));

/**
 * The sky's shared half, built once for the session: the dome's and the clouds' materials
 * and the dome's sphere. A world's own clouds ride in its cloud geometry.
 */
export function createSkyKit(s: Shared, deps: SkyKitDeps) {
  const { recipe, u } = s;
  const c3 = (rgb: number[]) => T.vec3(rgb[0], rgb[1], rgb[2]);

  // Dome
  const domeGeo = new THREE.SphereGeometry(1, 64, 32);
  const dome = new THREE.MeshBasicNodeMaterial();
  dome.positionNode = T.cameraPosition.add(T.positionGeometry.mul(SKY_RADIUS));
  const dir = T.normalize(T.positionWorld.sub(T.cameraPosition));
  const e = dir.y;
  if (s.painterly) {
    const t1 = T.smoothstep(-0.02, 0.18, e);
    const t2 = T.smoothstep(0.12, 0.7, e);
    let col = T.mix(T.mix(u.skyHorizon, u.skyMid, t1), u.skyZenith, t2);
    // Long horizontal brush sweeps converging on the horizon.
    const plane = dir.xz.div(T.max(e, 0.0).add(0.22));
    const sweep = T.texture(deps.strokes, T.vec2(plane.x.mul(0.055), plane.y.mul(0.55)).add(T.vec2(0.31, 0.17))).r.sub(0.5);
    const sweep2 = T.texture(deps.strokes, T.vec2(plane.y.mul(0.04), plane.x.mul(0.4))).r.sub(0.5);
    col = col.mul(T.float(1).add(sweep.mul(0.08)).add(sweep2.mul(0.05)));
    // A warm glow around the sun, broad and soft.
    const sd = T.max(T.dot(dir, u.sunDir), 0);
    const glow = T.pow(sd, 6).mul(0.22).add(T.pow(sd, 48).mul(0.3));
    col = T.mix(col, u.sun, T.clamp(glow, 0, 0.6));
    dome.colorNode = col;
  } else {
    dome.colorNode = T.mix(u.skyHorizon, u.skyZenith, T.smoothstep(0.0, 0.6, e));
  }
  dome.side = THREE.BackSide;
  dome.depthWrite = false;
  dome.fog = false;

  // Clouds
  const atlas = deps.atlas;
  const iA = T.attribute("iA", "vec4");
  const iB = T.attribute("iB", "vec4");
  const ang = u.time.mul(DRIFT);
  const ca = T.cos(ang);
  const sa = T.sin(ang);
  const anchor = T.vec3(iA.x.mul(ca).sub(iA.z.mul(sa)), iA.y, iA.x.mul(sa).add(iA.z.mul(ca)));
  const width = iA.w;
  // Cylindrical billboard: upright, facing the camera across the ground plane.
  const toCam = T.normalize(T.vec3(T.cameraPosition.x.sub(anchor.x), 0, T.cameraPosition.z.sub(anchor.z)));
  const right = T.vec3(toCam.z, 0, toCam.x.negate());
  const corner = T.attribute("position", "vec3").xy; // ±0.5
  const half = width.mul(0.5);
  const baseOffset = half.mul(BASE_V);
  const world = anchor
    .add(right.mul(corner.x.mul(width)))
    .add(T.vec3(0, corner.y.add(0.5).mul(half).sub(baseOffset), 0));
  const sprite = iB.x;
  const flip = iB.y;
  const cuv = T.uv();
  const cellUv = T.vec2(T.mix(cuv.x, T.float(1).sub(cuv.x), T.step(flip, 0)), cuv.y);
  const cell = T.vec2(T.mod(sprite, COLS), T.floor(sprite.div(COLS)));
  const auv = cellUv.add(cell).div(T.vec2(COLS, ROWS));
  const tex = T.texture(atlas, auv);
  const sx = tex.r.mul(2).sub(1).mul(flip);
  const sy = tex.g.mul(2).sub(1);
  const sz = T.sqrt(T.max(T.float(1).sub(sx.mul(sx)).sub(sy.mul(sy)), 0.02));
  const vRight = T.varying(right);
  const vToCam = T.varying(toCam);
  const nW = T.normalize(vRight.mul(sx).add(T.vec3(0, 1, 0).mul(sy)).add(vToCam.mul(sz)));
  const h = T.clamp(T.varying(cuv.y).sub(BASE_V).div(0.85), 0, 1);

  let cloud: THREE.NodeMaterial;
  if (s.painterly) {
    const m = new THREE.MeshBasicNodeMaterial();
    const ndl = T.dot(nW, u.sunDir);
    const crev = tex.b;
    const l = ndl.mul(0.75).add(h.mul(0.45)).sub(crev.mul(0.3)).add(0.05);
    const light = T.smoothstep(-0.3, 0.3, l).mul(0.6).add(T.smoothstep(0.3, 0.72, l).mul(0.4));
    const lit = c3(recipe.cloudLit).mul(u.sun);
    const shade = T.mix(c3(recipe.cloudShade), u.skyMid, 0.22);
    let col = T.mix(shade, lit, light);
    // Crevices sink a little deeper into the shade colour.
    col = T.mix(col, shade.mul(0.9), crev.mul(0.2).mul(T.float(1).sub(light.mul(0.5))));
    // Aerial haze: the lower parts of distant clouds pale toward the horizon.
    const pW = T.positionWorld;
    const elev = T.normalize(pW.sub(T.cameraPosition)).y;
    col = T.mix(col, u.skyHorizon, T.smoothstep(0.16, 0.0, elev).mul(0.5));
    m.colorNode = col;
    cloud = m;
  } else {
    // The control's clouds are flat cards, as the gate's pre-registration describes them:
    // the same silhouettes on a standard material, with the card's own normal facing the
    // camera and none of the sculpted puff normals.
    const st = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
    st.colorNode = c3(recipe.cloudLit);
    st.normalNode = T.vec3(0, 0, 1);
    cloud = st;
  }
  cloud.positionNode = world;
  cloud.opacityNode = tex.a;
  cloud.transparent = true;
  cloud.depthWrite = false;
  cloud.side = THREE.DoubleSide;
  cloud.fog = false;
  return { dome, domeGeo, cloud };
}

export type SkyKit = ReturnType<typeof createSkyKit>;

/** One world's sky: its own scene, the kit's dome, and its clouds laid out from its seed. */
export function createSky(kit: SkyKit, rng: Rng, deps: SkyDeps) {
  const scene = new THREE.Scene();
  scene.name = "sky";
  const domeMesh = new THREE.Mesh(kit.domeGeo, kit.dome);
  domeMesh.frustumCulled = false;
  domeMesh.renderOrder = 0;
  domeMesh.name = "dome";
  scene.add(domeMesh);

  const clouds = layoutClouds(rng.fork("clouds"), deps.heroAz, deps.canopyAz);
  const A = new Float32Array(clouds.length * 4);
  const B = new Float32Array(clouds.length * 4);
  clouds.forEach((c, i) => {
    A.set([Math.cos(c.az) * c.dist, c.base, Math.sin(c.az) * c.dist, c.width], i * 4);
    B.set([c.sprite, c.flip, 0, 0], i * 4);
  });
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.setAttribute("iA", new THREE.InstancedBufferAttribute(A, 4));
  geo.setAttribute("iB", new THREE.InstancedBufferAttribute(B, 4));
  const cloudMesh = new THREE.Mesh(geo, kit.cloud);
  (cloudMesh as unknown as { count: number }).count = clouds.length;
  cloudMesh.frustumCulled = false;
  cloudMesh.renderOrder = 1;
  cloudMesh.name = "clouds";
  scene.add(cloudMesh);

  return { scene, dome: domeMesh, clouds: cloudMesh, count: clouds.length };
}
