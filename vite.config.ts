import { resolve } from "node:path";
import { defineConfig } from "vite";

// WS_ISOLATE=1 serves the page cross-origin isolated, so performance.now() steps by 5 µs
// instead of 100 µs: the speed walks' simulation timings use it. Production doesn't.
const isolate = process.env.WS_ISOLATE
  ? { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" }
  : undefined;

export default defineConfig({
  // three/addons import bare "three"; point it at the WebGPU build so one copy of the
  // core ships and nothing pulls in the WebGL1-era renderer.
  resolve: { alias: [{ find: /^three$/, replacement: "three/webgpu" }] },
  build: {
    target: "es2022",
    assetsInlineLimit: 0,
    // three's WebGPU build is about 1.5 MB; Rapier's compat build carries its WASM inline as
    // base64 (4.3 MB raw, 1.65 MB gzipped), loaded on its own after the first frame.
    chunkSizeWarningLimit: 4500,
    rolldownOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        notFound: resolve(import.meta.dirname, "404.html"),
      },
    },
  },
  // The world generator runs in a module worker (src/world/worker.ts).
  worker: { format: "es" },
  server: { host: "127.0.0.1", strictPort: true, headers: isolate },
  preview: { host: "127.0.0.1", strictPort: true, headers: isolate },
});
