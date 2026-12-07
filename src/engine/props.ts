import * as THREE from "three/webgpu";
import { T, type N, type Shared, makeSurface } from "./paint";
import { pebble, unpackGeo, type PropsData, type StoneInstances } from "./bake";

// The set dressing the generator placed: rocks painted in planes (field stones, the
// boulder, outcrops, cairns, stepping stones), dry-stone walls, the gate and its posts,
// the bench, and the one warm accent, a rucksack set down against a point of interest.
// All modelled here in code from the world's data; the colliders are the same shapes.
//
// Everything is batched into a few meshes per 160 m tile (the wall stones as instances),
// so the main pass and the shadow pass can skip tiles out of view. Cast shadows come from
// the sun shadow map (sunshadow.ts); the tree's dappled shadow is baked near the tree (per
// vertex, or per wall stone), since the tree and these props stand still. The geometry is
// made off the main thread (bake.ts propsData, in the generator's worker); here it is put
// into meshes.

const LOD_NEAR = 30; // metres from the camera to a wall cell's nearest stone within which it draws the fine pebble

/**
 * The rock's paint: warm stone on the planes in light and a cool stone in shade that turns
 * bluer as a plane faces the sky, a value of its own on each plane, broad brush marks
 * across the planes, and moss on the planes that face up.
 */
export type RockDeps = { strokes: THREE.Texture; sunAt?: (p: N, n: N) => N };

export function rockMaterial(s: Shared, deps: RockDeps, name: string, opts: { ao?: N } = {}): THREE.NodeMaterial {
  const { recipe } = s;
  const c3 = (rgb: number[]) => T.vec3(rgb[0], rgb[1], rgb[2]);
  const pw = T.positionWorld;
  const nw = T.normalize(T.normalWorld);
  const w = T.abs(nw);
  const wsum = w.x.add(w.y).add(w.z);
  const tri = T.texture(deps.strokes, pw.zy.div(2.2))
    .r.mul(w.x)
    .add(T.texture(deps.strokes, pw.xz.div(2.2).add(0.31)).r.mul(w.y))
    .add(T.texture(deps.strokes, pw.xy.div(2.2).add(0.67)).r.mul(w.z))
    .div(wsum)
    .sub(0.5);
  const facet = T.attribute("facet", "float");
  // Each plane its own value, and the planes facing the sun lighter even in shade (the sunlit
  // meadow bounces into them): a painter states a rock in planes, never as a smooth dome.
  const sunH = T.normalize(T.vec3(s.u.sunDir.x, 0, s.u.sunDir.z));
  const turn = T.dot(nw, sunH);
  const k = T.float(1).add(facet.mul(0.22)).add(tri.mul(0.3));
  const up = nw.y.mul(0.5).add(0.5);
  const moss = T.smoothstep(0.62, 0.85, nw.y).mul(T.smoothstep(0.42, 0.58, T.texture(deps.strokes, pw.xz.div(3.1)).g));
  const stone = c3(recipe.stone);
  const warm = stone.mul(T.vec3(1.06, 1.0, 0.86));
  // Red-heavy, so that under the recipe's cyan shadow colour the rock lands on a cool
  // blue-grey rather than teal; bluer as the plane turns toward the sky.
  const cool = stone.mul(T.mix(T.vec3(1.16, 0.55, 0.56), T.vec3(0.98, 0.62, 0.8), up));
  const lit = T.mix(warm, c3(recipe.grassLit[1]), moss.mul(0.6)).mul(k);
  // In shade the sides fall below the sky-facing top, so the stone sits down into the
  // shadow with the meadow instead of glowing grey out of it; but only so far: a side
  // stated as one dark slate plane read as a hole at 100 m (the Phase 1 gate). The sides
  // take the sunlit meadow's bounce and keep their planes and strokes.
  const kShade = T.float(1).add(facet.mul(0.3)).add(tri.mul(0.5));
  const bounce = T.smoothstep(0.45, -0.2, nw.y).mul(0.3);
  // The lift: part of the side is the sky's cool light itself, red-heavy like the cool
  // stone so that under the recipe's cyan shadow colour it lands on a blue-grey, not teal.
  const sideCol = T.mix(T.mix(cool, c3(recipe.grassDeep[2]), moss.mul(0.55)), c3(recipe.grassLit[0]).mul(0.8), bounce);
  // With distance the brush merges a wall's stones and gaps into one band, so the band is
  // lifted further, or it reads as a ditch at 50 m and more.
  const far = T.smoothstep(15, 150, T.length(pw.sub(T.cameraPosition)));
  // Red-heavy, as the cool stone is, so under the cyan shadow colour it lands on a grey-green
  // and not on the blue of water.
  const farCol = T.vec3(1.45, 0.88, 0.55);
  const shade = T.mix(T.mix(sideCol, T.vec3(0.95, 0.56, 0.52), 0.38), farCol, far.mul(0.5))
    .mul(kShade)
    .mul(T.float(1).add(turn.mul(0.22)))
    .mul(T.mix(0.8, 1.04, T.smoothstep(-0.15, 0.85, nw.y)));
  return makeSurface(s, {
    name,
    lit,
    shade,
    base: stone,
    n: nw,
    vis: T.attribute("vis", "float").mul(deps.sunAt ? deps.sunAt(pw, nw) : 1),
    ao: opts.ao ?? T.attribute("ao", "float"),
    form: 0.5,
    edgeBreak: tri.mul(0.4),
  });
}

export type PropDeps = RockDeps;

/**
 * The props' shared half, built once for the session: the materials every world's stones,
 * walls, built things and pack draw with. A world's own numbers ride in its geometry.
 */
export function createPropsKit(s: Shared, deps: PropDeps) {
  const stone = rockMaterial(s, deps, "stone");
  const foot = T.attribute("foot", "vec2");
  const wallMat = rockMaterial(s, deps, "wall", {
    ao: T.max(T.clamp(T.positionWorld.y.sub(foot.x).mul(foot.y), 0.3, 1), T.smoothstep(15, 150, T.length(T.positionWorld.sub(T.cameraPosition))).mul(0.85)),
  });
  const castMat = new THREE.MeshBasicNodeMaterial();
  const col = T.attribute("color", "vec3");
  const grain = T.texture(deps.strokes, T.positionWorld.xz.add(T.positionWorld.y).div(1.3)).r.sub(0.5);
  const k = T.float(1).add(grain.mul(0.35));
  const builtMat = makeSurface(s, {
    name: "built",
    lit: col.mul(k),
    shade: col.mul(k).mul(0.92),
    base: col,
    n: T.normalize(T.normalWorld),
    vis: T.attribute("vis", "float").mul(deps.sunAt ? deps.sunAt(T.positionWorld, T.normalize(T.normalWorld)) : 1),
    form: 0.4,
  });
  const packMat = makeSurface(s, {
    name: "pack",
    lit: col,
    shade: col,
    n: T.normalize(T.normalWorld),
    vis: T.attribute("vis", "float").mul(deps.sunAt ? deps.sunAt(T.positionWorld, T.normalize(T.normalWorld)) : 1),
    translucency: T.float(0.25),
    side: THREE.DoubleSide,
  });
  return { stone, wallMat, castMat, builtMat, packMat };
}

export type PropsKit = ReturnType<typeof createPropsKit>;

/** The pebbles every world's wall stones are instances of: the fine one and the coarse one. */
let pebbles: THREE.BufferGeometry[] | null = null;

/** One world's props from its data (bake.ts propsData). `slice` is awaited between pieces of
 *  the assembly, so the page can yield to the browser. */
export async function createProps(data: PropsData, kit: PropsKit, slice: () => Promise<void> = async () => {}) {
  const group = new THREE.Group();
  group.name = "props";
  const casters: THREE.Mesh[] = [];
  const { stone, wallMat, castMat } = kit;
  for (const { key, geo } of data.stones) {
    const mesh = new THREE.Mesh(unpackGeo(geo), stone);
    mesh.name = `stone:${key}`;
    group.add(mesh);
    casters.push(mesh);
    await slice();
  }

  pebbles ??= [pebble(1), pebble(0)];
  /** One set of instances, and a mesh of it per pebble (index 0 the fine one, 1 the coarse). */
  const instances = (set: StoneInstances, lodsWanted: number[], name: string) => {
    const instanceMatrix = new THREE.InstancedBufferAttribute(set.matrices, 16);
    const attrs = {
      facet: new THREE.InstancedBufferAttribute(set.facet, 1),
      foot: new THREE.InstancedBufferAttribute(set.foot, 2),
      vis: new THREE.InstancedBufferAttribute(set.vis, 1),
    };
    return lodsWanted.map((lod) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", pebbles![lod].getAttribute("position"));
      geo.setAttribute("normal", pebbles![lod].getAttribute("normal"));
      for (const [k, a] of Object.entries(attrs)) geo.setAttribute(k, a);
      const mesh = new THREE.InstancedMesh(geo, wallMat, set.n);
      mesh.instanceMatrix = instanceMatrix;
      const [x, y, z, r] = set.spheres[lod];
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, y, z), r);
      mesh.name = `wall:${name}:${lod ? "coarse" : "fine"}`;
      group.add(mesh);
      return mesh;
    });
  };
  // Each 160 m tile draws its stones as one mesh of the coarse pebble while it is all far
  // from the camera. Within LOD_NEAR of it, the tile splits into cells of CAST_CELL metres
  // and each cell draws the fine pebble only while its own nearest stone is within LOD_NEAR.
  // The cells' coarse meshes also cast the walls' shadow, so the shadow pass culls to its
  // window by the cell; a coarse stone sits inside its fine one, so it never shades the
  // stone it stands for.
  type Cell = {
    fine: THREE.InstancedMesh;
    coarse: THREE.InstancedMesh;
    center: THREE.Vector3;
    radius: number;
  };
  const tiles: {
    whole: THREE.InstancedMesh;
    cells: Cell[];
    center: THREE.Vector3;
    radius: number;
  }[] = [];
  for (const { key, whole: wholeSet, cells: cellSets } of data.walls) {
    const [whole] = instances(wholeSet, [1], key);
    const cells: Cell[] = [];
    for (const { key: ck, set } of cellSets) {
      const [fine, coarse] = instances(set, [0, 1], `${key}:${ck}`);
      fine.visible = coarse.visible = false;
      cells.push({
        fine,
        coarse,
        center: fine.boundingSphere!.center.clone(),
        radius: fine.boundingSphere!.radius,
      });
      // The caster: the coarse geometry and instances, on no layer of its own, so only its
      // twin (sunshadow.ts cast()) draws, whichever pebble the cell shows.
      const cast = new THREE.InstancedMesh(coarse.geometry, castMat, set.n);
      cast.instanceMatrix = coarse.instanceMatrix;
      cast.boundingSphere = coarse.boundingSphere!.clone();
      cast.layers.disableAll();
      cast.name = `wall:${key}:${ck}:shadow`;
      group.add(cast);
      casters.push(cast);
    }
    tiles.push({
      whole,
      cells,
      center: whole.boundingSphere!.center.clone(),
      radius: whole.boundingSphere!.radius,
    });
    await slice();
  }
  await slice();
  /** Picks each wall tile's and cell's pebble for the camera. */
  const update = (camera: THREE.Camera) => {
    const p = camera.position;
    for (const t of tiles) {
      const split = p.distanceTo(t.center) - t.radius <= LOD_NEAR;
      t.whole.visible = !split;
      for (const c of t.cells) {
        const near = split && p.distanceTo(c.center) - c.radius <= LOD_NEAR;
        c.fine.visible = near;
        c.coarse.visible = split && !near;
      }
    }
  };

  for (const { key, geo } of data.built) {
    const mesh = new THREE.Mesh(unpackGeo(geo), kit.builtMat);
    mesh.name = `built:${key}`;
    group.add(mesh);
    casters.push(mesh);
    await slice();
  }
  const pack = new THREE.Mesh(unpackGeo(data.pack), kit.packMat);
  pack.name = "pack";
  group.add(pack);
  casters.push(pack);
  return { group, casters, update, stats: data.stats };
}
