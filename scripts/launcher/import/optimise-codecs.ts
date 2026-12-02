/**
 * IMP-1B optimiser codecs, imported ONLY by the isolated child. Static, single-threaded jSquash
 * WebAssembly builds (PNG decode, OxiPNG, libwebp encode/decode). The four .wasm binaries are
 * embedded into the bundled child at build time (optimise-build.ts): no runtime file, network,
 * worker or native addon. Codec memory lives inside the child's cgroup (MemoryMax 512 MiB).
 */
import initPNG, { decode as pngDecode } from "@jsquash/png/codec/pkg/squoosh_png.js";
import initOxi, { optimise_raw } from "@jsquash/oxipng/codec/pkg/squoosh_oxipng.js";
import makeWebPEncoder from "@jsquash/webp/codec/enc/webp_enc.js";
import makeWebPDecoder from "@jsquash/webp/codec/dec/webp_dec.js";
import { defaultOptions } from "@jsquash/webp/meta.js";
import { pngWasm, oxiWasm, webpEncWasm, webpDecWasm } from "virtual:import-codec-bytes";
import { dimensionsOk, type Format, type Mode } from "../../../shared/optimise-protocol.ts";
import { Refusal } from "./optimise-container.ts";

export interface Raw {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
const bytes = (s: string) => Uint8Array.from(Buffer.from(s, "base64"));
// The Emscripten glue computes a file name at start-up even when instantiateWasm is supplied; the
// name is never read (instantiateWasm provides the embedded module), so no file access happens.
const noFile = (): string => "embedded.wasm";
type Factory<T> = (opts: Record<string, unknown>) => Promise<T>;
async function emscripten<T>(base64: string, factory: Factory<T>): Promise<T> {
  const mod = await WebAssembly.compile(bytes(base64));
  return factory({
    noInitialRun: true,
    locateFile: noFile,
    instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) {
      const instance = new WebAssembly.Instance(mod, imports);
      done(instance, mod);
      return instance.exports;
    },
  });
}
interface WebPEncoder { encode(data: Uint8Array, width: number, height: number, options: Record<string, number>): Uint8Array | null }
interface WebPDecoder { decode(data: Uint8Array): Raw | null }
let pngReady: Promise<unknown> | undefined;
let oxiReady: Promise<unknown> | undefined;
let encReady: Promise<WebPEncoder> | undefined;
let decReady: Promise<WebPDecoder> | undefined;

export async function decodeRGBA(format: Format, input: Uint8Array): Promise<Raw> {
  let raw: Raw | null;
  try {
    if (format === "png") {
      await (pngReady ??= initPNG(bytes(pngWasm)));
      raw = pngDecode(input) as Raw;
    } else {
      const dec = await (decReady ??= emscripten(webpDecWasm, makeWebPDecoder as unknown as Factory<WebPDecoder>));
      raw = dec.decode(input);
    }
  } catch {
    throw new Refusal("invalid_image");
  }
  if (!raw || !dimensionsOk(raw.width, raw.height) || !(raw.data instanceof Uint8ClampedArray) || raw.data.length !== raw.width * raw.height * 4) throw new Refusal("invalid_image");
  // Copy out of codec-owned memory (including non-zero-offset views).
  return { width: raw.width, height: raw.height, data: new Uint8ClampedArray(raw.data) };
}

export async function encodeRGBA(raw: Raw, mode: Mode, quality: number | null): Promise<Uint8Array> {
  if (mode === "png-lossless") {
    await (oxiReady ??= initOxi(bytes(oxiWasm)));
    // Raw RGBA in: no metadata can survive. optimize_alpha=false: RGB under alpha 0 is kept.
    return optimise_raw(raw.data, raw.width, raw.height, 3, false, false);
  }
  const enc = await (encReady ??= emscripten(webpEncWasm, makeWebPEncoder as unknown as Factory<WebPEncoder>));
  const lossless = mode === "webp-lossless";
  const out = enc.encode(new Uint8Array(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength), raw.width, raw.height, {
    ...(defaultOptions as unknown as Record<string, number>),
    lossless: lossless ? 1 : 0,
    exact: 1, // keep RGB under fully transparent pixels
    near_lossless: 100,
    quality: lossless ? 100 : quality!,
    method: lossless ? 6 : 4,
    thread_level: 0,
    alpha_quality: 100,
    pass: 1,
    low_memory: 0,
    target_size: 0,
    target_PSNR: 0,
  });
  if (!out) throw new Refusal("codec_failure");
  return new Uint8Array(out);
}
