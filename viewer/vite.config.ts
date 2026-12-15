import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import { notices } from "./notices";

// The viewer is a static app: `npm run build` writes viewer/dist, which can be
// hosted anywhere or served by `codeatlas view`. Paths are relative so it works
// from any folder.
export default defineConfig({
  base: "./",
  plugins: [notices()],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        gallery: resolve(import.meta.dirname, "gallery.html"),
        tuner: resolve(import.meta.dirname, "tuner.html"),
      },
    },
  },
  server: {
    // During development, API calls go to a running `codeatlas view --no-open --port 8765`.
    // changeOrigin sends Host 127.0.0.1:8765: the server answers only its own names.
    proxy: {
      "/api": { target: "http://127.0.0.1:8765", changeOrigin: true },
      "/atlas": { target: "http://127.0.0.1:8765", changeOrigin: true },
      "/plugins": { target: "http://127.0.0.1:8765", changeOrigin: true },
    },
  },
  test: { environment: "node", include: ["tests/**/*.test.ts"] },
});
