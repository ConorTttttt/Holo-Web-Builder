/**
 * IMP-1B: the `optimise` operation of the transient import protocol (v2, shared/import-protocol.ts
 * frames it). One oversized STILL raster of the CURRENT reviewed selection → one proposal per
 * fresh attempt. Pure and erasable TypeScript; shared by the launcher, the isolated child and the
 * browser. Not a persistent format.
 *
 * Binding: the request names the selected source document, the supplied files, an inert resource
 * id from the convert response and (after the first reply) the full original SHA-256. The child
 * re-derives the resource from those bytes only (no path, URL or other input), so a resource id
 * can only ever select an oversized raster of the selection under review.
 *
 * Response payload = original bytes ++ candidate bytes (quarantined review data, never an editor
 * asset until the person approves). Exact key sets, closed enums and semantic consistency checks
 * apply at every boundary (child output, launcher, browser).
 */
export const OPT = Object.freeze({
  /** Native inclusive asset cap: a proposal must not exceed it. */
  assetBytes: 1_048_576,
  /** Optimiser input cap (operation specific; smaller than the import transport). */
  inputBytes: 2_097_152,
  maxSide: 4096,
  maxPixels: 4_194_304,
  maxChunks: 4096,
  qualityMax: 95,
});
export const MODES = ["png-lossless", "webp-lossless", "webp-lossy"] as const;
export type Mode = (typeof MODES)[number];
export type Format = "png" | "webp";
export type Alpha = "opaque" | "transparent";
export interface Dimensions {
  width: number;
  height: number;
}
export interface ImageFacts extends Dimensions {
  format: Format;
  bytes: number;
  transparency: Alpha;
  /** Colour signalling present (ICC profile, gamma, chromaticities, sRGB intent, cICP …). */
  colourProfile: boolean;
  /** Other ancillary metadata present (text, EXIF, XMP, time, physical density …). */
  metadata: boolean;
  animation: false;
}
export interface Proposal {
  mode: Mode;
  original: ImageFacts;
  proposed: ImageFacts;
  sha256: string;
  reductionPercent: number;
  /** Exact 8-bit RGBA equality of the two decoded rasters, INCLUDING RGB under alpha 0. */
  pixelEqualityVerified: boolean;
  transparencyChange: "unchanged" | "changed" | "resampled";
  colourProfileChange: "removed" | "none";
  metadataChange: "removed" | "none";
  animationChange: "none";
  resized: boolean;
}
export const REASONS = ["resource_unavailable", "invalid_image", "unsupported_image", "not_oversized", "input_limit", "output_limit", "pixel_mismatch", "invalid_resize", "codec_failure"] as const;
export type Reason = (typeof REASONS)[number];

/** Extra request header fields of `op: "optimise"` (beside v, op, attempt, source, files). */
export interface OptimiseFields {
  resourceId: string;
  /** null on the first request for a resource; afterwards the digest the first reply proved. */
  originalSha256: string | null;
  mode: Mode;
  maxSide: number | null;
  quality: number | null;
}
interface Base {
  v: 2;
  op: "optimise";
  attempt: string;
  resourceId: string;
}
export type OptimiseResponseHeader = Base &
  (
    | { state: "ready"; originalSha256: string; proposal: Proposal; originalBytes: number; candidateBytes: number; reason: null }
    | { state: "rejected" | "failed"; originalSha256: string | null; proposal: null; originalBytes: 0; candidateBytes: 0; reason: Reason }
  );

type Obj = Record<string, unknown>;
const plain = (o: unknown): o is Obj => typeof o === "object" && o !== null && !Array.isArray(o) && Object.getPrototypeOf(o) === Object.prototype;
export function exactKeys(o: unknown, keys: readonly string[]): o is Obj {
  return plain(o) && Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
}
const bounded = (x: unknown, min: number, max: number): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= min && x <= max;
const match = (x: unknown, r: RegExp): x is string => typeof x === "string" && r.test(x);
export const SHA256 = /^[a-f0-9]{64}$/;
export const RESOURCE = /^res_[a-f0-9]{64}$/;
const oneOf = <T extends string>(x: unknown, values: readonly T[]): x is T => typeof x === "string" && (values as readonly string[]).includes(x);
export function dimensionsOk(w: unknown, h: unknown): boolean {
  return bounded(w, 1, OPT.maxSide) && bounded(h, 1, OPT.maxSide) && (w as number) * (h as number) <= OPT.maxPixels;
}

/** Validate the optimise-specific request fields (the generic header is checked by the caller). */
export function checkOptimiseFields(x: Obj): boolean {
  if (!match(x["resourceId"], RESOURCE) || !(x["originalSha256"] === null || match(x["originalSha256"], SHA256))) return false;
  if (!oneOf(x["mode"], MODES)) return false;
  if (!(x["maxSide"] === null || bounded(x["maxSide"], 1, OPT.maxSide))) return false;
  return x["mode"] === "webp-lossy" ? bounded(x["quality"], 1, OPT.qualityMax) : x["quality"] === null;
}

/** Proportional downscale bound (never upscale), at least 1 px per side. */
export function targetSize(w: number, h: number, maxSide: number | null): Dimensions {
  if (maxSide === null || Math.max(w, h) <= maxSide) return { width: w, height: h };
  const scale = maxSide / Math.max(w, h);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}
export const reduction = (a: number, b: number): number => Math.round(((a - b) / a) * 10_000) / 100;

function facts(x: unknown, minBytes: number, maxBytes: number): x is ImageFacts {
  return exactKeys(x, ["format", "width", "height", "bytes", "transparency", "colourProfile", "metadata", "animation"]) &&
    oneOf(x["format"], ["png", "webp"] as const) && dimensionsOk(x["width"], x["height"]) && bounded(x["bytes"], minBytes, maxBytes) &&
    oneOf(x["transparency"], ["opaque", "transparent"] as const) && typeof x["colourProfile"] === "boolean" && typeof x["metadata"] === "boolean" && x["animation"] === false;
}

const RESPONSE_KEYS = ["v", "op", "attempt", "resourceId", "originalSha256", "state", "proposal", "originalBytes", "candidateBytes", "reason"] as const;
const PROPOSAL_KEYS = ["mode", "original", "proposed", "sha256", "reductionPercent", "pixelEqualityVerified", "transparencyChange", "colourProfileChange", "metadataChange", "animationChange", "resized"] as const;

/**
 * Validate a reply for THIS request: exact keys, binding (attempt, resource, original digest),
 * payload lengths, and the semantic consistency of the proposal (a resized image never claims
 * pixel equality; a lossless mode at original size MUST prove it; the proposed image carries no
 * profile or metadata; strictly smaller than the original and within the native cap). null =
 * protocol error (stale, foreign or malformed).
 */
export function checkOptimiseResponse(x: unknown, req: { attempt: string } & OptimiseFields, payloadLength: number): OptimiseResponseHeader | null {
  if (!exactKeys(x, RESPONSE_KEYS) || x["v"] !== 2 || x["op"] !== "optimise" || x["attempt"] !== req.attempt || x["resourceId"] !== req.resourceId) return null;
  if (x["state"] !== "ready") {
    if (!(x["state"] === "rejected" || x["state"] === "failed") || x["proposal"] !== null || x["originalBytes"] !== 0 || x["candidateBytes"] !== 0 || payloadLength !== 0 || !oneOf(x["reason"], REASONS)) return null;
    if (x["originalSha256"] !== req.originalSha256) return null;
    return x as unknown as OptimiseResponseHeader;
  }
  if (x["reason"] !== null || !match(x["originalSha256"], SHA256) || (req.originalSha256 !== null && x["originalSha256"] !== req.originalSha256)) return null;
  const ob = x["originalBytes"];
  const cb = x["candidateBytes"];
  if (!bounded(ob, OPT.assetBytes + 1, OPT.inputBytes) || !bounded(cb, 1, OPT.assetBytes) || cb >= ob || ob + cb !== payloadLength) return null;
  const p = x["proposal"];
  if (!exactKeys(p, PROPOSAL_KEYS) || p["mode"] !== req.mode || !facts(p["original"], OPT.assetBytes + 1, OPT.inputBytes) || !facts(p["proposed"], 1, OPT.assetBytes) || !match(p["sha256"], SHA256)) return null;
  const a = p["original"] as ImageFacts;
  const b = p["proposed"] as ImageFacts;
  if (a.bytes !== ob || b.bytes !== cb || b.format !== (req.mode === "png-lossless" ? "png" : "webp") || b.colourProfile || b.metadata) return null;
  if (p["reductionPercent"] !== reduction(ob, cb) || typeof p["pixelEqualityVerified"] !== "boolean" || typeof p["resized"] !== "boolean" || p["animationChange"] !== "none") return null;
  if (p["colourProfileChange"] !== (a.colourProfile ? "removed" : "none") || p["metadataChange"] !== (a.metadata ? "removed" : "none")) return null;
  if (!oneOf(p["transparencyChange"], ["unchanged", "changed", "resampled"] as const)) return null;
  const t = targetSize(a.width, a.height, req.maxSide);
  const resized = a.width !== b.width || a.height !== b.height;
  if (b.width !== t.width || b.height !== t.height || p["resized"] !== resized || (req.maxSide !== null && !resized)) return null;
  if (resized ? p["pixelEqualityVerified"] || p["transparencyChange"] !== "resampled" : p["transparencyChange"] === "resampled") return null;
  if (p["pixelEqualityVerified"] && (p["transparencyChange"] !== "unchanged" || a.transparency !== b.transparency)) return null;
  if (!resized && req.mode !== "webp-lossy" && !p["pixelEqualityVerified"]) return null;
  return x as unknown as OptimiseResponseHeader;
}
