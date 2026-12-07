// Shared by the Phase 1 gate and speed tools (walk.mjs, views.mjs): opening the game on the
// real GPU and waiting until it plays, the screencast that feeds the video, the samples and
// the image checks, the video writer, a seeded PRNG, and load averages.

import { spawn, execSync } from "node:child_process";
import os from "node:os";
import { launch } from "./cdp.mjs";

export const FFMPEG = "/opt/homebrew/bin/ffmpeg";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const r3 = (v) => Math.round(v * 1000) / 1000;

/** mulberry32: a small seeded PRNG for the walks' choices (not the world's). */
export function prng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, range: (lo, hi) => lo + (hi - lo) * next(), pick: (xs) => xs[Math.floor(next() * xs.length)] };
}

export const loadavg = () => os.loadavg().map((v) => Math.round(v * 100) / 100);
export const gitSha = () => {
  try {
    return execSync("git rev-parse --short HEAD", { cwd: new URL("..", import.meta.url).pathname }).toString().trim();
  } catch {
    return null;
  }
};

export function gameUrl(base, params) {
  const u = new URL(base);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== false) u.searchParams.set(k, v === true ? "1" : String(v));
  return u.toString();
}

/** Waits until the walker plays and the paint-in fade has finished. */
export async function waitPlay(p, ms = 180000) {
  await p.waitFor("window.__ws && window.__ws.stage === 'play'", ms);
  await p.waitFor("(() => { const c = document.querySelector('canvas'); return c && c.getAnimations().length === 0; })()", 20000);
}

export async function openBrowser(opts = {}) {
  return launch({ gpu: true, headed: false, ...opts });
}

/** Evaluates `expr` (which may use `p`, the hook) in the page and returns its JSON value. */
export function hook(page) {
  return (expr, ms = 60000) =>
    page.evaluate(`(async () => { const p = window.__ws.play; const v = await (${expr}); return JSON.stringify(v === undefined ? null : v); })()`, ms).then((s) => JSON.parse(s));
}

/**
 * Chrome's screencast of the page: every composited frame as a JPEG (quality 85, the
 * viewport's CSS size), acknowledged at once so Chrome keeps sending. `onFrame` sees each
 * one; `next(after)` resolves with the first frame swapped at or after epoch ms `after`.
 */
export async function startScreencast(page, { width = 1440, height = 900, quality = 85, onFrame } = {}) {
  let latest = null;
  let count = 0;
  const waiters = [];
  const off = page.on((method, params) => {
    if (method !== "Page.screencastFrame") return;
    page.send("Page.screencastFrameAck", { sessionId: params.sessionId }).catch(() => {});
    const frame = { buf: Buffer.from(params.data, "base64"), ts: params.metadata.timestamp * 1000, n: count++ };
    latest = frame;
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (frame.ts >= waiters[i].after) {
        waiters[i].resolve(frame);
        waiters.splice(i, 1);
      }
    }
    onFrame?.(frame);
  });
  await page.send("Page.startScreencast", { format: "jpeg", quality, maxWidth: width, maxHeight: height, everyNthFrame: 1 });
  return {
    latest: () => latest,
    count: () => count,
    next(after = Date.now(), timeoutMs = 5000) {
      if (latest && latest.ts >= after) return Promise.resolve(latest);
      return new Promise((resolve, reject) => {
        const w = { after, resolve };
        waiters.push(w);
        setTimeout(() => {
          const i = waiters.indexOf(w);
          if (i >= 0) {
            waiters.splice(i, 1);
            reject(new Error(`no screencast frame after ${after} within ${timeoutMs} ms`));
          }
        }, timeoutMs);
      });
    },
    async stop() {
      try {
        await page.send("Page.stopScreencast");
      } catch {}
      off();
    },
  };
}

/**
 * An H.264 video of the screencast at a constant frame rate: each tick writes the latest
 * frame as many times as the wall clock asks for, so the video lasts exactly as long as
 * the walk. Encoded on the media engine (VideoToolbox), so it costs the game almost nothing.
 */
export function videoWriter(file, { fps = 30, bitrate = "8M" } = {}) {
  const proc = spawn(FFMPEG, ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(fps), "-i", "-", "-c:v", "h264_videotoolbox", "-b:v", bitrate, "-pix_fmt", "yuv420p", "-movflags", "+faststart", file], {
    stdio: ["pipe", "ignore", "pipe"],
  });
  let err = "";
  proc.stderr.on("data", (d) => (err += d));
  let t0 = 0;
  let written = 0;
  let latest = null;
  let timer = null;
  const pump = () => {
    if (!latest || !t0) return;
    const want = Math.floor((performance.now() - t0) / (1000 / fps));
    while (written < want) {
      proc.stdin.write(latest);
      written++;
    }
  };
  return {
    start() {
      t0 = performance.now();
      timer = setInterval(pump, 1000 / fps / 2);
    },
    frame(buf) {
      latest = buf;
    },
    async stop() {
      clearInterval(timer);
      pump();
      proc.stdin.end();
      await new Promise((r) => proc.on("close", r));
      return { frames: written, seconds: written / fps, err: err.trim() };
    },
  };
}

/** What the Mac was doing, for a timing run's record: power (source, watts, battery), load,
 *  and the five busiest processes. */
export function power() {
  const sh = (c) => {
    try {
      return execSync(c, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    } catch {
      return null;
    }
  };
  return {
    at: new Date().toISOString(),
    batt: sh("pmset -g batt")?.split("\n").pop() ?? null,
    ac: sh("pmset -g ac")?.split("\n")[0] ?? null,
    load: loadavg(),
    top: sh("ps -Ao pcpu,comm -r")?.split("\n").slice(1, 6).map((l) => l.trim()) ?? null,
  };
}

/** A stand-in for navigator.getGamepads (installed before the page loads; window.__padStub
 *  holds its sticks and buttons), so the game reads it as it reads a real pad. */
export const PAD_STUB = `(() => {
  const st = { on: false, axes: [0, 0, 0, 0], buttons: new Array(17).fill(false) };
  window.__padStub = st;
  navigator.getGamepads = () => [st.on ? {
    id: "stub (STANDARD GAMEPAD)", index: 0, connected: true, mapping: "standard", timestamp: performance.now(),
    axes: st.axes.slice(), buttons: st.buttons.map((p) => ({ pressed: p, touched: p, value: p ? 1 : 0 })),
  } : null];
})();`;

export function percentile(xs, q) {
  if (!xs.length) return NaN;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((q / 100) * (s.length - 1))))];
}
export const median = (xs) => {
  if (!xs.length) return NaN;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The pass labels' budget lines (src/engine/perf.ts budgetLines). */
export function budgetLines(t) {
  const g = { scene: 0, sky: 0, post: 0, other: 0, total: 0 };
  for (const [k, v] of Object.entries(t)) {
    if (k === "world" || k === "flowers:cull" || k === "shadow") g.scene += v;
    else if (k === "sky") g.sky += v;
    else if (k.startsWith("post:")) g.post += v;
    else g.other += v;
    g.total += v;
  }
  return g;
}
