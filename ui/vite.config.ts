import react from "@vitejs/plugin-react";
import path from "node:path";
import { defineConfig } from "vite";
import { SECURITY_HEADERS } from "../shared/csp.ts";

// Production build is served by the dev launcher (scripts/launcher/main.ts) with
// the same security headers. `vite preview` applies them too, so browser tests
// run under the real Content Security Policy. The Vite dev server (HMR) needs
// inline scripts and therefore does NOT apply the CSP; never test security there.
export default defineConfig({
  plugins: [react()],
  base: "/",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
  },
  server: { host: "127.0.0.1", strictPort: false, fs: { allow: [path.resolve(import.meta.dirname, "..")] } },
  preview: { host: "127.0.0.1", strictPort: true, headers: { ...SECURITY_HEADERS, "Cache-Control": "no-store" } },
});
