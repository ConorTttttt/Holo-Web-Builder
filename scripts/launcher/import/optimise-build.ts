/**
 * Build-time only: embed the four pinned jSquash WebAssembly binaries into the bundled import
 * child (one self-contained file; nothing is read at run time). Each binary is checked for the
 * WebAssembly magic and a size bound; their digests are part of the child digest that the
 * launcher's self-test pins (host.ts).
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Plugin } from "vite";

const require = createRequire(import.meta.url);
export const CODEC_WASM = {
  pngWasm: "@jsquash/png/codec/pkg/squoosh_png_bg.wasm",
  oxiWasm: "@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm",
  webpEncWasm: "@jsquash/webp/codec/enc/webp_enc.wasm",
  webpDecWasm: "@jsquash/webp/codec/dec/webp_dec.wasm",
} as const;

export function importCodecBytes(): Plugin {
  const id = "virtual:import-codec-bytes";
  const resolved = "\0" + id;
  return {
    name: "import-codec-bytes",
    resolveId: (s) => (s === id ? resolved : null),
    load(s) {
      if (s !== resolved) return null;
      return Object.entries(CODEC_WASM).map(([name, p]) => {
        const b = readFileSync(require.resolve(p));
        if (b.length < 8 || b.length > 16 * 1024 * 1024 || b.readUInt32LE(0) !== 0x6d736100) throw new Error("Invalid bundled WASM");
        return `export const ${name}=${JSON.stringify(b.toString("base64"))};`;
      }).join("\n");
    },
  };
}
