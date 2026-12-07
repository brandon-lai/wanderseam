import * as THREE from "three/webgpu";
import { edgeDistance, WOBBLE_K0, WOBBLE_TERMS } from "../world/edge";
import { NEAR_BLEND } from "../world/grid";
import { EDGE, FAR, FLORA, NEAR, type World } from "../world/types";
import { T, type N, type Shared, driftTint, hash21, makeSurface, rot2 } from "./paint";
import type { GroundShadow } from "./shadow";

// The ground: a camera-centred geometry clipmap over the generated grids. Level k is a
// 129×129 grid of 1.25·2^k metre cells centred near the camera (snapped to twice its cell,
// so its vertices sit on the next level's grid), with a hole where level k−1 lies; eight
// levels reach about 10 km. Heights are read in the vertex stage from the world's near grid
// (the 1.25 m walkable core, 1280 m across) and far grid (32 m, 16 km), blended by the same
// rule the collider and the scorer use (world/grid.ts). Near its outer edge each level's
// odd vertices slide onto the straight line between their even neighbours, so they meet
// the coarser level without a crack, and the slide follows the camera smoothly.
//
// At the world's edge the painting runs out: the dabs thin and drop away, the blue-pencil
// underdrawing (contours and hatching) shows through, then bare primed canvas; well out in
// the horizon band the paint comes back for the far hills.

export const CLIP_LEVELS = 8;
const HALF = 64; // quads either side of a level's centre

/** One world's grids on the GPU (the near and far heights and normals, and the flora map). */
export type MapTextures = { near: THREE.DataTexture; far: THREE.DataTexture; flora: THREE.DataTexture; dispose: () => void };

/**
 * The grids as the shared materials read them: texture slots, bound to each world's
 * MapTextures before that world draws (bind()), so every world shares one compile.
 */
export type WorldMaps = {
  near: N;
  far: N;
  flora: N;
  nearUv: (xz: N) => N;
  farUv: (xz: N) => N;
  floraUv: (xz: N) => N;
  /** Share of the far grid at xz: 0 in the core, 1 past 630 m. */
  farShare: (xz: N) => N;
  /** Ground height at xz, near and far grids blended (texture fetches at level 0, any stage). */
  height: (xz: N) => N;
  /** Ground height from the near grid alone: the grass, flowers and shadows live in the core. */
  nearHeight: (xz: N) => N;
  /** Ground normal at xz, blended like the height. */
  normal: (xz: N) => N;
  bind: (t: MapTextures) => void;
};

function dataTexture(data: Uint16Array | Uint8Array, n: number, type: THREE.TextureDataType, name: string) {
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, type);
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.colorSpace = THREE.NoColorSpace;
  t.name = name;
  t.needsUpdate = true;
  return t;
}

export function createMapTextures(world: World): MapTextures {
  const near = dataTexture(world.near.tex, NEAR.n, THREE.HalfFloatType, "near");
  const far = dataTexture(world.far.tex, FAR.n, THREE.HalfFloatType, "far");
  const flora = dataTexture(world.flora, FLORA.n, THREE.UnsignedByteType, "flora");
  return {
    near,
    far,
    flora,
    dispose: () => {
      near.dispose();
      far.dispose();
      flora.dispose();
    },
  };
}

export function createWorldMaps(first: MapTextures): WorldMaps {
  const near = T.uniformTexture(first.near);
  const far = T.uniformTexture(first.far);
  const flora = T.uniformTexture(first.flora);
  // Vertex grids: a sample point is a texel centre.
  const nearUv = (xz: N) => xz.add(NEAR.half).div(NEAR.step).add(0.5).div(NEAR.n);
  const farUv = (xz: N) => xz.add(FAR.half).div(FAR.step).add(0.5).div(FAR.n);
  const floraUv = (xz: N) => xz.add(FLORA.half).div(2 * FLORA.half);
  const farShare = (xz: N) => {
    const x2 = xz.x.mul(xz.x);
    const z2 = xz.y.mul(xz.y);
    const e = T.sqrt(T.sqrt(x2.mul(x2).add(z2.mul(z2))));
    return T.smoothstep(NEAR_BLEND[0], NEAR_BLEND[1], e);
  };
  const nearHeight = (xz: N) => T.textureLevel(near, nearUv(xz), 0).r;
  const height = (xz: N) => T.mix(nearHeight(xz), T.textureLevel(far, farUv(xz), 0).r, farShare(xz));
  const normal = (xz: N) => {
    const a = T.textureLevel(near, nearUv(xz), 0);
    const b = T.textureLevel(far, farUv(xz), 0);
    const t = T.mix(T.vec2(a.g, a.b), T.vec2(b.g, b.b), farShare(xz));
    const y = T.sqrt(T.max(T.float(1).sub(T.dot(t, t)), 0.0001));
    return T.normalize(T.vec3(t.x, y, t.y));
  };
  const bind = (t: MapTextures) => {
    near.value = t.near;
    far.value = t.far;
    flora.value = t.flora;
  };
  return { near, far, flora, nearUv, farUv, floraUv, farShare, height, nearHeight, normal, bind };
}

/**
 * The quads of one level, as an index list over the shared 129×129 vertex grid. Level 0 is
 * whole; the others leave out the 64×64 quads where the finer level lies, which sits at an
 * offset (ox, oz) of 0 or 1 cells from this level's centre (both are snapped with floor).
 * Every quad is cut along its (−,−) to (+,+) diagonal, which the morph below assumes.
 */
function levelIndex(hole: [number, number] | null): number[] {
  const n = 2 * HALF + 1;
  const idx: number[] = [];
  for (let j = 0; j < 2 * HALF; j++) {
    for (let i = 0; i < 2 * HALF; i++) {
      if (hole) {
        const qi = i - HALF;
        const qj = j - HALF;
        if (qi >= hole[0] - HALF / 2 && qi < hole[0] + HALF / 2 && qj >= hole[1] - HALF / 2 && qj < hole[1] + HALF / 2) continue;
      }
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      // Counter-clockwise seen from above (+y), with x right and z toward the viewer.
      idx.push(a, c, d, a, d, b);
    }
  }
  return idx;
}

export type TerrainDeps = {
  strokes: THREE.Texture;
  weave: THREE.Texture;
  groundShadow: GroundShadow;
  /** Sun visibility on the ground from the moving shadow map (sunshadow.ts). */
  sunGround?: (xz: N) => N;
  /** How worn the footpath is, 0 to 1 (the recipe's path.wear; 0 with no path). */
  pathWear: number;
  /** Path width in metres. */
  pathWidth: number;
  /** A planted frame for the Phase 1 gate (?hole=x,z,r): the land isn't drawn inside it. */
  hole?: [number, number, number] | null;
};

/**
 * The ground's shared half, built once for the session: the clipmap's vertex grids and the
 * one material every world's ground draws with. A world's own numbers (its edge wobble) are
 * uniforms set by bind() before that world draws; its grids are the maps' texture slots.
 */
export function createTerrainKit(maps: WorldMaps, s: Shared, deps: TerrainDeps) {
  const { recipe } = s;
  const c = (rgb: number[]) => T.vec3(rgb[0], rgb[1], rgb[2]);

  // Shared vertex grid: integer cell coordinates in [−64, 64].
  const n = 2 * HALF + 1;
  const grid = new Float32Array(n * n * 3);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) grid.set([i - HALF, 0, j - HALF], (j * n + i) * 3);
  const position = new THREE.BufferAttribute(grid, 3);
  const geometries: THREE.BufferGeometry[] = [];
  const make = (hole: [number, number] | null) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", position);
    g.setIndex(levelIndex(hole));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    geometries.push(g);
    return g;
  };
  const whole = make(null);
  const holes: THREE.BufferGeometry[] = [];
  for (const oz of [0, 1]) for (const ox of [0, 1]) holes.push(make([ox, oz]));

  // Per-level data, set per draw: centre x, z, cell size, level.
  const lvl = T.uniform(new THREE.Vector4()).onObjectUpdate(({ object }: { object: THREE.Object3D }) => object.userData.lvl as THREE.Vector4);
  const camXZ = T.uniform(new THREE.Vector2());
  // How far the painting has run out for this viewer (EDGE.unpaint): 0 inside the core.
  const unpaint = T.uniform(0);
  const g = T.attribute("position", "vec3").xz;
  const cell = lvl.z;
  const p0 = T.vec2(lvl.x, lvl.y).add(g.mul(cell));
  // The slide toward the coarser level: none within 52 cells of the camera, whole by 62, so
  // every vertex on the outer ring (62 to 66 cells away) lies on the coarser level's edges.
  const cheb = T.max(T.abs(p0.x.sub(camXZ.x)), T.abs(p0.y.sub(camXZ.y))).div(cell);
  const morph = T.clamp(cheb.sub(52).div(10), 0, 1).mul(T.step(lvl.w, CLIP_LEVELS - 1.5));
  const odd = T.fract(g.mul(0.5)).mul(2);
  const off = odd.mul(cell);
  const hFine = maps.height(p0);
  const hCoarse = maps.height(p0.sub(off)).add(maps.height(p0.add(off))).mul(0.5);
  const y = T.mix(hFine, hCoarse, morph);
  const positionNode = T.vec3(p0.x, y, p0.y);

  // Edge distance with the seed's wobble (world/edge.ts), per vertex: it changes over
  // hundreds of metres.
  const wobAmp = [T.uniform(new THREE.Vector4()), T.uniform(new THREE.Vector4())];
  const wobPhase = [T.uniform(new THREE.Vector4()), T.uniform(new THREE.Vector4())];
  const term = (u: N[], i: number) => u[i >> 2].element(i & 3);
  const x2 = p0.x.mul(p0.x);
  const z2 = p0.y.mul(p0.y);
  const sq = T.sqrt(T.sqrt(x2.mul(x2).add(z2.mul(z2))));
  const th = T.atan(p0.y, p0.x);
  let wob: N = T.float(0);
  for (let i = 0; i < WOBBLE_TERMS; i++) wob = wob.add(T.sin(th.mul(WOBBLE_K0 + i).add(term(wobPhase, i))).mul(term(wobAmp, i)));
  const vEdge = T.varying(sq.add(wob.mul(T.smoothstep(0, 1, sq))));

  // ---- Surface ------------------------------------------------------------------------
  const pos = T.positionWorld;
  const xz = pos.xz;
  const nrm = maps.normal(xz);
  const nearTex = T.texture(maps.near, maps.nearUv(xz));
  const farTex = T.texture(maps.far, maps.farUv(xz));
  const fs = maps.farShare(xz);
  const tone = T.mix(nearTex.a, T.float(0.55), fs);
  const woodsMask = T.mix(T.float(0), farTex.a, fs);
  const flora = T.texture(maps.flora, maps.floraUv(xz));
  const inCore = T.float(1).sub(fs);

  // Triplanar brush strokes. Each axis projection lays its strokes along the fall line as
  // it appears in that plane, as a painter lays ground strokes downhill, and the three are
  // blended by the sharpened normal, so steep faces get strokes running down them instead
  // of a top-down texture stretched into smears. On flats the top projection's strokes run
  // across the view instead, since a flat has no fall line.
  const strokesAlong = (coords: N, dir: N, salt: number) => {
    const ang = T.atan(dir.y, dir.x).negate();
    const a = T.texture(deps.strokes, rot2(coords.div(2.6).add(salt), ang)).r;
    const b = T.texture(deps.strokes, rot2(coords.div(7.5).add(salt + 0.37), ang.add(0.25))).r;
    return a.mul(0.6).add(b.mul(0.4));
  };
  const slope = T.vec2(nrm.x, nrm.z);
  const slopeLen = T.length(slope);
  const view = T.normalize(pos.sub(T.cameraPosition).xz);
  const across = T.vec2(view.y.negate(), view.x);
  const flow = T.normalize(T.mix(across, slope.div(T.max(slopeLen, 1e-4)), T.smoothstep(0.04, 0.18, slopeLen)));
  const fall = nrm.mul(nrm.y).sub(T.vec3(0, 1, 0));
  const fallY = T.min(fall.y, -1e-3);
  const w4 = T.pow(T.abs(nrm), T.vec3(4));
  const wt = w4.div(w4.x.add(w4.y).add(w4.z));
  const stroke = strokesAlong(xz, flow, 0)
    .mul(wt.y)
    .add(strokesAlong(pos.zy, T.vec2(fall.z, fallY), 0.41).mul(wt.x))
    .add(strokesAlong(pos.xy, T.vec2(fall.x, fallY), 0.83).mul(wt.z))
    .sub(0.5);

  let lit: N = T.mix(T.mix(c(recipe.grassDeep[0]), c(recipe.grassLit[1]), tone), c(recipe.grassLit[0]), T.smoothstep(0.6, 1, tone));
  // Part of the meadow's cool blue-green in the shaded ground, near the value of the shaded
  // tufts' lower blades, so the gaps between them don't read as dark dashes.
  let shade: N = T.mix(T.mix(c(recipe.grassDeep[1]), c(recipe.grassDeep[0]), tone), c(recipe.grassCool), 0.4);
  // Drier ground leans toward straw.
  const dry = flora.a.mul(inCore).mul(0.28);
  lit = T.mix(lit, c(recipe.grassDry), dry);
  shade = T.mix(shade, T.mix(c(recipe.grassDry), shade, 0.5), dry);
  // The footpath's worn earth, its edge broken by the strokes.
  if (deps.pathWear > 0) {
    const pd = flora.b.mul(8);
    const worn = T.float(1).sub(T.smoothstep(deps.pathWidth * 0.3, deps.pathWidth * 0.75, pd.add(stroke.mul(0.6))));
    const k = worn.mul(deps.pathWear).mul(inCore);
    lit = T.mix(lit, c(recipe.earth), k);
    shade = T.mix(shade, c(recipe.earth).mul(0.8), k);
  }
  // Wildflower drifts past the flower sprites' reach, painted into the ground as dabs of
  // the drift's colour wherever the grass lets the ground show (grass.ts carries the same
  // tint on its tips).
  const bloomDab = T.smoothstep(0.35, 0.75, T.texture(deps.strokes, rot2(xz.div(1.9), T.float(1.1))).g);
  const bloom = flora.r.mul(T.smoothstep(18, 70, T.length(pos.sub(T.cameraPosition)))).mul(T.mix(0.2, 0.5, bloomDab)).mul(inCore);
  const tint = driftTint(s, xz);
  lit = T.mix(lit, tint, bloom);
  shade = T.mix(shade, tint.mul(0.55), bloom.mul(0.6));
  // Ground under the distant woods darkens to their leaf colour, broken up by large dabs
  // so copse edges read as painted rather than traced.
  const dab = T.texture(deps.strokes, xz.div(90)).g.sub(0.5);
  const woods = T.smoothstep(0.2, 0.6, woodsMask.add(dab.mul(0.5)));
  lit = T.mix(lit, c(recipe.leaf[0]), woods.mul(0.8));
  shade = T.mix(shade, c(recipe.leaf[1]), woods.mul(0.8));
  const k = T.float(1).add(stroke.mul(0.5));

  const visF = deps.groundShadow.vis(xz).mul(deps.sunGround ? deps.sunGround(xz) : 1);

  // ---- Where the painting runs out ----------------------------------------------------
  // Paint coverage: the dabs drop out one by one as e passes 528 to 578 (each dab's stroke
  // value against a rising threshold), then come back from 660 m for the horizon band.
  const e = vEdge;
  const dabValue = T.texture(deps.strokes, rot2(xz.div(3.4), T.float(0.6))).r.mul(0.65).add(T.texture(deps.strokes, xz.div(11)).g.mul(0.35));
  const out = T.smoothstep(528, 578, e).mul(T.float(1).sub(T.smoothstep(660, 900, e))).mul(unpaint);
  const need = T.mix(T.float(-0.15), T.float(1.15), out);
  const coverage = T.smoothstep(need.sub(0.06), need.add(0.06), dabValue);
  // Blue-pencil underdrawing: contour lines every 1.5 m of height and hatching on the
  // shaded side, each a constant pixel width, fading out across the canvas band.
  const hgt = pos.y;
  const contourD = T.abs(T.fract(hgt.div(1.5).add(0.5)).sub(0.5)).mul(1.5);
  const contourW = T.max(T.fwidth(hgt), 1e-4);
  const contour = T.float(1).sub(T.smoothstep(contourW.mul(0.6), contourW.mul(1.6), contourD));
  const hu = xz.x.add(xz.y).mul(0.7071);
  const hatchD = T.abs(T.fract(hu.div(0.55)).sub(0.5)).mul(0.55);
  const hatchW = T.max(T.fwidth(hu), 1e-4);
  const hatchFade = T.float(1).sub(T.smoothstep(0.05, 0.16, hatchW));
  const ndl = T.dot(nrm, s.u.sunDir);
  const hatch = T.float(1).sub(T.smoothstep(hatchW.mul(0.5), hatchW.mul(1.4), hatchD)).mul(T.smoothstep(0.55, 0.25, ndl)).mul(hatchFade);
  const pencilZone = T.smoothstep(536, 562, e).mul(T.float(1).sub(T.smoothstep(608, 646, e)));
  // Stray marks across the bare canvas, as a painter leaves them: a lone construction
  // line here and there, and small patches of hatching, each in its own 7 m cell.
  const strayZone = T.smoothstep(532, 556, e).mul(T.float(1).sub(T.smoothstep(700, 780, e)));
  const cellId = T.floor(xz.div(7));
  const local = xz.sub(cellId.mul(7));
  const h1 = hash21(cellId);
  const h2 = hash21(cellId.add(17.31));
  const h3 = hash21(cellId.add(41.7));
  const h4 = hash21(cellId.add(73.9));
  const ce = T.vec2(T.mix(2.2, 4.8, h2), T.mix(2.2, 4.8, h3));
  const ang = h4.mul(Math.PI);
  const dir = T.vec2(T.cos(ang), T.sin(ang));
  const nrmDir = T.vec2(dir.y.negate(), dir.x);
  const rel = local.sub(ce);
  const along = T.dot(rel, dir);
  const acr = T.dot(rel, nrmDir);
  const halfLen = T.mix(0.7, 2.0, hash21(cellId.add(5.3)));
  const tAlong = T.clamp(along, halfLen.negate(), halfLen);
  // A slight bow, so a line reads drawn by hand rather than ruled.
  const bow = tAlong.div(halfLen).mul(tAlong.div(halfLen)).mul(0.12).mul(h1.sub(0.5).sign());
  const segD = T.length(T.vec2(along.sub(tAlong), acr.sub(bow)));
  const lineW = T.max(T.fwidth(along), 1e-4);
  const taper = T.smoothstep(halfLen, halfLen.mul(0.6), T.abs(along));
  const lineMark = T.float(1).sub(T.smoothstep(lineW.mul(0.5), lineW.mul(1.3), segD)).mul(taper.mul(0.5).add(0.5)).mul(T.step(h1, 0.22));
  // Hatch strokes slant across the patch, each its own length.
  const slant = along.add(acr.mul(0.45));
  const hp = T.abs(T.fract(slant.div(0.16)).sub(0.5)).mul(0.16);
  const hatchBox = T.smoothstep(0.65, 0.5, T.abs(acr).add(hash21(T.floor(slant.div(0.16)).add(cellId)).mul(0.25))).mul(T.smoothstep(0.7, 0.55, T.abs(along)));
  const hatchMark = T.float(1)
    .sub(T.smoothstep(lineW.mul(0.5), lineW.mul(1.3), hp))
    .mul(hatchBox)
    .mul(T.step(0.92, h1))
    .mul(0.65);
  const stray = T.max(lineMark, hatchMark).mul(T.mix(0.45, 0.8, h2)).mul(strayZone).mul(T.float(1).sub(T.smoothstep(0.05, 0.12, lineW)));
  const pencil = T.max(T.max(contour.mul(0.8), hatch.mul(0.55)).mul(pencilZone), stray);
  // The canvas's own weave, laid in the world so it recedes with the ground (the post's
  // grain is fixed to the frame): threads at two pitches, and slubs in broad patches.
  const weave = T.texture(deps.weave, xz.div(1.7)).r;
  const weaveFine = T.texture(deps.weave, rot2(xz.div(0.55), T.float(0.05)).add(0.29)).r;
  const slub = T.texture(deps.strokes, xz.div(23)).g;
  const canvasCol = c(recipe.canvas).mul(
    T.float(0.93).add(weave.mul(0.1)).add(weaveFine.sub(0.5).mul(0.07)).add(slub.sub(0.5).mul(0.06)),
  );
  const bare = T.mix(canvasCol, c(recipe.pencil), pencil.mul(0.85));

  const material = makeSurface(s, {
    name: "terrain",
    position: positionNode,
    lit: lit.mul(k),
    shade: shade.mul(k),
    base: T.mix(bare, lit, coverage),
    n: nrm,
    plainNormal: true,
    vis: visF,
    castEdge: true,
    // The pencil lines keep their edge through the brush, and the canvas some of its weave.
    detail: T.max(pencil, 0.4).mul(T.float(1).sub(coverage)),
    ...(deps.hole ? { opacity: T.step(deps.hole[2], T.distance(xz, T.vec2(deps.hole[0], deps.hole[1]))), alphaTest: 0.5 } : {}),
  });
  if (s.painterly) {
    // Bare canvas is not lit: it is the surface the painting sits on. A little of the
    // haze keeps it in the scene's depth.
    const hazeK = T.float(1).sub(T.exp(T.length(pos.sub(T.cameraPosition)).div(s.u.hazeDistance).negate())).mul(0.4);
    const bareCol = T.mix(bare, s.u.haze, hazeK);
    (material as THREE.MeshBasicNodeMaterial).colorNode = T.mix(bareCol, (material as THREE.MeshBasicNodeMaterial).colorNode, coverage);
  }

  /** Sets the world's own numbers; call before each world draws. */
  const bind = (world: World) => {
    const { amp, phase } = world.edgeWobble;
    for (let j = 0; j < 2; j++) {
      wobAmp[j].value.fromArray(amp, j * 4);
      wobPhase[j].value.fromArray(phase, j * 4);
    }
  };
  return { material, whole, holes, camXZ, unpaint, bind, geometries, edge: vEdge };
}

export type TerrainKit = ReturnType<typeof createTerrainKit>;

/** One world's ground: the clipmap's level meshes, drawn with the kit's material. */
export function createTerrain(world: World, kit: TerrainKit) {
  const { material, whole, holes, camXZ, unpaint } = kit;
  const group = new THREE.Group();
  group.name = "terrain";
  type Level = { whole?: THREE.Mesh; holes?: THREE.Mesh[] };
  const levels: Level[] = [];
  const meshFor = (geo: THREE.BufferGeometry, k: number) => {
    const m = new THREE.Mesh(geo, material);
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.userData.lvl = new THREE.Vector4(0, 0, NEAR.step * 2 ** k, k);
    m.name = `terrain:${k}`;
    group.add(m);
    return m;
  };
  for (let k = 0; k < CLIP_LEVELS; k++) {
    if (k === 0) levels.push({ whole: meshFor(whole, 0) });
    else levels.push({ holes: holes.map((h) => meshFor(h, k)) });
  }

  /** Re-centres the levels on the camera. Cheap; call every frame the camera moved. */
  const update = (camera: THREE.Camera) => {
    const cx = camera.position.x;
    const cz = camera.position.z;
    camXZ.value.set(cx, cz);
    const ec = edgeDistance(world.edgeWobble, cx, cz);
    const k = Math.min(1, Math.max(0, (ec - EDGE.unpaint[0]) / (EDGE.unpaint[1] - EDGE.unpaint[0])));
    unpaint.value = k * k * (3 - 2 * k);
    let prev: [number, number] = [0, 0];
    for (let k = 0; k < CLIP_LEVELS; k++) {
      const cellK = NEAR.step * 2 ** k;
      const ox = Math.floor(cx / (2 * cellK)) * 2 * cellK;
      const oz = Math.floor(cz / (2 * cellK)) * 2 * cellK;
      const L = levels[k];
      if (L.whole) L.whole.userData.lvl.set(ox, oz, cellK, k);
      if (L.holes) {
        const hx = Math.round((prev[0] - ox) / cellK);
        const hz = Math.round((prev[1] - oz) / cellK);
        L.holes.forEach((m, i) => {
          const on = i === hz * 2 + hx;
          m.visible = on;
          if (on) m.userData.lvl.set(ox, oz, cellK, k);
        });
      }
      prev = [ox, oz];
    }
  };
  update(new THREE.PerspectiveCamera());
  return { mesh: group, update };
}
