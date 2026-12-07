/// <reference lib="webworker" />
// The hook's frame captures, read back off the page's main thread: each drawn frame's small
// copy differenced with the one before, and strip frames encoded as JPEG.

export type CapIn = { n: number; t: number; hidden: number; small: ImageBitmap; big?: ImageBitmap; tag?: string };
export type CapOut = { n: number; diff?: number[]; snap?: { tag: string; t: number; url: string } };

let smallCtx: OffscreenCanvasRenderingContext2D | null = null;
let bigCanvas: OffscreenCanvas | null = null;
let prev: { n: number; px: Uint8ClampedArray } | null = null;
const hist = new Uint32Array(256);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

const take = async (c: CapIn): Promise<CapOut> => {
  const w = c.small.width;
  const h = c.small.height;
  smallCtx ??= new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true })!;
  smallCtx.drawImage(c.small, 0, 0);
  c.small.close();
  const px = smallCtx.getImageData(0, 0, w, h).data;
  const out: CapOut = { n: c.n };
  if (prev && prev.n === c.n - 1) {
    // Each pixel's largest channel change, 0-255: the mean, the 99th percentile and the
    // share over 32 levels.
    hist.fill(0);
    let sum = 0;
    const a = prev.px;
    for (let i = 0; i < px.length; i += 4) {
      const v = Math.max(Math.abs(px[i] - a[i]), Math.abs(px[i + 1] - a[i + 1]), Math.abs(px[i + 2] - a[i + 2]));
      hist[v]++;
      sum += v;
    }
    const total = px.length / 4;
    let acc = 0;
    let p99 = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= total * 0.99) {
        p99 = v;
        break;
      }
    }
    let over = 0;
    for (let v = 33; v < 256; v++) over += hist[v];
    out.diff = [c.t, r3(sum / total), p99, r3(over / total), c.hidden];
  }
  prev = { n: c.n, px };
  if (c.big) {
    bigCanvas ??= new OffscreenCanvas(c.big.width, c.big.height);
    bigCanvas.getContext("2d")!.drawImage(c.big, 0, 0);
    c.big.close();
    const blob = await bigCanvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    const url = await new FileReaderSync().readAsDataURL(blob);
    out.snap = { tag: c.tag!, t: c.t, url };
  }
  return out;
};

// One at a time, in order.
let queue = Promise.resolve();
self.onmessage = (e: MessageEvent<CapIn | "reset">) => {
  const c = e.data;
  if (c === "reset") {
    prev = null;
    return;
  }
  queue = queue.then(async () => {
    try {
      self.postMessage(await take(c));
    } catch (err) {
      self.postMessage({ n: c.n, error: String(err) });
    }
  });
};
