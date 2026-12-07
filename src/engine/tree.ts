import * as THREE from "three/webgpu";
import type { Clump, Segment, TreeModel } from "../world/types";
import { T, type N, type Shared, makeSurface } from "./paint";
import { unpackGeo, type TreeData } from "./bake";

// The one huge tree: a short thick trunk that forks into a few limbs, branches out to
// about twenty-five leaf clumps filling a broad dome, and a few thousand painted leaf-dab
// cards. Each card's normal is bent outward from its clump (and a little from the whole
// canopy), so the stepped light turns every clump into one soft painted mass.

export type { Clump, Segment, TreeModel };

export type TreeDeps = {
  leafAtlas: THREE.Texture;
  strokes: THREE.Texture;
  weave: THREE.Texture;
  /** Sun visibility from the moving shadow map at a solid surface point (sunshadow.ts). */
  sunAt?: (p: N, n: N) => N;
};

/**
 * The tree's shared half, built once for the session: the bark and leaf materials every
 * world's tree draws with. A world's own canopy centre is a uniform, set by bind() before
 * that world draws; its cards ride in its own leaf geometry.
 */
export function createTreeKit(s: Shared, deps: TreeDeps) {
  const { recipe } = s;
  const c3 = (rgb: number[]) => T.vec3(rgb[0], rgb[1], rgb[2]);
  const canopy = T.uniform(new THREE.Vector3());
  const bc = T.attribute("barkc", "vec3");
  // Bark: long fissures running along each limb between broad plates, wide enough to
  // survive the brush (about 0.2 m across on the trunk), plus a stroke texture laid along
  // the limb for the paint itself.
  const fissure = T.float(1).sub(T.smoothstep(0.06, 0.22, T.abs(T.mx_noise_float(T.vec3(bc.x.mul(1.8), bc.y.mul(1.8), bc.z.mul(0.3))))));
  const plates = T.mx_noise_float(T.vec3(bc.x.mul(1.1), bc.y.mul(1.1), bc.z.mul(0.25).add(5.3)));
  // Within a few metres one broad plate filled the view and the bark went smooth, so a
  // finer set of fissures (plates about a hand across) comes in near the eye.
  const nearBark = T.smoothstep(5, 1.8, T.length(T.positionWorld.sub(T.cameraPosition)));
  const fine = T.float(1)
    .sub(T.smoothstep(0.03, 0.11, T.abs(T.mx_noise_float(T.vec3(bc.x.mul(6.5), bc.y.mul(6.5), bc.z.mul(1.2).add(11.7))))))
    .mul(nearBark);
  const finePlates = T.mx_noise_float(T.vec3(bc.x.mul(5), bc.y.mul(5), bc.z.mul(1.6).add(2.9))).mul(nearBark);
  // The trunk stands in the canopy's shade, where the stepped light alone would paint it
  // one flat brown: turn it, darker on the side away from the sun and lighter where the
  // sunlit meadow bounces into it, so it reads round.
  const nW = T.normalize(T.normalWorld);
  const turn = T.dot(nW, T.normalize(T.vec3(s.u.sunDir.x, 0, s.u.sunDir.z))).mul(0.5).add(0.5);
  const wuv = T.uv();
  const stroke = T.texture(deps.strokes, T.vec2(wuv.x.mul(0.5), wuv.y.mul(3.2))).r.sub(0.5);
  // Branches buried among the leaves sit in the canopy's own dusk, so they read as dark
  // gaps rather than as warm flecks competing with the one warm accent.
  const deep = T.attribute("deep", "float");
  // The bark's relief and turn belong to the limbs in the open; the buried branches keep
  // the canopy's coloured dusk, never a grey near-black.
  const relief = T.mix(T.float(1).sub(fissure.mul(0.5)).sub(fine.mul(0.38)).add(plates.mul(0.16)).add(finePlates.mul(0.14)).add(stroke.mul(0.3)), T.float(1).add(stroke.mul(0.7)), deep);
  const wk = relief.mul(T.mix(1, 0.5, deep));
  // Lichen: a cool grey-green on the plates of the shaded side.
  const lichen = T.smoothstep(0.3, 0.55, plates).mul(0.16);
  // Sun flecks through the canopy: soft blobs about a hand across where light gets
  // through the leaves onto the shaded trunk and limbs (only where the bark faces the sun).
  const fleck = T.smoothstep(0.63, 0.69, T.texture(deps.weave, T.vec2(wuv.x.mul(0.75), wuv.y.mul(1.7)).add(0.41)).g).mul(
    T.float(1).sub(deep),
  );
  const woodMat = makeSurface(s, {
    name: "wood",
    lit: T.mix(c3(recipe.wood), c3(recipe.leaf[2]), deep.mul(0.5)).mul(wk),
    shade: T.mix(T.mix(c3(recipe.woodShade), c3(recipe.stone).mul(T.vec3(1.1, 0.62, 0.6)), lichen), c3(recipe.leaf[1]), deep.mul(0.6))
      .mul(wk)
      .mul(T.mix(T.mix(0.7, 1.15, turn), T.float(1), deep)),
    base: c3(recipe.wood),
    n: T.normalize(T.normalWorld),
    vis: T.max(T.attribute("vis", "float"), fleck.mul(0.85)).mul(deps.sunAt ? deps.sunAt(T.positionWorld, T.normalize(T.normalWorld)) : 1),
    wrap: 0.25,
    detail: nearBark.mul(0.5),
    // The limb's terminator follows the bark's strokes and plates, so a limb reads as
    // painted wood rather than a lit cylinder.
    edgeBreak: stroke.mul(0.35).add(plates.mul(0.12)).mul(T.float(1).sub(deep)),
  });
  const aC = T.attribute("iCenter", "vec4");
  const aK = T.attribute("iClump", "vec4");
  const aE = T.attribute("iExtra", "vec4");

  const corner = T.attribute("position", "vec3").xy;
  const rot = aK.w;
  const cr = T.cos(rot);
  const sr = T.sin(rot);
  const rc = T.vec2(corner.x.mul(cr).sub(corner.y.mul(sr)), corner.x.mul(sr).add(corner.y.mul(cr)));
  const world = aC.xyz.add(s.u.camRight.mul(rc.x.mul(aC.w))).add(s.u.camUp.mul(rc.y.mul(aC.w)));
  const variant = aE.w;
  const cell = T.vec2(T.mod(variant, 2), T.floor(variant.div(2)));
  const auv = T.uv().add(cell).mul(0.5);
  const tex = T.texture(deps.leafAtlas, auv);
  const pw = T.positionWorld;
  const clumpCenter = T.varying(aK.xyz);
  const bent = T.normalize(T.mix(pw.sub(clumpCenter), pw.sub(canopy), 0.35));
  const tone = T.varying(aE.z).mul(0.6).add(tex.r.mul(0.4));
  const swell = T.float(0.82).add(tex.g.mul(0.3));
  const lit = T.mix(c3(recipe.leafLight), c3(recipe.grassLit[1]), tone).mul(swell);
  const shade = T.mix(c3(recipe.leaf[0]), c3(recipe.leaf[1]), tone).mul(swell);
  const leafMat = makeSurface(s, {
    name: "leaves",
    position: world,
    lit,
    shade,
    base: T.mix(c3(recipe.leaf[0]), c3(recipe.grassLit[1]), T.varying(aE.z)),
    n: bent,
    plainNormal: true,
    vis: T.varying(aE.x),
    ao: T.varying(aE.y),
    translucency: T.float(0.35),
    opacity: tex.a,
    side: THREE.DoubleSide,
  });
  const bind = (model: TreeModel) => canopy.value.set(...model.canopyCenter);
  return { woodMat, leafMat, bind };
}

export type TreeKit = ReturnType<typeof createTreeKit>;

/** One world's tree: its limbs and its leaf cards (bake.ts treeData, made in the worker),
 *  drawn with the kit's materials. */
export function createTree(data: TreeData, kit: TreeKit) {
  const group = new THREE.Group();
  group.name = "tree";

  const wood = new THREE.Mesh(unpackGeo(data.wood), kit.woodMat);
  wood.name = "wood";
  group.add(wood);

  // The cards ride in the geometry as instanced attributes, so every world's leaves share
  // the kit's material.
  const quad = new THREE.PlaneGeometry(1, 1);
  quad.setAttribute("iCenter", new THREE.InstancedBufferAttribute(data.center, 4));
  quad.setAttribute("iClump", new THREE.InstancedBufferAttribute(data.clumpC, 4));
  quad.setAttribute("iExtra", new THREE.InstancedBufferAttribute(data.extra, 4));
  const leaves = new THREE.Mesh(quad, kit.leafMat);
  (leaves as unknown as { count: number }).count = data.cards;
  leaves.frustumCulled = false;
  leaves.name = "leaves";
  group.add(leaves);

  return { group, wood, leaves, cards: data.cards };
}

export type { N };
