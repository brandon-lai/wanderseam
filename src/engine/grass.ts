import * as THREE from "three/webgpu";
import { T, type N, type Shared, driftTint, makeSurface } from "./paint";
import type { GroundShadow } from "./shadow";
import type { WorldMaps } from "./terrain";
import { BLUE_N } from "./textures";

// Tall grass as camera-centred rings of painted tuft cards. Ring k has cells of
// c0·2^k metres on a G×G grid around the camera, so tufts keep a near-constant size on
// screen from the near field to the horizon; neighbouring rings cross-fade by dropping
// tufts at random rather than by shrinking all of them. Every tuft is a pure function of
// its world cell, so nothing swims as the camera moves. One vertex shader serves both
// backends. The generator's flora map decides where it grows and how tall: lush hollows,
// thin dry rises, a worn line along the path, and nothing past the edge of the painting.

const G = 128;
const RINGS = 6;
const C0 = 0.25;

export type GrassDeps = {
  atlas: THREE.Texture;
  maps: WorldMaps;
  groundShadow: GroundShadow;
  /** Sun visibility on the ground from the moving shadow map (sunshadow.ts). */
  sunGround?: (xz: N) => N;
  /** The tree's xz: grass is short in the shade under it, so the roots and the rucksack show. */
  /** A vec2 uniform, set to each world's tree before it draws. */
  tree: N;
  /** Blue-noise thresholds (textures.blueNoise): which cells keep a tuft where the grass thins. */
  blue: THREE.Texture;
  /** The planted hole (?hole=x,z,r): no tufts inside it. */
  hole?: [number, number, number] | null;
};

/** A uint seed from an integer cell and a salt, then PCG-hashed to [0, 1). */
function rand(cell: N, salt: number): N {
  const sx = T.uint(T.int(cell.x).add(40000));
  const sy = T.uint(T.int(cell.y).add(40000));
  return T.hash(sx.mul(T.uint(92821)).bitXor(sy.mul(T.uint(68917))).add(T.uint(salt)));
}

export function createGrass(s: Shared, deps: GrassDeps) {
  const { recipe, u } = s;
  const c3 = (rgb: number[]) => T.vec3(rgb[0], rgb[1], rgb[2]);
  const geometry = new THREE.PlaneGeometry(1, 1, 1, 3);

  const fid = T.float(T.instanceIndex);
  const per = G * G;
  const ring = T.floor(fid.div(per));
  const local = fid.sub(ring.mul(per));
  const gi = T.mod(local, G);
  const gj = T.floor(local.div(G));
  const cellSize = T.float(C0).mul(T.exp2(ring));
  const cam = T.cameraPosition.xz;
  const baseCell = T.floor(cam.div(cellSize));
  const cell = baseCell.add(T.vec2(gi, gj)).sub(G / 2);
  const salt = ring.mul(7);
  const r1 = rand(cell.add(T.vec2(salt, 0)), 11);
  const r2 = rand(cell.add(T.vec2(salt, 0)), 23);
  const r3 = rand(cell.add(T.vec2(salt, 0)), 37);
  // Where the grass thins, a cell keeps its tuft when its blue-noise threshold is under the
  // flora weight, so the survivors spread evenly instead of clumping like white noise.
  const thin = T.textureLevel(deps.blue, cell.add(T.vec2(salt.add(5), 17)).add(0.5).div(BLUE_N), 0).r.mul(255 / 256).add(0.5 / 256);
  const r4 = rand(cell.add(T.vec2(salt, 0)), 51);
  const r5 = rand(cell.add(T.vec2(salt, 0)), 73);
  const r6 = rand(cell.add(T.vec2(salt, 0)), 89);
  const root2 = cell.add(T.vec2(r1, r2)).mul(cellSize);

  // Which distance band this ring owns, with a dithered cross-fade at both ends.
  const d = T.length(root2.sub(cam));
  const outer = cellSize.mul(G / 2 - 2);
  const inner = cellSize.mul(G / 4 - 2);
  const fadeOut = T.float(1).sub(T.smoothstep(outer.mul(0.78), outer, d));
  const fadeIn = T.select(ring.lessThan(0.5), T.float(1), T.smoothstep(inner.mul(0.78), inner, d));
  // The flora map: G is how lush the grass is (0 on the worn path and past the painted
  // edge), B the distance to the path over 8 m, A how dry the ground is.
  const fl = T.textureLevel(deps.maps.flora, deps.maps.floraUv(root2), 0);
  const lush = fl.g;
  const pathD = fl.b.mul(8);
  const holed = deps.hole ? T.step(deps.hole[2], T.length(root2.sub(T.vec2(deps.hole[0], deps.hole[1])))) : T.float(1);
  const weight = fadeOut.mul(fadeIn).mul(T.smoothstep(0.08, 0.7, lush)).mul(holed);
  const keep = T.smoothstep(thin, thin.add(0.15), weight);

  const hs = T.textureLevel(deps.maps.near, deps.maps.nearUv(root2), 0);
  const ground = hs.r;
  // Clumps: tufts within about a metre and a half share a tone shift, and about one clump
  // in six is drier toward its tips, so the meadow reads as clumps of grass, not a pile.
  const clumpCell = T.floor(root2.div(1.4));
  const c1 = rand(clumpCell, 97);
  const c2 = rand(clumpCell, 131);
  const tone = T.clamp(hs.a.add(r4.sub(0.5).mul(0.2)).add(c1.sub(0.5).mul(0.34)), 0, 1);
  const dry = T.max(T.smoothstep(0.8, 0.95, c2).mul(0.6), T.smoothstep(0.35, 0.95, fl.a).mul(0.4));

  const corner = T.attribute("position", "vec3").xy; // x in ±0.5, y in ±0.5
  const cy = corner.y.add(0.5);
  const width = cellSize.mul(1.55).mul(T.mix(0.8, 1.25, r2));
  const underTree = T.smoothstep(2.5, 6.5, T.length(root2.sub(deps.tree)));
  const verge = T.mix(0.4, 1, T.smoothstep(0.6, 2.4, pathD));
  const height = T.mix(0.42, 0.95, r5)
    .mul(T.float(1).add(ring.mul(0.12)))
    .mul(T.mix(0.35, 1, underTree))
    .mul(T.mix(0.55, 1.12, lush))
    .mul(verge);
  // Face the camera around the vertical axis, with a little random yaw.
  const toCam = T.normalize(cam.sub(root2));
  const yaw = r1.sub(0.5).mul(0.9);
  const side = T.vec2(toCam.y.negate(), toCam.x);
  const sideR = T.vec2(
    side.x.mul(T.cos(yaw)).sub(side.y.mul(T.sin(yaw))),
    side.x.mul(T.sin(yaw)).add(side.y.mul(T.cos(yaw))),
  );
  // Wind: a slow travelling swell plus a faster flutter, bending the tips most.
  const phase = root2.x.mul(0.21).add(root2.y.mul(0.13));
  const sway = T.sin(u.time.mul(1.3).add(phase))
    .mul(0.7)
    .add(T.sin(u.time.mul(3.1).add(phase.mul(2.7)).add(r4.mul(6.28))).mul(0.3))
    .mul(u.wind);
  const lean = T.vec2(0.8, 0.35).mul(sway.mul(0.18).add(r3.sub(0.5).mul(0.25))).mul(height);
  const bend = cy.mul(cy);
  const offX = sideR.x.mul(corner.x).mul(width).add(lean.x.mul(bend));
  const offZ = sideR.y.mul(corner.x).mul(width).add(lean.y.mul(bend));
  const y = ground.add(cy.mul(height).mul(keep)).sub(0.05);
  const world = T.vec3(root2.x.add(offX.mul(keep)), y, root2.y.add(offZ.mul(keep)));

  // Shading data per vertex: sun visibility at the point where this vertex's sun ray
  // meets the ground, meadow tone, height along the blade.
  const above = cy.mul(height);
  const shadowP = T.vec2(world.x, world.z).sub(T.vec2(u.sunDir.x, u.sunDir.z).mul(above.div(u.sunDir.y)));
  const vis = deps.groundShadow.vis(shadowP).mul(deps.sunGround ? deps.sunGround(shadowP) : 1);
  const vVis = T.varying(vis);
  const vTone = T.varying(tone);
  const vVariant = T.varying(T.floor(r4.mul(3.999)));
  const vDry = T.varying(dry);
  // Wildflower drifts beyond the flower sprites' reach ride on the grass tips as the
  // drift's colour, so a flowery stretch still reads as one from across the meadow. A tuft
  // flowers or doesn't (more of them the denser the drift), so far off a drift is a
  // speckle of dabs in its colour, the way a painter puts it down, not a pale wash.
  const flowering = T.step(r6, fl.r.mul(0.8));
  const vBloom = T.varying(flowering.mul(T.smoothstep(12, 40, d)).mul(0.85));
  // Far tufts are a few pixels and sample a coarse mip of the atlas, where "along" averages
  // to about a half, so a tips-only tint would vanish exactly where it's needed. Past about
  // 60 m the whole tuft takes the drift's colour.
  const vFar = T.varying(T.smoothstep(40, 90, d));
  const vTint = T.varying(driftTint(s, root2, true));

  const cellUv = T.vec2(T.mod(vVariant, 2), T.floor(vVariant.div(2)));
  const tex = T.texture(deps.atlas, T.uv().add(cellUv).mul(0.5));
  const along = tex.g; // 0 root .. 1 tip
  const bladeTone = tex.r;
  const t = T.clamp(vTone.mul(0.7).add(bladeTone.mul(0.3)), 0, 1);
  // Meadow tone ramp: cool blue-green patches, sap greens, and pale sunlit swaths.
  const litBody = T.mix(
    T.mix(c3(recipe.grassCool), c3(recipe.grassLit[1]), T.smoothstep(0.05, 0.4, t)),
    T.mix(c3(recipe.grassLit[0]), c3(recipe.grassLit[2]), T.smoothstep(0.72, 0.95, t)),
    T.smoothstep(0.38, 0.72, t),
  );
  const body = T.mix(
    T.mix(litBody, c3(recipe.grassDry), vDry.mul(T.smoothstep(0.25, 0.9, along))),
    vTint,
    vBloom.mul(T.mix(T.smoothstep(0.35, 0.95, along), 1, vFar)),
  );
  const lit = T.mix(T.mix(c3(recipe.grassDeep[2]), body, T.smoothstep(0.0, 0.55, along)), c3(recipe.grassTip), T.smoothstep(0.7, 1.0, along).mul(0.45));
  // In shade a painter keeps the meadow's strokes: the clump tones, dry tips and blooms
  // come through cooled and darkened, the roots go deep and the upper blades catch the
  // sky, so the tree's big shadow (and a cloud's) reads as shaded grass, not a flat slab.
  const shadeBody = T.mix(T.mix(c3(recipe.grassDeep[1]), c3(recipe.grassDeep[0]), t), body, 0.55);
  // The roots only a little deeper than the body: where one tuft's roots cross the next
  // tuft's blades, a near-black root band read as a dark dash.
  const shade = T.mix(
    T.mix(T.mix(c3(recipe.grassDeep[1]), shadeBody, 0.4), shadeBody, T.smoothstep(0.0, 0.5, along)),
    T.mix(c3(recipe.grassCool), c3(recipe.grassTip), 0.35),
    T.smoothstep(0.45, 1, along).mul(0.6),
  );
  const n = T.normalize(T.vec3(0, 1, 0).add(T.vec3(u.sunDir.x, 0, u.sunDir.z).mul(T.float(0.6).sub(along.mul(0.4)))));
  const material = makeSurface(s, {
    name: "grass",
    position: world,
    lit,
    shade,
    base: litBody,
    n,
    plainNormal: true,
    vis: vVis,
    castEdge: true,
    ao: T.mix(T.float(0.7), T.float(1), along),
    translucency: T.float(0.45).mul(along),
    opacity: tex.a,
    side: THREE.DoubleSide,
    // The tips keep a little of their edge, so the meadow's top reads as blades, not a blur.
    detail: T.smoothstep(0.55, 1, along).mul(0.45),
  });

  const mesh = new THREE.Mesh(geometry, material);
  (mesh as unknown as { count: number }).count = G * G * RINGS;
  mesh.frustumCulled = false;
  mesh.name = "grass";
  return { mesh, material, tufts: G * G * RINGS };
}
