/**
 * IMP-1B optimiser core, run ONLY inside the isolated child: one oversized STILL raster → one
 * proposal. Decode (container-checked) → optional explicit downscale → encode → bound the output
 * BEFORE decoding it → native sniff + container check of the output → decode → exact 8-bit RGBA
 * comparison (including RGB under alpha 0) → typed report. Metadata and colour signalling are
 * stripped by construction (raw RGBA re-encoding) and reported. Nothing is persisted.
 */
import { createHash } from "node:crypto";
import { IMAGE_LIMITS, sniffImage } from "../../../shared/image-sniff.ts";
import { OPT, reduction, targetSize, type Alpha, type ImageFacts, type Mode, type Proposal, type Reason } from "../../../shared/optimise-protocol.ts";
import { inspectRaster, Refusal, type ContainerFacts } from "./optimise-container.ts";
import { decodeRGBA, encodeRGBA, type Raw } from "./optimise-codecs.ts";

export const sha256 = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
const alphaOf = (r: Raw): Alpha => {
  for (let i = 3; i < r.data.length; i += 4) if (r.data[i] !== 255) return "transparent";
  return "opaque";
};
const facts = (c: ContainerFacts, r: Raw, bytes: number): ImageFacts => ({ format: c.format, width: c.width, height: c.height, colourProfile: c.colourProfile, metadata: c.metadata, bytes, transparency: alphaOf(r), animation: false });
const view = (r: Raw) => Buffer.from(r.data.buffer, r.data.byteOffset, r.data.byteLength);
function sameAlpha(a: Raw, b: Raw): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  for (let i = 3; i < a.data.length; i += 4) if (a.data[i] !== b.data[i]) return false;
  return true;
}

/**
 * Explicit downsampling only (never crop or upscale): premultiplied-alpha bilinear filter, in
 * bounded JS. A resized proposal never claims pixel equality with the original.
 */
export function resizeRGBA(src: Raw, w: number, h: number): Raw {
  if (w === src.width && h === src.height) return src;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = Math.max(0, Math.min(src.width - 1, ((x + 0.5) * src.width) / w - 0.5));
      const sy = Math.max(0, Math.min(src.height - 1, ((y + 0.5) * src.height) / h - 0.5));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(x0 + 1, src.width - 1);
      const y1 = Math.min(y0 + 1, src.height - 1);
      const dx = sx - x0;
      const dy = sy - y0;
      const idx = [(y0 * src.width + x0) * 4, (y0 * src.width + x1) * 4, (y1 * src.width + x0) * 4, (y1 * src.width + x1) * 4];
      const wt = [(1 - dx) * (1 - dy), dx * (1 - dy), (1 - dx) * dy, dx * dy];
      let a = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k < 4; k++) {
        const i = idx[k]!;
        const wa = wt[k]! * src.data[i + 3]!;
        a += wa;
        r += wa * src.data[i]!;
        g += wa * src.data[i + 1]!;
        b += wa * src.data[i + 2]!;
      }
      const o = (y * w + x) * 4;
      out[o] = a ? r / a : 0;
      out[o + 1] = a ? g / a : 0;
      out[o + 2] = a ? b / a : 0;
      out[o + 3] = a;
    }
  }
  return { width: w, height: h, data: out };
}

async function decodeChecked(c: ContainerFacts, b: Uint8Array): Promise<Raw> {
  const r = await decodeRGBA(c.format, b);
  if (r.width !== c.width || r.height !== c.height || r.data.length !== c.width * c.height * 4) throw new Refusal("invalid_image");
  return r;
}

export type OptimiseOutcome = { ok: true; proposal: Proposal; candidate: Uint8Array } | { ok: false; reason: Reason; state: "rejected" | "failed" };

/** One proposal for `original` (already bound by the caller to the reviewed resource). */
export async function optimiseRaster(original: Uint8Array, mode: Mode, maxSide: number | null, quality: number | null): Promise<OptimiseOutcome> {
  try {
    if (original.length <= OPT.assetBytes) throw new Refusal("not_oversized");
    if (original.length > OPT.inputBytes) throw new Refusal("input_limit");
    const oc = inspectRaster(Buffer.from(original.buffer, original.byteOffset, original.byteLength));
    const orig = await decodeChecked(oc, original);
    const t = targetSize(orig.width, orig.height, maxSide);
    const resized = t.width !== orig.width || t.height !== orig.height;
    if (maxSide !== null && !resized) throw new Refusal("invalid_resize");
    const source = resizeRGBA(orig, t.width, t.height);
    const candidate = await encodeRGBA(source, mode, quality);
    // Bound the output before decoding it or building a reply (inclusive native cap).
    if (candidate.length === 0 || candidate.length > OPT.assetBytes || candidate.length > IMAGE_LIMITS.maxBytes || candidate.length >= original.length) throw new Refusal("output_limit");
    const native = sniffImage(candidate);
    const cc = inspectRaster(Buffer.from(candidate.buffer, candidate.byteOffset, candidate.byteLength), OPT.assetBytes);
    if (!native.ok || native.info.frames !== 1 || native.info.width !== t.width || native.info.height !== t.height || native.info.mime !== `image/${cc.format}` ||
      cc.metadata || cc.colourProfile || cc.format !== (mode === "png-lossless" ? "png" : "webp")) throw new Refusal("invalid_image");
    const cand = await decodeChecked(cc, candidate);
    // Exact raw 8-bit RGBA comparison, including RGB under fully transparent pixels.
    const pixelEqualityVerified = !resized && Buffer.compare(view(orig), view(cand)) === 0;
    if (!resized && mode !== "webp-lossy" && !pixelEqualityVerified) throw new Refusal("pixel_mismatch");
    // A lossless codec must reproduce the (resized) raster it was given exactly.
    if (mode !== "webp-lossy" && Buffer.compare(view(source), view(cand)) !== 0) throw new Refusal("pixel_mismatch");
    const proposal: Proposal = {
      mode, original: facts(oc, orig, original.length), proposed: facts(cc, cand, candidate.length), sha256: sha256(candidate),
      reductionPercent: reduction(original.length, candidate.length), pixelEqualityVerified, resized,
      transparencyChange: resized ? "resampled" : sameAlpha(orig, cand) ? "unchanged" : "changed",
      colourProfileChange: oc.colourProfile ? "removed" : "none", metadataChange: oc.metadata ? "removed" : "none", animationChange: "none",
    };
    return { ok: true, proposal, candidate };
  } catch (e) {
    const reason: Reason = e instanceof Refusal ? e.reason : "codec_failure";
    return { ok: false, reason, state: reason === "codec_failure" ? "failed" : "rejected" };
  }
}
