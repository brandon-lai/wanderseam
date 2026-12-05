import * as THREE from "three/webgpu";
import type { Rng } from "../rng";
import { T, type Shared, bands } from "./paint";

// The sky: a painted gradient dome with a few long horizontal brush sweeps and a soft
// glow around the sun, and sculpted cumulus built from puff cards. Each puff is a sphere
// impostor: its normal comes from the card's own coordinates, so the sun lights cream
// tops and leaves lavender-blue undersides in the same three soft bands as the land, and
// every cloud is cut flat along its base. The clouds turn slowly around the world.

export const SKY_RADIUS = 8000;
const DRIFT = 0.0011; // radians per second around the world's vertical axis

export type SkyDeps = { strokes: THREE.Texture };

type Puff = { c: [number, number, number]; r: number; base: number; top: number; seed: number };

function buildClouds(rng: Rng): Puff[] {
  const puffs: Puff[] = [];
  const clusters = 13;
  for (let k = 0; k < clusters; k++) {
    const az = ((k + rng.range(0.15, 0.85)) / clusters) * Math.PI * 2;
    const dist = rng.range(2800, 5600);
    const base = rng.range(520, 1250) * (dist / 4200);
    const width = rng.range(520, 1250) * (dist / 4200);
    const towers = rng.next() < 0.45 ? 2 : 1;
    const cx = Math.cos(az) * dist;
    const cz = Math.sin(az) * dist;
    // Tangent and radial directions of this cluster as seen from the middle of the world.
    const tx = -Math.sin(az);
    const tz = Math.cos(az);
    const n = Math.round(rng.range(9, 16));
    let top = base;
    const local: { x: number; y: number; z: number; r: number }[] = [];
    for (let i = 0; i < n; i++) {
      const u = rng.range(-0.5, 0.5);
      const tower = towers === 2 ? Math.max(1 - Math.abs(u - 0.18) * 3, 1 - Math.abs(u + 0.22) * 3.4) : 1 - Math.abs(u) * 2.2;
      const r = width * rng.range(0.13, 0.24) * (0.75 + 0.5 * Math.max(0, tower));
      const y = base + r * 0.35 + Math.max(0, tower) * width * rng.range(0.05, 0.38);
      local.push({ x: u * width, y, z: rng.range(-0.18, 0.18) * width, r });
      top = Math.max(top, y + r);
    }
    const rx = cx / dist;
    const rz = cz / dist;
    for (const p of local) {
      puffs.push({
        c: [cx + tx * p.x + rx * p.z, p.y, cz + tz * p.x + rz * p.z],
        r: p.r,
        base,
        top,
        seed: rng.next() * 100,
      });
    }
  }
  return puffs;
}

export function createSky(s: Shared, rng: Rng, deps: SkyDeps) {
  const { recipe, u } = s;
  const c3 = (rgb: number[]) => T.vec3(rgb[0], rgb[1], rgb[2]);
  const scene = new THREE.Scene();
  scene.name = "sky";

  // Dome
  const domeGeo = new THREE.SphereGeometry(1, 64, 32);
  const dome = new THREE.MeshBasicNodeMaterial();
  dome.positionNode = T.cameraPosition.add(T.positionGeometry.mul(SKY_RADIUS));
  const dir = T.normalize(T.positionWorld.sub(T.cameraPosition));
  const e = dir.y;
  if (s.painterly) {
    const t1 = T.smoothstep(-0.03, 0.3, e);
    const t2 = T.smoothstep(0.18, 0.95, e);
    let col = T.mix(T.mix(u.skyHorizon, u.skyMid, t1), u.skyZenith, t2);
    // Long horizontal brush sweeps converging on the horizon.
    const plane = dir.xz.div(T.max(e, 0.0).add(0.22));
    const sweep = T.texture(deps.strokes, T.vec2(plane.x.mul(0.055), plane.y.mul(0.55)).add(T.vec2(0.31, 0.17))).r.sub(0.5);
    const sweep2 = T.texture(deps.strokes, T.vec2(plane.y.mul(0.04), plane.x.mul(0.4))).r.sub(0.5);
    col = col.mul(T.float(1).add(sweep.mul(0.06)).add(sweep2.mul(0.04)));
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
  const domeMesh = new THREE.Mesh(domeGeo, dome);
  domeMesh.frustumCulled = false;
  domeMesh.renderOrder = 1;
  domeMesh.name = "dome";
  scene.add(domeMesh);

  // Clouds
  const puffs = buildClouds(rng.fork("clouds"));
  const A = new Float32Array(puffs.length * 4);
  const B = new Float32Array(puffs.length * 4);
  puffs.forEach((p, i) => {
    A.set([p.c[0], p.c[1], p.c[2], p.r], i * 4);
    B.set([p.base, p.top, p.seed, 0], i * 4);
  });
  const iA = T.instancedBufferAttribute(new THREE.InstancedBufferAttribute(A, 4));
  const iB = T.instancedBufferAttribute(new THREE.InstancedBufferAttribute(B, 4));
  const ang = u.time.mul(DRIFT);
  const ca = T.cos(ang);
  const sa = T.sin(ang);
  const centre = T.vec3(iA.x.mul(ca).sub(iA.z.mul(sa)), iA.y, iA.x.mul(sa).add(iA.z.mul(ca)));
  const r = iA.w;
  const corner = T.attribute("position", "vec3").xy; // ±0.5
  const q = corner.mul(2.2); // a little margin for the noisy edge
  const world = centre.add(u.camRight.mul(q.x.mul(r))).add(u.camUp.mul(q.y.mul(r)));
  const cloud = new THREE.MeshBasicNodeMaterial();
  cloud.positionNode = world;

  const vQ = T.varying(q);
  const vC = T.varying(centre);
  const vR = T.varying(r);
  const vB = T.varying(iB);
  const d2 = T.dot(vQ, vQ);
  const nz = T.sqrt(T.max(T.float(1).sub(d2), 0));
  // Sphere-impostor normal in world space: card plane plus the view axis.
  const nW = T.normalize(u.camRight.mul(vQ.x).add(u.camUp.mul(vQ.y)).sub(u.camForward.mul(nz)));
  const pW = vC.add(nW.mul(vR));
  const edge = T.mx_noise_float(T.vec3(vQ.mul(2.3), vB.z)).mul(0.16).add(T.mx_noise_float(T.vec3(vQ.mul(6.1), vB.z.add(7))).mul(0.05));
  const inside = T.float(1).sub(T.smoothstep(0.9, 1.0, T.sqrt(d2).sub(edge)));
  const aboveBase = T.smoothstep(0.0, 18.0, pW.y.sub(vB.x));
  cloud.opacityNode = inside.mul(aboveBase);
  cloud.alphaTest = 0.5;
  cloud.alphaToCoverage = true;
  if (s.painterly) {
    const h = T.clamp(pW.y.sub(vB.x).div(T.max(vB.y.sub(vB.x), 1)), 0, 1);
    const ndl = T.dot(nW, u.sunDir).add(T.mx_noise_float(T.vec3(vQ.mul(3.3), vB.z.add(3))).mul(0.18));
    const light = bands(ndl.add(h.mul(0.35)).sub(0.12));
    const lit = c3(recipe.cloudLit).mul(u.sun);
    const shade = T.mix(c3(recipe.cloudShade), u.skyMid, 0.18);
    let col = T.mix(shade, lit, light);
    // The flat base sits in the cloud's own shadow.
    col = T.mix(T.mix(shade, c3(recipe.cloudShade).mul(0.92), 0.5), col, T.smoothstep(0.0, 0.16, h));
    // Distance haze: low clouds near the horizon pale toward the sky.
    const elev = T.normalize(pW.sub(T.cameraPosition)).y;
    col = T.mix(col, u.skyHorizon, T.smoothstep(0.2, 0.02, elev).mul(0.45));
    cloud.colorNode = col;
  } else {
    cloud.colorNode = c3(recipe.cloudLit);
  }
  // Depth of the sphere surface, so puffs intersect as rounded forms.
  const viewZ = T.cameraViewMatrix.mul(T.vec4(pW, 1)).z;
  cloud.depthNode = T.viewZToPerspectiveDepth(viewZ, T.cameraNear, T.cameraFar);
  cloud.side = THREE.DoubleSide;
  cloud.fog = false;
  const cloudMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), cloud);
  (cloudMesh as unknown as { count: number }).count = puffs.length;
  cloudMesh.frustumCulled = false;
  cloudMesh.renderOrder = 0;
  cloudMesh.name = "clouds";
  scene.add(cloudMesh);

  return { scene, dome: domeMesh, clouds: cloudMesh, puffs: puffs.length };
}
