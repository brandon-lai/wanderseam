import * as THREE from "three/webgpu";
import type { World } from "../world/types";
import { T, type Shared, makeSurface } from "./paint";

// Distant woods: copses and hedgerows on the far hills of the horizon band, each tree mass
// one painted card facing the camera and lit as a soft sphere, so every mass has a sunlit
// cap and a shaded side. The generator places them (world.woods: x, y, z, size, tone and
// atlas variant per card), spaced wider with distance so a mass keeps a similar size on
// screen. The walkable meadow itself stays open: its one tree is the subject.

/** The woods' shared material, built once for the session; each world's cards ride in its geometry. */
export function createWoodsMaterial(s: Shared, deps: { leafAtlas: THREE.Texture }) {
  const { recipe, u } = s;
  const iA = T.attribute("iA", "vec4");
  const iB = T.attribute("iB", "vec4");

  const corner = T.attribute("position", "vec3").xy; // ±0.5
  const q = corner.mul(2);
  const size = iA.w;
  // A little wider than tall: a crown, not a ball.
  const world = iA.xyz.add(u.camRight.mul(q.x.mul(size))).add(u.camUp.mul(q.y.mul(size).mul(0.78)));
  const vQ = T.varying(q);
  const nz = T.sqrt(T.max(T.float(1).sub(T.dot(vQ, vQ)), 0.05));
  const n = T.normalize(u.camRight.mul(vQ.x).add(u.camUp.mul(vQ.y)).sub(u.camForward.mul(nz)));
  const variant = T.varying(iB.y);
  const cell = T.vec2(T.mod(variant, 2), T.floor(variant.div(2)));
  const tex = T.texture(deps.leafAtlas, T.uv().add(cell).mul(0.5));
  const c3 = (rgb: number[]) => T.vec3(rgb[0], rgb[1], rgb[2]);
  const tone = T.varying(iB.x).mul(0.5).add(tex.r.mul(0.5));
  const lit = T.mix(c3(recipe.leafLight), c3(recipe.grassLit[1]), tone).mul(T.float(0.8).add(tex.g.mul(0.25)));
  const shade = T.mix(c3(recipe.leaf[0]), c3(recipe.leaf[1]), tone);
  const material = makeSurface(s, {
    name: "woods",
    position: world,
    lit,
    shade,
    base: T.mix(c3(recipe.leaf[0]), c3(recipe.leafLight), 0.5),
    n,
    plainNormal: true,
    ao: T.smoothstep(-0.9, 0.4, vQ.y),
    opacity: tex.a,
    side: THREE.DoubleSide,
  });
  return material;
}

export function createWoods(w: World, material: THREE.Material) {
  const src = w.woods;
  const count = src.length / 6;
  const a = new Float32Array(count * 4);
  const b = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    a.set(src.subarray(i * 6, i * 6 + 4), i * 4);
    b[i * 4] = src[i * 6 + 4];
    b[i * 4 + 1] = src[i * 6 + 5];
  }
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.setAttribute("iA", new THREE.InstancedBufferAttribute(a, 4));
  geo.setAttribute("iB", new THREE.InstancedBufferAttribute(b, 4));
  const mesh = new THREE.Mesh(geo, material);
  (mesh as unknown as { count: number }).count = count;
  mesh.frustumCulled = false;
  mesh.name = "woods";
  return { mesh, count };
}
