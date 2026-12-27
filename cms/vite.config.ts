/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { siteRoot, siteStyles } from "./vite/site-styles.ts";

/**
 * The CMS is a static single-page app: `npm run build` writes it to dist/,
 * which wrangler.jsonc serves as static assets (no server code). `npm run dev`
 * serves it with hot reload at http://localhost:5173.
 */
export default defineConfig({
  plugins: [react(), siteStyles()],
  server: {
    // The site's styles and fonts are read from the rest of this repo (see
    // vite/site-styles.ts).
    fs: { allow: [".", siteRoot] },
  },
  optimizeDeps: {
    // Their wasm files are loaded relative to the module; pre-bundling would
    // break those URLs in dev.
    exclude: ["@jsquash/jpeg", "@jsquash/resize"],
  },
  build: {
    // The editor (TipTap, CodeMirror, Babel, remark) is heavy, but this is an
    // internal tool, so one large chunk is fine.
    chunkSizeWarningLimit: 4000,
  },
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
