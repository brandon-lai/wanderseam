import * as THREE from "three/webgpu";
import type { Layout } from "./layout";
import type { Rng } from "../world/rng";
import { T, type Shared, makeSurface } from "./paint";

// Distant woods: copses and hedgerows on the far hills, each tree mass one painted card
// facing the camera and lit as a soft sphere, so every mass has a sunlit cap and a shaded
// side. Spacing grows with distance so a mass keeps a similar size on screen. The meadow
// itself stays empty: its one tree is the subject.

const R0 = 330;
const R1 = 1600;

export function createWoods(layout: Layout, s: Shared, rng: Rng, deps: { leafAtlas: THREE.Texture }) {
  const { recipe, u } = s;
  const out: number[] = [];
  let r = R0;
  while (r < R1) {
    const ds = Math.max(8, 0.012 * r);
    const n = Math.floor((2 * Math.PI * r) / ds);
    const a0 = rng.next() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const a = a0 + ((i + rng.range(-0.4, 0.4)) * 2 * Math.PI) / n;
      const rr = r + rng.range(-0.45, 0.45) * ds;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      const w = layout.woods(x, z);
      if (w <= 0 || rng.next() > w) continue;
      const size = ds * rng.range(0.6, 0.9);
      out.push(x, layout.height(x, z) + size * 0.35, z, size, rng.next(), rng.int(0, 3), 0, 0);
    }
    r += ds;
  }
  const count = out.length / 8;
  const a = new Float32Array(count * 4);
  const b = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < 4; j++) {
      a[i * 4 + j] = out[i * 8 + j];
      b[i * 4 + j] = out[i * 8 + 4 + j];
    }
  }
  const iA = T.instancedBufferAttribute(new THREE.InstancedBufferAttribute(a, 4));
  const iB = T.instancedBufferAttribute(new THREE.InstancedBufferAttribute(b, 4));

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
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  (mesh as unknown as { count: number }).count = count;
  mesh.frustumCulled = false;
  mesh.name = "woods";
  return { mesh, count };
}
