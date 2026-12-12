import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// The viewer is a static app: `npm run build` writes viewer/dist, which can be
// hosted anywhere or served by `codeatlas view`. Paths are relative so it works
// from any folder.
export default defineConfig({
  base: "./",
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        gallery: resolve(import.meta.dirname, "gallery.html"),
      },
    },
  },
  server: {
    // During development, API calls go to a running `codeatlas view --no-open --port 8765`.
    proxy: {
      "/api": "http://127.0.0.1:8765",
      "/atlas": "http://127.0.0.1:8765",
      "/plugins": "http://127.0.0.1:8765",
    },
  },
  test: { environment: "node", include: ["tests/**/*.test.ts"] },
});
