import * as THREE from "three/webgpu";
import type { Box, Rock, Vec3, World } from "../world/types";
import { createRng, type Rng } from "../world/rng";
import type { Rgb } from "./recipe";
import { T, type N, type Shared, makeSurface } from "./paint";
import { visibilityCPU, type Occluders } from "./shadow";

// The set dressing the generator placed: rocks painted in planes (field stones, the
// boulder, outcrops, cairns, stepping stones), dry-stone walls, the gate and its posts,
// the bench, and the one warm accent, a rucksack set down against a point of interest.
// All modelled here in code from the world's data; the colliders are the same shapes.
//
// Everything is batched into a few meshes per 160 m tile (the wall stones as instances),
// so the main pass and the shadow pass can skip tiles out of view. Cast shadows come from
// the sun shadow map (sunshadow.ts); the tree's dappled shadow is baked near the tree (per
// vertex, or per wall stone), since the tree and these props stand still.

const TILE = 160;
const CAST_CELL = 32; // metres per wall cell (the fine pebble, and the shadow)
const TREE_SHADE = 60; // metres from the trunk within which the tree's shadow is baked
const LOD_NEAR = 30; // metres from the camera to a wall cell's nearest stone within which it draws the fine pebble

type Part = { geo: THREE.BufferGeometry; color: Rgb };

/** Concatenate indexed geometries into one, with a per-vertex colour per part. */
function merge(parts: Part[]): THREE.BufferGeometry {
  let vCount = 0;
  let iCount = 0;
  for (const p of parts) {
    vCount += p.geo.attributes.position.count;
    iCount += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count;
  }
  const pos = new Float32Array(vCount * 3);
  const nrm = new Float32Array(vCount * 3);
  const col = new Float32Array(vCount * 3);
  const idx = new Uint32Array(iCount);
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    const g = p.geo;
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array as Float32Array, vo * 3);
    nrm.set(g.attributes.normal.array as Float32Array, vo * 3);
    for (let i = 0; i < n; i++) col.set(p.color, (vo + i) * 3);
    if (g.index) {
      const a = g.index.array;
      for (let i = 0; i < a.length; i++) idx[io + i] = a[i] + vo;
      io += a.length;
    } else {
      for (let i = 0; i < n; i++) idx[io + i] = vo + i;
      io += n;
    }
    vo += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  out.setAttribute("color", new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

/** A soft box: a sphere pushed toward a cube (a superellipsoid), for padded fabric. */
function softBox(c: Vec3, r: Vec3, square = 0.55, w = 16, h = 12): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, w, h);
  const p = g.attributes.position;
  const f = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), square);
  for (let i = 0; i < p.count; i++) p.setXYZ(i, c[0] + r[0] * f(p.getX(i)), c[1] + r[1] * f(p.getY(i)), c[2] + r[2] * f(p.getZ(i)));
  g.computeVertexNormals();
  return g;
}

/** Per-vertex sun visibility under the tree, baked once; 1 beyond the tree's reach. */
function bakeVis(geo: THREE.BufferGeometry, occ: Occluders, sun: Vec3, tree: Vec3, skipOwn = 0.05) {
  const p = geo.attributes.position;
  const n = geo.attributes.normal;
  const vis = new Float32Array(p.count).fill(1);
  for (let i = 0; i < p.count; i++) {
    const dx = p.getX(i) - tree[0];
    const dz = p.getZ(i) - tree[2];
    if (dx * dx + dz * dz > TREE_SHADE * TREE_SHADE) continue;
    const q: Vec3 = [p.getX(i) + n.getX(i) * skipOwn, p.getY(i) + n.getY(i) * skipOwn, p.getZ(i) + n.getZ(i) * skipOwn];
    vis[i] = visibilityCPU(occ, q, sun);
  }
  geo.setAttribute("vis", new THREE.BufferAttribute(vis, 1));
}

/** Concatenates non-indexed geometries that share the named attributes. */
function concat(geos: THREE.BufferGeometry[], names: string[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const size = geos[0].getAttribute(name).itemSize;
    const total = geos.reduce((t, g) => t + g.getAttribute(name).count, 0);
    const arr = new Float32Array(total * size);
    let o = 0;
    for (const g of geos) {
      const a = g.getAttribute(name).array as Float32Array;
      arr.set(a, o);
      o += a.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  out.computeBoundingSphere();
  return out;
}

/** Group items by the square cell of `size` metres their xz falls in. */
function byCell<V>(items: V[], at: (v: V) => [number, number], size: number): Map<string, V[]> {
  const m = new Map<string, V[]>();
  for (const it of items) {
    const [x, z] = at(it);
    const k = `${Math.floor(x / size)},${Math.floor(z / size)}`;
    const l = m.get(k);
    if (l) l.push(it);
    else m.set(k, [it]);
  }
  return m;
}
const byTile = <V>(items: V[], at: (v: V) => [number, number]) => byCell(items, at, TILE);

/**
 * A rock painted in planes, the way a painter blocks one in: a sphere cut by the
 * generator's planes into broad flat facets. Each plane keeps one flat normal and one value
 * of its own, so it reads as a single stroke of paint, and the narrow facets where two
 * planes meet read as the chamfered edges between strokes.
 */
export function rockGeometry(rock: Rock): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, rock.detail); // non-indexed: one normal per triangle
  const pl = rock.planes;
  const p = geo.attributes.position;
  const owner = new Int16Array(p.count).fill(-1);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let r = 1;
    for (let k = 0; k < pl.length; k += 5) {
      const c = v.x * pl[k] + v.y * pl[k + 1] + v.z * pl[k + 2];
      if (c * r > pl[k + 3]) {
        r = pl[k + 3] / c;
        owner[i] = k / 5;
      }
    }
    v.multiplyScalar(r);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  // The same transform as the collider (world/rocks.ts rockToWorld).
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...rock.c),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rock.yaw),
    new THREE.Vector3(...rock.r),
  );
  geo.applyMatrix4(m);
  geo.computeVertexNormals();
  // One value per plane; the chamfers between planes take a value from their own facing.
  const facet = new Float32Array(p.count);
  const nrm = geo.attributes.normal;
  for (let t = 0; t < p.count; t += 3) {
    const o = owner[t];
    let val: number;
    if (o >= 0 && owner[t + 1] === o && owner[t + 2] === o) val = pl[o * 5 + 4];
    else {
      // A chamfer takes the mean of the planes it joins: a value of its own made each small
      // triangle read as a polygon facet (gemini-4-carbon, Phase 1 recheck).
      let sum = 0;
      let n = 0;
      for (let j = 0; j < 3; j++) {
        const oj = owner[t + j];
        if (oj >= 0) {
          sum += pl[oj * 5 + 4];
          n++;
        }
      }
      if (n > 0) val = sum / n;
      else {
        const key = Math.round(nrm.getX(t) * 3) * 73 + Math.round(nrm.getY(t) * 3) * 19 + Math.round(nrm.getZ(t) * 3) * 7;
        val = ((((Math.sin(key * 12.9898) * 43758.5453) % 1) + 1) % 1) * 2 - 1;
      }
    }
    facet[t] = facet[t + 1] = facet[t + 2] = val;
  }
  geo.setAttribute("facet", new THREE.BufferAttribute(facet, 1));
  // Occlusion toward the ground where the rock meets the grass.
  const bottom = rock.c[1] - rock.r[1];
  const ao = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) ao[i] = Math.min(1, Math.max(0.25, (p.getY(i) - bottom) / (rock.r[1] * 1.1)));
  geo.setAttribute("ao", new THREE.BufferAttribute(ao, 1));
  geo.deleteAttribute("uv");
  return geo;
}

/** Wall stones, as instances of one pebble: a matrix, a value, and the occlusion at the foot. */
type StoneSet = { matrices: number[]; facet: number[]; foot: number[]; top: number[] };

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _sc = new THREE.Vector3();
const _m = new THREE.Matrix4();

/**
 * A dry-stone wall: courses of flat stones along the generator's line, each a scaled and
 * turned copy of one pebble. Appends each stone to `out`: its matrix, its value, its wall's
 * ground height and occlusion scale (the shade toward its foot), and the top of the stone.
 */
function wallStones(line: number[], rng: Rng, out: StoneSet) {
  const last = line.length - 8;
  for (let i = 0; i + 4 < line.length; i += 4) {
    const ax = line[i];
    const ay = line[i + 1];
    const az = line[i + 2];
    const ah = line[i + 3];
    const bx = line[i + 4];
    const by = line[i + 5];
    const bz = line[i + 6];
    const bh = line[i + 7];
    const len = Math.hypot(bx - ax, bz - az);
    const dir = [(bx - ax) / len, (bz - az) / len];
    const yaw = Math.atan2(-dir[1], dir[0]);
    // Courses are laid for the taller end; where the wall has tumbled lower along the segment
    // its upper courses are gone, so the top steps down stone by stone (the colliders step
    // with it, generate.ts).
    const h = Math.max(ah, bh);
    const courses = Math.max(1, Math.round(h / 0.24));
    const ch = h / courses;
    for (let c = 0; c < courses; c++) {
      // The line's own ends are squared off: no stone hangs past its first or last point.
      let t = i === 0 ? 0 : rng.range(-0.15, 0);
      const depth = 0.3 * (1 - (0.22 * c) / courses);
      while (t < 1) {
        let sl = rng.range(0.32, 0.55) / len;
        if (i === last && t + sl > 1) {
          sl = 1 - t;
          if (sl * len < 0.12) break;
        }
        const mid = Math.min(1, t + sl / 2);
        const here = ah + (bh - ah) * mid;
        const lift = rng.range(-0.06, 0.06);
        if (c > 0 && (c + 0.5) * ch > here + lift) {
          t += sl;
          continue;
        }
        const x = ax + (bx - ax) * mid;
        const z = az + (bz - az) * mid;
        const ground = ay + (by - ay) * mid;
        const crown = (c + 1.5) * ch > here + lift; // the top course here
        const cut = crown && rng.next() < 0.35 ? 0.7 : 1; // a few top stones missing their crown
        _e.set(rng.range(-0.12, 0.12), yaw + rng.range(-0.15, 0.15), rng.range(-0.1, 0.1));
        _q.setFromEuler(_e);
        _p.set(x + rng.range(-0.03, 0.03), ground + (c + 0.5) * ch - 0.05, z + rng.range(-0.03, 0.03));
        _sc.set((sl * len) / 2 + 0.03, (ch / 2) * cut * rng.range(0.95, 1.15), depth * rng.range(0.9, 1.08));
        _m.compose(_p, _q, _sc);
        for (let k = 0; k < 16; k++) out.matrices.push(_m.elements[k]);
        out.facet.push(rng.range(-1, 1));
        out.foot.push(ground, 1 / (h * 1.1));
        out.top.push(_p.x, _p.y + _sc.y, _p.z);
        t += sl;
      }
    }
  }
}

/** One pebble, flat-shaded: every face keeps its own normal, and instancing turns it with the stone. */
function pebble(detail: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute("uv");
  g.computeVertexNormals(); // non-indexed, so these are the face normals
  return g;
}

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
  const sunH = T.normalize(T.vec3(s.sunDir.x, 0, s.sunDir.z));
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

// Rucksack size in metres: width, height, depth.
const PACK = { w: 0.44, h: 0.64, d: 0.3 };

/** The gate's leaf in its box's frame: two stiles, five rails and a diagonal brace. */
function gateLeaf(b: Box): THREE.BufferGeometry[] {
  const [hx, hy, hz] = b.half;
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) parts.push(softBox([sx * (hx - 0.05), 0, 0], [0.055, hy, hz], 0.3, 8, 6));
  for (let k = 0; k < 5; k++) parts.push(softBox([0, -hy + 0.06 + (k * (2 * hy - 0.12)) / 4, 0], [hx - 0.05, 0.04, hz * 0.7], 0.3, 10, 6));
  const brace = softBox([0, 0, 0], [Math.hypot(2 * hx - 0.2, 2 * hy - 0.12) / 2, 0.04, hz * 0.6], 0.3, 10, 6);
  brace.rotateZ(Math.atan2(2 * hy - 0.12, 2 * hx - 0.2));
  parts.push(brace);
  return parts;
}

export type PropDeps = RockDeps;

/** treeOcc: only the tree's occluders, so no prop shadows itself. `slice` is awaited between
 *  pieces of the build, so the page can yield to the browser (main.ts, the handover). */
export async function createProps(world: World, treeOcc: Occluders, s: Shared, deps: PropDeps, slice: () => Promise<void> = async () => {}) {
  const { recipe } = s;
  const sun: Vec3 = [s.sunDir.x, s.sunDir.y, s.sunDir.z];
  const tree = world.tree.base;
  const rng = createRng(world.seed ^ 0x51ab).fork("props");
  const group = new THREE.Group();
  group.name = "props";
  const casters: THREE.Mesh[] = [];

  // Stone. The rocks are merged by tile. The walls run to tens of thousands of stones, each
  // a scaled, turned copy of one pebble, so they are instances: copied out, they were ten
  // million vertices and a second of main thread, and as instances each stone is 22 floats.
  // Tiles and cells pick a coarser pebble with distance (update(), each frame).
  const stone = rockMaterial(s, deps, "stone");
  const rocks: { geo: THREE.BufferGeometry; x: number; z: number }[] = [];
  for (const r of world.rocks) {
    rocks.push({ geo: rockGeometry(r), x: r.c[0], z: r.c[2] });
    await slice();
  }
  let stoneVerts = 0;
  for (const [key, list] of byTile(rocks, (v) => [v.x, v.z])) {
    const geo = concat(
      list.map((v) => v.geo),
      ["position", "normal", "facet", "ao"],
    );
    bakeVis(geo, treeOcc, sun, tree);
    stoneVerts += geo.attributes.position.count;
    const mesh = new THREE.Mesh(geo, stone);
    mesh.name = `stone:${key}`;
    group.add(mesh);
    casters.push(mesh);
    await slice();
  }

  const set: StoneSet = { matrices: [], facet: [], foot: [], top: [] };
  const wallRng = rng.fork("walls");
  for (const l of world.walls) {
    wallStones(l, wallRng, set);
    await slice();
  }
  const foot = T.attribute("foot", "vec2");
  const wallMat = rockMaterial(s, deps, "wall", {
    ao: T.max(
      T.clamp(T.positionWorld.y.sub(foot.x).mul(foot.y), 0.3, 1),
      T.smoothstep(15, 150, T.length(T.positionWorld.sub(T.cameraPosition))).mul(0.85),
    ),
  });
  const pebbles = [pebble(1), pebble(0)];
  const stoneCount = set.facet.length;
  const ids: number[] = [];
  const visAll = new Float32Array(stoneCount).fill(1);
  for (let i = 0; i < stoneCount; i++) {
    ids.push(i);
    const tx = set.top[i * 3];
    const ty = set.top[i * 3 + 1];
    const tz = set.top[i * 3 + 2];
    if ((tx - tree[0]) ** 2 + (tz - tree[2]) ** 2 < TREE_SHADE * TREE_SHADE) visAll[i] = visibilityCPU(treeOcc, [tx, ty + 0.05, tz], sun);
    if (i % 4096 === 4095) await slice();
  }
  /** One set of instances, and a mesh of it per pebble (index 0 the fine one, 1 the coarse). */
  const instances = (list: number[], lodsWanted: number[], name: string) => {
    const n = list.length;
    const matrices = new Float32Array(n * 16);
    const facet = new Float32Array(n);
    const footA = new Float32Array(n * 2);
    const vis = new Float32Array(n);
    list.forEach((id, j) => {
      for (let k = 0; k < 16; k++) matrices[j * 16 + k] = set.matrices[id * 16 + k];
      facet[j] = set.facet[id];
      footA[j * 2] = set.foot[id * 2];
      footA[j * 2 + 1] = set.foot[id * 2 + 1];
      vis[j] = visAll[id];
    });
    const instanceMatrix = new THREE.InstancedBufferAttribute(matrices, 16);
    const attrs = {
      facet: new THREE.InstancedBufferAttribute(facet, 1),
      foot: new THREE.InstancedBufferAttribute(footA, 2),
      vis: new THREE.InstancedBufferAttribute(vis, 1),
    };
    return lodsWanted.map((lod) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", pebbles[lod].getAttribute("position"));
      geo.setAttribute("normal", pebbles[lod].getAttribute("normal"));
      for (const [k, a] of Object.entries(attrs)) geo.setAttribute(k, a);
      const mesh = new THREE.InstancedMesh(geo, wallMat, n);
      mesh.instanceMatrix = instanceMatrix;
      mesh.computeBoundingSphere();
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
  type Cell = { fine: THREE.InstancedMesh; coarse: THREE.InstancedMesh; center: THREE.Vector3; radius: number };
  const tiles: { whole: THREE.InstancedMesh; cells: Cell[]; center: THREE.Vector3; radius: number }[] = [];
  const castMat = new THREE.MeshBasicNodeMaterial();
  for (const [key, list] of byTile(ids, (i) => [set.top[i * 3], set.top[i * 3 + 2]])) {
    const [whole] = instances(list, [1], key);
    const cells: Cell[] = [];
    for (const [ck, cl] of byCell(list, (i) => [set.top[i * 3], set.top[i * 3 + 2]], CAST_CELL)) {
      const [fine, coarse] = instances(cl, [0, 1], `${key}:${ck}`);
      fine.visible = coarse.visible = false;
      cells.push({ fine, coarse, center: fine.boundingSphere!.center.clone(), radius: fine.boundingSphere!.radius });
      // The caster: the coarse geometry and instances, on no layer of its own, so only its
      // twin (sunshadow.ts cast()) draws, whichever pebble the cell shows.
      const cast = new THREE.InstancedMesh(coarse.geometry, castMat, cl.length);
      cast.instanceMatrix = coarse.instanceMatrix;
      cast.layers.disableAll();
      cast.name = `wall:${key}:${ck}:shadow`;
      group.add(cast);
      casters.push(cast);
    }
    stoneVerts += list.length * pebbles[0].attributes.position.count;
    tiles.push({ whole, cells, center: whole.boundingSphere!.center.clone(), radius: whole.boundingSphere!.radius });
    await slice();
  }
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

  // Built things: the bench, the gate and its posts, vertex-coloured, batched by tile.
  const built: { part: Part; x: number; z: number }[] = [];
  const timber = (k: number): Rgb => [recipe.timber[0] * k, recipe.timber[1] * k, recipe.timber[2] * k];
  const stoneCol = (k: number): Rgb => [recipe.stone[0] * k, recipe.stone[1] * k, recipe.stone[2] * k];
  for (const b of world.boxes) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...b.c), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.yaw), new THREE.Vector3(1, 1, 1));
    const add = (geo: THREE.BufferGeometry, color: Rgb) => {
      geo.applyMatrix4(m);
      built.push({ part: { geo, color }, x: b.c[0], z: b.c[2] });
    };
    const [hx, hy, hz] = b.half;
    if (b.kind === "bench-seat") {
      // Two planks with a gap, a little apart in value.
      for (const sz of [-1, 1]) add(softBox([0, 0, sz * hz * 0.52], [hx, hy, hz * 0.46], 0.28, 12, 6), timber(rng.range(0.9, 1.08)));
    } else if (b.kind === "bench-leg") add(softBox([0, 0, 0], [hx, hy, hz], 0.45, 10, 8), stoneCol(rng.range(0.85, 1.0)));
    else if (b.kind === "post") add(softBox([0, 0, 0], [hx, hy, hz], 0.3, 8, 10), timber(rng.range(0.78, 0.92)));
    else if (b.kind === "gate-rail") for (const g of gateLeaf(b)) add(g, timber(rng.range(0.92, 1.1)));
  }
  for (const [key, list] of byTile(built, (v) => [v.x, v.z])) {
    const geo = merge(list.map((v) => v.part));
    bakeVis(geo, treeOcc, sun, tree);
    const col = T.attribute("color", "vec3");
    const grain = T.texture(deps.strokes, T.positionWorld.xz.add(T.positionWorld.y).div(1.3)).r.sub(0.5);
    const k = T.float(1).add(grain.mul(0.35));
    const mat = makeSurface(s, {
      name: `built:${key}`,
      lit: col.mul(k),
      shade: col.mul(k).mul(0.92),
      base: col,
      n: T.normalize(T.normalWorld),
      vis: T.attribute("vis", "float").mul(deps.sunAt ? deps.sunAt(T.positionWorld, T.normalize(T.normalWorld)) : 1),
      form: 0.4,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `built:${key}`;
    group.add(mesh);
    casters.push(mesh);
    await slice();
  }

  // The rucksack, the world's one warm accent (PRD rule 4), vertex-coloured: a padded body,
  // a top flap, a front pocket, side pockets and a rolled cream mat strapped on top, set
  // down upright and leaning back a little against what it rests by.
  {
    const a = world.accent;
    const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a.yaw);
    const lean = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -a.lean);
    const matrix = new THREE.Matrix4().compose(new THREE.Vector3(...a.pos), yaw.multiply(lean), new THREE.Vector3(1, 1, 1));
    const { w, h, d } = PACK;
    const pack: Part[] = [
      { geo: softBox([0, h * 0.45, d * 0.5], [w * 0.5, h * 0.45, d * 0.5]), color: recipe.accent },
      { geo: softBox([0, h * 0.86, d * 0.58], [w * 0.47, h * 0.1, d * 0.5], 0.7), color: recipe.accent },
      { geo: softBox([0, h * 0.3, d * 1.02], [w * 0.34, h * 0.2, d * 0.14], 0.6), color: recipe.accent },
      { geo: softBox([w * 0.53, h * 0.3, d * 0.5], [w * 0.06, h * 0.16, d * 0.3], 0.6), color: recipe.accent },
      { geo: softBox([-w * 0.53, h * 0.3, d * 0.5], [w * 0.06, h * 0.16, d * 0.3], 0.6), color: recipe.accent },
      {
        geo: new THREE.CylinderGeometry(0.085, 0.085, w * 1.08, 12).rotateZ(Math.PI / 2).translate(0, h * 1.02, d * 0.46),
        color: recipe.mat,
      },
    ];
    for (const p of pack) p.geo.applyMatrix4(matrix);
    const geo = merge(pack);
    bakeVis(geo, treeOcc, sun, tree);
    const col = T.attribute("color", "vec3");
    const mat = makeSurface(s, {
      name: "pack",
      lit: col,
      shade: col,
      n: T.normalize(T.normalWorld),
      vis: T.attribute("vis", "float").mul(deps.sunAt ? deps.sunAt(T.positionWorld, T.normalize(T.normalWorld)) : 1),
      translucency: T.float(0.25),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = "pack";
    group.add(mesh);
    casters.push(mesh);
  }
  return { group, casters, update, stats: { rocks: world.rocks.length, wallStones: stoneCount, wallTiles: tiles.length, stoneVerts } };
}
