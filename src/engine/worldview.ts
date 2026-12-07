import * as THREE from "three/webgpu";
import { createGround } from "../world/client";
import { lookAt, type Look, type Recipe } from "../world/recipe";
import { createRng } from "../world/rng";
import type { World } from "../world/types";
import { T, type Shared } from "./paint";
import { createMapTextures, createTerrain, createTerrainKit, createWorldMaps, type MapTextures, type TerrainKit, type WorldMaps } from "./terrain";
import { createShadowBaker, groundShadowNodes, type BakedShadow, type GroundShadow } from "./shadow";
import { createSunShadow, type SunShadow } from "./sunshadow";
import { createTree, createTreeKit, type TreeKit } from "./tree";
import { treeOccluders, type WorldParts } from "./bake";
import { createProps, createPropsKit, type PropsKit } from "./props";
import { createWoods, createWoodsMaterial } from "./woods";
import { createGrass } from "./grass";
import { createFlowers } from "./flowers";
import { createSky, createSkyKit, type SkyKit } from "./sky";

// Every world is drawn with one set of compiled materials, the kit, built for the session
// from the first world. What differs between worlds (the land's grids, the ground shadow,
// the sun, the tree's place, the edge's wobble) is in textures and uniforms the kit's
// materials read, bound to a world by its view's bind() before that world draws; the rest
// (the tree's cards, the rocks, the clouds, the woods) rides in each world's own geometry.
// So building a world compiles nothing (three caches a pipeline per material and geometry
// layout), and the render objects a world makes while it is seen through a rift are the
// ones it draws with once crossed into.

const DEG = Math.PI / 180;

export type KitTextures = {
  grass: THREE.Texture;
  leaf: THREE.Texture;
  flower: THREE.Texture;
  strokes: THREE.Texture;
  weave: THREE.Texture;
  noise: THREE.Texture;
  blue: THREE.Texture;
};

export type KitOpts = {
  painterly: boolean;
  webgpu: boolean;
  /** ?hole=x,z,r, the Phase 1 gate's planted hole. */
  hole: [number, number, number] | null;
  /** Flowers drawn at all (?flowers=0 and ?flora=0 leave them out). */
  flowers: boolean;
  cloudAtlas: THREE.DataTexture;
};

/** A world's data on the GPU that the kit's first world is built from, before the kit. */
export type WorldGpu = {
  mapTex: MapTextures;
  baked: BakedShadow;
  occ: ReturnType<typeof treeOccluders>;
};

export type Kit = {
  /** The world the slots and uniforms point at now (its bind()), or null after a bake or a
   *  world's build has pointed them elsewhere. */
  bound: object | null;
  /** A uuid per drawing role (grass, woods, leaves, clouds) that every world's mesh of the
   *  role takes: three keys a non-instanced mesh drawn with `count` > 1 by its uuid, so
   *  without it each world would build its own shader for the same material. */
  uuids: Record<string, string>;
  s: Shared;
  tex: KitTextures;
  opts: KitOpts;
  maps: WorldMaps;
  groundShadow: GroundShadow;
  baker: ReturnType<typeof createShadowBaker>;
  sunShadow: SunShadow | null;
  terrain: TerrainKit;
  tree: TreeKit;
  props: PropsKit;
  woods: THREE.Material;
  grass: ReturnType<typeof createGrass>;
  flowers: ReturnType<typeof createFlowers> | null;
  sky: SkyKit;
  treeXZ: { value: THREE.Vector2 };
};

export type BuildSteps = {
  /** Awaited inside long pieces (the props); yields once the current task has run long. */
  slice: () => Promise<void>;
  /** Awaited between pieces. */
  breathe: () => Promise<void>;
  /** Names the piece just done, for the handover report. */
  lap: (name: string) => void;
  /** Puts a map on the GPU now, a frame's share at a time, rather than all at once in the
   *  first draw that reads it (main.ts uploads it in bands of rows). */
  upload?: (t: THREE.DataTexture) => Promise<void>;
};

/**
 * The kit, from the first world: its maps and ground-shadow bake are made first, since
 * the kit's slots start out pointing at them. Returns them with the kit for its build.
 */
export async function createKit(
  renderer: THREE.WebGPURenderer,
  s: Shared,
  world: World,
  tex: KitTextures,
  opts: KitOpts,
  recipe: Recipe,
  steps: BuildSteps,
): Promise<{ kit: Kit; gpu: WorldGpu }> {
  const { lap, breathe } = steps;
  const mapTex = createMapTextures(world);
  const maps = createWorldMaps(mapTex);
  lap("maps");
  // Shadows: the still tree's dappled shadow is baked once on the ground around it
  // (shadow.ts); everything else casts into the sun shadow map, which follows the figure
  // and is redrawn every frame (sunshadow.ts). The plain control keeps three's stock
  // unshadowed lighting.
  const occ = treeOccluders(world.tree);
  const baker = createShadowBaker(renderer, maps.nearHeight);
  const b = world.tree.base;
  const baked = baker.bake(occ, s.sunDir, [b[0], b[2]]);
  const groundShadow = groundShadowNodes(baked);
  lap("shadow:bake");
  await breathe();
  const sunShadow = opts.painterly ? createSunShadow(renderer, s.sunDir, { heightAt: maps.height }) : null;
  const sunAt = sunShadow?.at;
  const sunGround = sunShadow?.ground;
  lap("shadow:sun");
  await breathe();
  const treeXZ = T.uniform(new THREE.Vector2(b[0], b[2]));
  const floraDeps = {
    maps,
    groundShadow,
    sunGround,
    blue: tex.blue,
    tree: treeXZ,
    hole: opts.hole,
  };
  const terrain = createTerrainKit(maps, s, {
    strokes: tex.strokes,
    weave: tex.weave,
    groundShadow,
    sunGround,
    pathWear: recipe.path?.wear ?? 0,
    pathWidth: recipe.path?.width ?? 0,
    hole: opts.hole,
  });
  const tree = createTreeKit(s, {
    leafAtlas: tex.leaf,
    strokes: tex.strokes,
    weave: tex.weave,
    sunAt,
  });
  const props = createPropsKit(s, { strokes: tex.strokes, sunAt });
  const woods = createWoodsMaterial(s, { leafAtlas: tex.leaf });
  lap("kit:solid");
  await breathe();
  const grass = createGrass(s, { atlas: tex.grass, ...floraDeps });
  const flowers = opts.flowers ? createFlowers(s, { atlas: tex.flower, noise: tex.noise, ...floraDeps }, { webgpu: opts.webgpu }) : null;
  const sky = createSkyKit(s, { strokes: tex.strokes, atlas: opts.cloudAtlas });
  lap("kit:meadow+sky");
  await breathe();
  const kit: Kit = {
    bound: null,
    uuids: {},
    s,
    tex,
    opts,
    maps,
    groundShadow,
    baker,
    sunShadow,
    terrain,
    tree,
    props,
    woods,
    grass,
    flowers,
    sky,
    treeXZ,
  };
  return { kit, gpu: { mapTex, baked, occ } };
}

export type WorldView = Awaited<ReturnType<typeof buildWorldView>>;

/**
 * One world, drawn with the kit: its ground, tree, props, woods, meadow and sky in a scene
 * of its own. `gpu` is the world's maps and bake when already made (the first world's are,
 * for the kit); otherwise they are made here. `slice` is awaited between pieces of the
 * build so the page keeps its frames (main.ts budgets it), and `lap` names each piece
 * for the handover report.
 */
export async function buildWorldView(kit: Kit, world: World, recipe: Recipe, opts: BuildSteps & { gpu?: WorldGpu; parts: WorldParts }) {
  const { slice, breathe, lap } = opts;
  const look: Look = lookAt(recipe, world.hour, world.accentColor);
  const sunDir = new THREE.Vector3(...look.sunDir).normalize();
  // The world's own reading of the shared painter: its palette and sun, for the parts of
  // the build that bake them into geometry (the leaf and stone visibility, the pack's colour).
  const sw: Shared = { ...kit.s, recipe: look, sunDir };
  const rng = createRng(world.seed).fork("scene");
  const ground = createGround(world, opts.parts.blocks.bounds);
  lap("ground");
  await breathe();
  let gpu = opts.gpu;
  if (!gpu) {
    const mapTex = createMapTextures(world);
    lap("maps");
    await breathe();
    if (opts.upload)
      for (const t of [mapTex.near, mapTex.far, mapTex.flora]) {
        await opts.upload(t);
        lap(`upload:${t.name}`);
        await breathe();
      }
    // The bake reads the land through the maps' slots.
    kit.maps.bind(mapTex);
    kit.bound = null;
    const occ = treeOccluders(world.tree);
    const b = world.tree.base;
    gpu = { mapTex, occ, baked: kit.baker.bake(occ, sunDir, [b[0], b[2]]) };
    lap("maps+bake");
    await breathe();
  }
  const { mapTex, baked, occ } = gpu;
  const { parts } = opts;
  const treeBase = world.tree.base;
  const cloudOffset = new THREE.Vector2();

  const scene = new THREE.Scene();
  scene.name = "world";
  const terrain = createTerrain(world, kit.terrain);
  lap("terrain");
  await breathe();
  const tree = createTree(parts.tree, kit.tree);
  lap("tree");
  await breathe();
  const props = await createProps(parts.props, kit.props, slice);
  if (kit.sunShadow)
    for (const m of props.casters) {
      kit.sunShadow.cast(m);
      await slice();
    }
  lap("props");
  await breathe();
  const woods = createWoods(world, kit.woods);
  const grass = new THREE.Mesh(kit.grass.mesh.geometry, kit.grass.material);
  (grass as unknown as { count: number }).count = kit.grass.tufts;
  grass.frustumCulled = false;
  grass.name = "grass";
  const flowers = kit.flowers?.view(parts.blocks) ?? null;
  lap("woods+meadow");
  await breathe();
  scene.add(terrain.mesh, tree.group, props.group, woods.mesh, grass);
  if (flowers) scene.add(flowers.mesh);
  const eye = world.arrival.camera.eye;
  const sky = createSky(kit.sky, rng.fork("sky"), {
    heroAz: Math.atan2(world.arrival.camera.target[2] - eye[2], world.arrival.camera.target[0] - eye[0]) + 17 * DEG,
    canopyAz: Math.atan2(world.tree.canopyCenter[2] - eye[2], world.tree.canopyCenter[0] - eye[0]),
  });
  lap("sky");
  const role = (o: THREE.Object3D, name: string) => (o.uuid = kit.uuids[name] ??= THREE.MathUtils.generateUUID());
  role(grass, "grass");
  role(woods.mesh, "woods");
  role(tree.leaves, "leaves");
  role(sky.clouds, "clouds");
  if (flowers) role(flowers.mesh, "flowers");

  /** Points the kit's slots and uniforms at this world; call before anything of it draws. */
  const me = {};
  const bind = () => {
    kit.s.u.cloudOffset.value.copy(cloudOffset);
    if (kit.bound === me) return;
    kit.bound = me;
    kit.maps.bind(mapTex);
    kit.groundShadow.bind(baked);
    kit.terrain.bind(world);
    kit.tree.bind(world.tree);
    kit.treeXZ.value.set(treeBase[0], treeBase[2]);
    kit.s.sunDir.copy(sunDir);
    kit.sunShadow?.setSun(sunDir);
  };
  /** Per-camera work before this world draws for that camera (after bind()). */
  const update = (camera: THREE.PerspectiveCamera) => {
    terrain.update(camera);
    flowers?.update(camera);
    props.update(camera);
  };
  const dispose = () => {
    // Each object's render objects (their bindings and uniform buffers) go with it: the
    // kit's materials are never disposed, so only the object's own dispose event frees them.
    const objects: THREE.Object3D[] = [];
    scene.traverse((o) => void objects.push(o));
    sky.scene.traverse((o) => void objects.push(o));
    for (const o of objects) o.dispatchEvent({ type: "dispose" } as never);
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      // The kit's shared geometry (the clipmap's grids, the grass and flower patches and
      // the sky's dome) stays; the world's own goes.
      if (m.geometry && !kitGeometry(kit).has(m.geometry)) m.geometry.dispose();
    });
    // An instanced mesh's instance attributes aren't its geometry's: freed on their own.
    const own = new Set<THREE.BufferAttribute>();
    for (const o of objects) {
      const im = o as THREE.InstancedMesh;
      if (!im.isInstancedMesh || kitGeometry(kit).has(im.geometry)) continue;
      own.add(im.instanceMatrix);
      if (im.instanceColor) own.add(im.instanceColor);
    }
    for (const a of own) (a as THREE.BufferAttribute & { dispose?: () => void }).dispose?.();
    sky.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && m.geometry !== kit.sky.domeGeo) m.geometry.dispose();
    });
    mapTex.dispose();
    baked.dispose();
    // Nothing shared may be left holding the world through its parent.
    scene.clear();
    sky.scene.clear();
  };
  return {
    world,
    look,
    sunDir,
    sw,
    ground,
    mapTex,
    baked,
    occ,
    cloudOffset,
    scene,
    terrain,
    tree,
    props,
    woods,
    grass,
    flowers,
    sky,
    bind,
    update,
    dispose,
  };
}

const kitGeos = new WeakMap<Kit, Set<THREE.BufferGeometry>>();
function kitGeometry(kit: Kit) {
  let set = kitGeos.get(kit);
  if (!set) {
    set = new Set<THREE.BufferGeometry>([...kit.terrain.geometries, kit.grass.mesh.geometry, kit.sky.domeGeo]);
    if (kit.flowers) set.add(kit.flowers.geometry);
    kitGeos.set(kit, set);
  }
  return set;
}
