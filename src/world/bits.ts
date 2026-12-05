// Bit-level helpers: half floats for the GPU textures, and FNV-1a for the layout hash.

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

/** IEEE half from a number, round to nearest (ties away), with integer ops only. */
export function toHalf(v: number): number {
  f32[0] = v;
  const x = u32[0];
  const sign = (x >>> 16) & 0x8000;
  let e = ((x >>> 23) & 0xff) - 112;
  let m = x & 0x7fffff;
  if (e <= 0) {
    if (e < -10) return sign;
    m = (m | 0x800000) >>> (1 - e);
    if (m & 0x1000) m += 0x2000;
    return sign | (m >>> 13);
  }
  if (e >= 31) return sign | 0x7c00;
  if (m & 0x1000) {
    m += 0x2000;
    if (m & 0x800000) {
      m = 0;
      e++;
      if (e >= 31) return sign | 0x7c00;
    }
  }
  return sign | (e << 10) | (m >>> 13);
}

/** FNV-1a over 32-bit words (and bytes for the tail), seeded with a running state. */
export class Fnv {
  h = 0x811c9dc5;
  words(view: Uint32Array) {
    let h = this.h;
    for (let i = 0; i < view.length; i++) {
      const w = view[i];
      h = Math.imul(h ^ (w & 0xff), 0x01000193);
      h = Math.imul(h ^ ((w >>> 8) & 0xff), 0x01000193);
      h = Math.imul(h ^ ((w >>> 16) & 0xff), 0x01000193);
      h = Math.imul(h ^ (w >>> 24), 0x01000193);
    }
    this.h = h >>> 0;
    return this;
  }
  bytes(view: Uint8Array) {
    let h = this.h;
    for (let i = 0; i < view.length; i++) h = Math.imul(h ^ view[i], 0x01000193);
    this.h = h >>> 0;
    return this;
  }
  /** Numbers as float64 bit patterns, so any difference at all changes the hash. */
  numbers(values: ArrayLike<number>) {
    const f = new Float64Array(values.length);
    for (let i = 0; i < values.length; i++) f[i] = values[i];
    return this.words(new Uint32Array(f.buffer));
  }
  text(s: string) {
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
    return this.bytes(b);
  }
  hex() {
    return (this.h >>> 0).toString(16).padStart(8, "0");
  }
}
