import { resolve } from "node:path";
import { defineConfig } from "vite";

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
  server: { host: "127.0.0.1", strictPort: true },
  preview: { host: "127.0.0.1", strictPort: true },
});
