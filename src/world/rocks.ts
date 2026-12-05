import { cos, sin, TAU } from "./dmath.ts";
import type { Rng } from "./rng.ts";
import type { Rock, RockKind, Vec3 } from "./types.ts";

// Rocks are painted in planes, the way a painter blocks one in: a sphere cut by flat planes
// into broad facets. The generator decides each rock (centre, radii, yaw, planes) and its
// collider points, a coarse icosphere cut by the same planes, so the convex hull the walker
// stands on is the shape the engine paints (engine/props.ts cuts a finer sphere the same way).

const T = (1 + Math.sqrt(5)) / 2;
const ICO_V = [-1, T, 0, 1, T, 0, -1, -T, 0, 1, -T, 0, 0, -1, T, 0, 1, T, 0, -1, -T, 0, 1, -T, T, 0, -1, T, 0, 1, -T, 0, -1, -T, 0, 1];
const ICO_F = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];

const cache = new Map<number, number[]>();

/** Unique points of a unit icosphere with each face cut into (detail + 1)² triangles. */
export function icospherePoints(detail: number): number[] {
  const hit = cache.get(detail);
  if (hit) return hit;
  const out: number[] = [];
  const seen = new Set<string>();
  const cols = detail + 1;
  const push = (p: number[]) => {
    const l = Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]);
    const q = [p[0] / l, p[1] / l, p[2] / l];
    const key = `${Math.round(q[0] * 1e6)},${Math.round(q[1] * 1e6)},${Math.round(q[2] * 1e6)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(q[0], q[1], q[2]);
  };
  for (let f = 0; f < ICO_F.length; f += 3) {
    const a = ICO_V.slice(ICO_F[f] * 3, ICO_F[f] * 3 + 3);
    const b = ICO_V.slice(ICO_F[f + 1] * 3, ICO_F[f + 1] * 3 + 3);
    const c = ICO_V.slice(ICO_F[f + 2] * 3, ICO_F[f + 2] * 3 + 3);
    for (let i = 0; i <= cols; i++) {
      const aj = a.map((v, k) => v + (c[k] - v) * (i / cols));
      const bj = b.map((v, k) => v + (c[k] - v) * (i / cols));
      const rows = cols - i;
      for (let j = 0; j <= rows; j++) push(j === 0 && i === cols ? aj : aj.map((v, k) => v + (bj[k] - v) * (rows ? j / rows : 0)));
    }
  }
  cache.set(detail, out);
  return out;
}

/** Cut planes: nx, ny, nz, d and a paint value per plane, five numbers each. */
export function rockPlanes(rng: Rng, count: number, dMin = 0.66, dMax = 0.84): number[] {
  const planes: number[] = [];
  for (let i = 0; i < count; i++) {
    const z = rng.range(-0.55, 1);
    const a = rng.next() * TAU;
    const q = Math.sqrt(1 - z * z);
    planes.push(q * cos(a), z, q * sin(a), rng.range(dMin, dMax), rng.range(-1, 1));
  }
  return planes;
}

/** How far along a unit direction the cut rock reaches (1 where no plane cuts it). */
export function cutRadius(planes: number[], x: number, y: number, z: number): number {
  let r = 1;
  for (let k = 0; k < planes.length; k += 5) {
    const c = x * planes[k] + y * planes[k + 1] + z * planes[k + 2];
    if (c * r > planes[k + 3]) r = planes[k + 3] / c;
  }
  return r;
}

/** Local (unit) to world: scale by radii, turn by yaw about +y (as three's Y rotation), move to c. */
export function rockToWorld(rock: Pick<Rock, "c" | "r" | "yaw">, x: number, y: number, z: number): Vec3 {
  const sx = x * rock.r[0];
  const sy = y * rock.r[1];
  const sz = z * rock.r[2];
  const cy = cos(rock.yaw);
  const sw = sin(rock.yaw);
  return [rock.c[0] + sx * cy + sz * sw, rock.c[1] + sy, rock.c[2] - sx * sw + sz * cy];
}

export function makeRock(kind: RockKind, c: Vec3, r: Vec3, yaw: number, planes: number[], detail: number): Rock {
  const pts = icospherePoints(3);
  const hull: number[] = [];
  let top = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    const k = cutRadius(planes, pts[i], pts[i + 1], pts[i + 2]);
    const p = rockToWorld({ c, r, yaw }, pts[i] * k, pts[i + 1] * k, pts[i + 2] * k);
    hull.push(Math.fround(p[0]), Math.fround(p[1]), Math.fround(p[2]));
    top = Math.max(top, p[1] - c[1]);
  }
  return { kind, c, r, yaw, planes, hull, top, detail };
}
