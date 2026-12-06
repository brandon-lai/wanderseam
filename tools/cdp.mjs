// Dependency-free Chrome DevTools Protocol driver for Wanderseam's captures and
// timings. Adapted from the build skill's probe.mjs, with what this project
// needs on top: device pixel ratio, a real GPU with WebGPU switched on, headed
// mode as a fallback, viewport-only screenshots, waiting on window.__ws.ready
// instead of a fixed sleep, and several pages per Chrome launch.
//
// Library:
//   const b = await launch({ gpu: true, headed: false });
//   const p = await b.page({ width: 1440, height: 900, dpr: 2, reduced: false });
//   await p.goto(url); await p.waitFor("window.__ws?.ready"); await p.shot(file);
//   await b.close();
//
// CLI (one page):
//   GPU=1 DPR=2 W=1170 H=658 SHOT=out.png node tools/cdp.mjs <url> '<expr>'
//   HEADED=1 runs a visible Chrome; REDUCED=1 emulates prefers-reduced-motion.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ gpu = true, headed = false, webgl = true, windowSize = [1600, 1000], forceDpr = 0 } = {}) {
  const port = 9200 + Math.floor(Math.random() * 700);
  const profile = mkdtempSync(join(tmpdir(), "ws-cdp-"));
  const flags = [
    ...(headed ? [] : ["--headless=new"]),
    ...(gpu
      ? [
          "--use-angle=metal",
          "--enable-gpu",
          "--ignore-gpu-blocklist",
          "--enable-unsafe-webgpu",
          // Unquantized timestamp queries, so per-pass GPU timings are exact.
          "--enable-webgpu-developer-features",
        ]
      : webgl
        ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--use-gl=angle"]
        : ["--disable-gpu", "--disable-webgl", "--disable-3d-apis"]),
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    `--window-size=${windowSize[0]},${windowSize[1]}`,
    ...(forceDpr ? [`--force-device-scale-factor=${forceDpr}`] : []),
    "about:blank",
  ];
  const logFd = process.env.CHROME_LOG ? (await import("node:fs")).openSync(process.env.CHROME_LOG, "w") : "ignore";
  if (process.env.CHROME_LOG) flags.splice(flags.length - 1, 0, "--enable-logging=stderr", "--v=0");
  const chrome = spawn(CHROME, flags, { stdio: ["ignore", logFd, logFd] });
  // Chrome dies with this process however it ends (a thrown error, Ctrl-C, a kill), so no
  // headless browser is left rendering in the background of later timings.
  const reap = () => {
    if (chrome.exitCode === null) chrome.kill("SIGKILL");
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
  };
  process.once("exit", reap);
  for (const [sig, n] of [["SIGINT", 2], ["SIGTERM", 15], ["SIGHUP", 1]])
    process.once(sig, () => {
      reap();
      process.exit(128 + n);
    });

  let version;
  for (let i = 0; i < 80; i++) {
    try {
      version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      break;
    } catch {
      await sleep(250);
    }
  }
  if (!version) {
    chrome.kill();
    throw new Error("Chrome never opened its debugging port");
  }

  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(`${msg.error.message} ${msg.error.data ?? ""}`)) : resolve(msg.result);
    } else if (msg.method) {
      for (const l of listeners) l(msg);
    }
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  async function page({ width = 1440, height = 900, dpr = 1, reduced = false } = {}) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const s = (m, p) => send(m, p, sessionId);
    const logs = [];
    listeners.add((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === "Runtime.consoleAPICalled") {
        logs.push(`[${msg.params.type}] ` + msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
      } else if (msg.method === "Runtime.exceptionThrown") {
        logs.push(`[exception] ${msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text}`);
      }
    });
    await s("Page.enable");
    await s("Runtime.enable");
    await s("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: width < 700 });
    if (reduced) {
      await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    }
    const evaluate = async (expression, timeoutMs = 30000) => {
      let timer;
      const r = await Promise.race([
        s("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }),
        new Promise((_, rej) => {
          timer = setTimeout(() => rej(new Error(`evaluate timed out after ${timeoutMs} ms: ${expression.slice(0, 80)}\n${logs.slice(-20).join("\n")}`)), timeoutMs);
        }),
      ]).finally(() => clearTimeout(timer));
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    return {
      targetId,
      logs,
      send: s,
      evaluate,
      /** Calls fn(method, params) for every CDP event on this page (e.g. Page.screencastFrame);
       *  returns a function that stops listening. */
      on(fn) {
        const l = (msg) => {
          if (msg.sessionId === sessionId) fn(msg.method, msg.params);
        };
        listeners.add(l);
        return () => listeners.delete(l);
      },
      async goto(url) {
        await s("Page.navigate", { url });
      },
      async waitFor(expr, timeoutMs = 60000) {
        const t0 = Date.now();
        while (Date.now() - t0 < timeoutMs) {
          try {
            if (await evaluate(`!!(${expr})`, 5000)) return true;
          } catch (e) {
            // The page is still loading, or its main thread is busy.
            if (process.env.DEBUG) console.error(String(e).slice(0, 200));
          }
          await sleep(100);
        }
        throw new Error(`timed out waiting for ${expr}\n${logs.slice(-20).join("\n")}`);
      },
      async shot(file, { format = "png", quality } = {}) {
        const r = await s("Page.captureScreenshot", {
          format,
          ...(quality ? { quality } : {}),
          captureBeyondViewport: false,
          fromSurface: true,
        });
        const buf = Buffer.from(r.data, "base64");
        if (file) writeFileSync(file, buf);
        return buf;
      },
      // Saves window.__ws.grab()'s PNG. It comes over in 1 MB slices, because a single
      // multi-megabyte Runtime.evaluate reply (6 MB at DPR 2) stalls the session.
      async grab(file, timeoutMs = 120000) {
        const n = await evaluate("window.__ws.grab().then((d) => ((window.__wsGrab = d), d.length))", timeoutMs);
        let d = "";
        for (let i = 0; i < n; i += 1 << 20) d += await evaluate(`window.__wsGrab.slice(${i}, ${i + (1 << 20)})`);
        await evaluate("delete window.__wsGrab");
        const buf = Buffer.from(d.slice(d.indexOf(",") + 1), "base64");
        if (file) writeFileSync(file, buf);
        return buf;
      },
      async close() {
        await send("Target.closeTarget", { targetId });
      },
    };
  }

  async function close() {
    try {
      ws.close();
    } catch {}
    chrome.kill();
    await sleep(300);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
  }

  return { page, close, send, version: version.Browser };
}

// CLI: one page, one expression, optional screenshot.
if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , url, expr = '"ok"'] = process.argv;
  const env = process.env;
  const b = await launch({ gpu: !!env.GPU, headed: !!env.HEADED, webgl: env.NOGL ? false : true });
  try {
    const p = await b.page({
      width: +(env.W ?? 1440),
      height: +(env.H ?? 900),
      dpr: +(env.DPR ?? 1),
      reduced: !!env.REDUCED,
    });
    await p.goto(url);
    if (env.WAIT !== "0") await p.waitFor(env.WAIT ?? "window.__ws && window.__ws.ready", +(env.TIMEOUT ?? 60000));
    if (env.PRE) await p.evaluate(env.PRE);
    if (env.SETTLE_MS) await sleep(+env.SETTLE_MS);
    const value = await p.evaluate(expr);
    if (env.SHOT) await p.shot(env.SHOT, { format: env.SHOT.endsWith(".jpg") ? "jpeg" : "png", quality: env.SHOT.endsWith(".jpg") ? 92 : undefined });
    console.log(JSON.stringify({ browser: b.version, value, logs: p.logs.slice(-30) }, null, 2));
  } finally {
    await b.close();
  }
}
