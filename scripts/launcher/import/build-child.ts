/**
 * Build the isolated import process as ONE self-contained file, so the sandbox needs to expose
 * only that file and the Node runtime (not the repository or node_modules).
 *
 *   node scripts/launcher/import/build-child.ts      → scripts/launcher/.build/import-child.mjs (+ .sha256)
 *
 * The launcher refuses website import when the file is missing or its digest does not match.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { build } from "vite";
import { importCodecBytes } from "./optimise-build.ts";

const ROOT = path.resolve(import.meta.dirname, "../../..");
export const CHILD_DIR = path.join(ROOT, "scripts/launcher/.build");
export const CHILD_FILE = path.join(CHILD_DIR, "import-child.mjs");

if (import.meta.main) {
  await build({
    configFile: false, logLevel: "warn", publicDir: false, root: ROOT,
    ssr: { noExternal: true, target: "node" },
    build: {
      ssr: path.join(import.meta.dirname, "child.ts"), outDir: CHILD_DIR, emptyOutDir: true, minify: false, target: "node24",
      rollupOptions: { output: { format: "esm", entryFileNames: "import-child.mjs", codeSplitting: false } as never },
    },
    // IMP-1B: the pinned jSquash WebAssembly codecs are embedded (no runtime file reads).
    plugins: [importCodecBytes()],
  });
  const digest = createHash("sha256").update(readFileSync(CHILD_FILE)).digest("hex");
  writeFileSync(`${CHILD_FILE}.sha256`, `${digest}\n`);
  console.log(`import child: ${path.relative(ROOT, CHILD_FILE)} sha256 ${digest}`);
}
