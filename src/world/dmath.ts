// Deterministic maths for everything that decides where things are.
//
// ECMAScript leaves Math.sin, cos, exp, log, atan2, pow, hypot and the ** operator
// "implementation-approximated", so V8 (Chrome), JavaScriptCore (Safari) and SpiderMonkey
// (Firefox) may differ in the last bit, and a last-bit difference at a threshold can move a
// rock or a path. These are built only from + − × ÷, Math.floor, Math.abs and Math.sqrt,
// which every engine computes exactly as IEEE 754 rounds them (JavaScript never fuses a
// multiply-add), so one seed builds the same world on any device. tools/world-hash.mjs
// checks it on V8 and JavaScriptCore; the gate checks it on both rendering backends.
//
// Accuracy is a few units in the last place over the ranges the generator uses. That is
// plenty: determinism is the point. Code under src/world must never call Math.sin, cos,
// tan, exp, log, pow, atan, atan2, asin, acos, hypot, cbrt or use **.

export const PI = 3.141592653589793;
export const TAU = 6.283185307179586;
export const HALF_PI = 1.5707963267948966;
const TWO_OVER_PI = 0.6366197723675814;
// π/2 split for Cody–Waite reduction: the first part has 33 significant bits, so k·PIO2_HI
// is exact for |k| < 2^20, which covers |x| < 1.6e6.
const PIO2_HI = 1.5707963267341256;
const PIO2_LO = 6.077100506506192e-11;
const LN2_HI = 0.6931471803691238;
const LN2_LO = 1.9082149292705877e-10;
const INV_LN2 = 1.4426950408889634;
const SQRT2 = 1.4142135623730951;

// fdlibm's kernel polynomials on [−π/4, π/4].
function kSin(x: number): number {
  const z = x * x;
  return (
    x +
    x *
      z *
      (-1.66666666666666324348e-1 +
        z * (8.33333333332248946124e-3 + z * (-1.98412698298579493134e-4 + z * (2.75573137070700676789e-6 + z * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10)))))
  );
}

function kCos(x: number): number {
  const z = x * x;
  return (
    1 -
    0.5 * z +
    z *
      z *
      (4.16666666666666019037e-2 +
        z * (-1.38888888888741095749e-3 + z * (2.48015872894767294178e-5 + z * (-2.75573143513906633035e-7 + z * (2.0875723212981748279e-9 + z * -1.13596475577881948265e-11)))))
  );
}

let redR = 0;
/** Reduces x by the nearest multiple of π/2; leaves the remainder in redR, returns the quadrant. */
function reduce(x: number): number {
  const k = Math.floor(x * TWO_OVER_PI + 0.5);
  redR = x - k * PIO2_HI - k * PIO2_LO;
  return ((k % 4) + 4) % 4;
}

export function sin(x: number): number {
  const q = reduce(x);
  const r = redR;
  return q === 0 ? kSin(r) : q === 1 ? kCos(r) : q === 2 ? -kSin(r) : -kCos(r);
}

export function cos(x: number): number {
  const q = reduce(x);
  const r = redR;
  return q === 0 ? kCos(r) : q === 1 ? -kSin(r) : q === 2 ? -kCos(r) : kSin(r);
}

/** 2^k for an integer k in [−1022, 1023], exactly: products of powers of two are exact. */
function pow2i(k: number): number {
  let r = 1;
  let b = k < 0 ? 0.5 : 2;
  let n = k < 0 ? -k : k;
  while (n > 0) {
    if (n & 1) r *= b;
    b *= b;
    n >>= 1;
  }
  return r;
}

export function exp(x: number): number {
  if (x !== x) return NaN;
  if (x > 709) return Infinity;
  if (x < -708) return 0;
  const k = Math.floor(x * INV_LN2 + 0.5);
  const r = x - k * LN2_HI - k * LN2_LO; // |r| ≤ 0.35
  // Taylor to r^13: the remainder is below 1e-17 on this interval.
  let p = 1 / 6227020800;
  p = p * r + 1 / 479001600;
  p = p * r + 1 / 39916800;
  p = p * r + 1 / 3628800;
  p = p * r + 1 / 362880;
  p = p * r + 1 / 40320;
  p = p * r + 1 / 5040;
  p = p * r + 1 / 720;
  p = p * r + 1 / 120;
  p = p * r + 1 / 24;
  p = p * r + 1 / 6;
  p = p * r + 0.5;
  p = p * r + 1;
  p = p * r + 1;
  return p * pow2i(k);
}

const bits = new DataView(new ArrayBuffer(8));

export function log(x: number): number {
  if (x !== x || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;
  // x = m · 2^e with m in [1, 2), read straight from the bits (subnormals are scaled first).
  let e = 0;
  if (x < 2.2250738585072014e-308) {
    x *= 18014398509481984; // 2^54
    e = -54;
  }
  bits.setFloat64(0, x);
  const hi = bits.getUint32(0);
  e += ((hi >>> 20) & 0x7ff) - 1023;
  bits.setUint32(0, (hi & 0x000fffff) | 0x3ff00000);
  let m = bits.getFloat64(0);
  if (m > SQRT2) {
    m *= 0.5;
    e += 1;
  }
  // log(m) = 2 atanh(s), s = (m − 1)/(m + 1), |s| ≤ 0.1716, so s^19 terms are below 1e-16.
  const s = (m - 1) / (m + 1);
  const z = s * s;
  const series = s * (2 + z * (2 / 3 + z * (2 / 5 + z * (2 / 7 + z * (2 / 9 + z * (2 / 11 + z * (2 / 13 + z * (2 / 15 + z * (2 / 17 + z * (2 / 19))))))))));
  return e * LN2_HI + (series + e * LN2_LO);
}

/** atan on [0, 1] after two half-angle reductions, so the series converges fast. */
function atanUnit(x: number): number {
  // atan(x) = 2 atan(x / (1 + sqrt(1 + x²))), twice: |t| ≤ tan(π/16) ≈ 0.199.
  const t1 = x / (1 + Math.sqrt(1 + x * x));
  const t = t1 / (1 + Math.sqrt(1 + t1 * t1));
  const z = t * t;
  let p = -1 / 25;
  p = p * z + 1 / 23;
  p = p * z - 1 / 21;
  p = p * z + 1 / 19;
  p = p * z - 1 / 17;
  p = p * z + 1 / 15;
  p = p * z - 1 / 13;
  p = p * z + 1 / 11;
  p = p * z - 1 / 9;
  p = p * z + 1 / 7;
  p = p * z - 1 / 5;
  p = p * z + 1 / 3;
  p = 1 - p * z;
  return 4 * t * p;
}

export function atan(x: number): number {
  if (x !== x) return NaN;
  const ax = Math.abs(x);
  const r = ax <= 1 ? atanUnit(ax) : HALF_PI - atanUnit(1 / ax);
  return x < 0 ? -r : r;
}

export function atan2(y: number, x: number): number {
  if (x === 0 && y === 0) return 0;
  if (x === 0) return y > 0 ? HALF_PI : -HALF_PI;
  const a = atan(y / x);
  if (x > 0) return a;
  return y >= 0 ? a + PI : a - PI;
}

export function asin(x: number): number {
  const c = Math.max(-1, Math.min(1, x));
  return atan2(c, Math.sqrt((1 - c) * (1 + c)));
}

export function acos(x: number): number {
  const c = Math.max(-1, Math.min(1, x));
  return 2 * atan2(Math.sqrt(1 - c), Math.sqrt(1 + c));
}

/** a^b for a > 0 (and integer b for a < 0). */
export function pow(a: number, b: number): number {
  if (b === 0) return 1;
  if (a === 0) return b > 0 ? 0 : Infinity;
  if (a < 0) {
    if (Math.floor(b) !== b) return NaN;
    const r = exp(b * log(-a));
    return b % 2 === 0 ? r : -r;
  }
  return exp(b * log(a));
}

export const hypot2 = (x: number, y: number) => Math.sqrt(x * x + y * y);
export const hypot3 = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z);

/** The angle a − b wrapped to (−π, π]. */
export function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > PI) d -= TAU;
  while (d <= -PI) d += TAU;
  return d;
}

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
