/**
 * IMP-1B: child-side image evidence → unresolved-image records (shared/unresolved-images.ts).
 * Runs only in the isolated import process (and detached tests). Identity material (digests,
 * canonical supplied paths, remote references) stays INTERNAL: it is hashed, domain separated,
 * into an inert `res_<sha256>` and never copied into a record, a project or a log.
 */
import {
  IMAGE_DIAGNOSTIC_LIMITS,
  actionsFor,
  aggregateState,
  checkDimensions,
  checkImageReferences,
  checkRatio,
  isDecorativeReason,
  nativeComponentIndex,
  sanitiseImageLabel,
  sharedCount,
  type ComponentRef,
  type Dimensions,
  type ImageReason,
  type UnresolvedImage,
} from "../../../shared/unresolved-images.ts";
import type { Resource } from "./model.ts";

/** Internal identity of what a finding is about. Never leaves this module unhashed. */
export type Identity =
  | { kind: "bytes"; digest: string }
  | { kind: "local"; path: string }
  | { kind: "remote"; reference: string }
  | { kind: "occurrence"; document: string; occurrence: string }
  | { kind: "css"; document: string; value: string }
  | { kind: "svg"; document: string; digest: string }
  | { kind: "icon"; document: string; name: string };

/** Classification of one primary raster reference, decided where the resource was discovered. */
export interface ImageCheck {
  /** null = a validated raster asset exists for this reference. */
  reason: Exclude<ImageReason, "unsupported_css_background" | "missing_font_icon"> | null;
  identity: Identity;
  dimensions: Dimensions | null;
}

/** One observation, produced at conversion time with the real native component (if any). */
export interface SourceEvidence {
  reason: ImageReason;
  identity: Identity;
  /** The importer's `source-N` element id, or null for an unbound declaration. */
  sourceNode: string | null;
  section: string;
  /** Primary raster reference of an <img> (owns a placeholder), vs an extra/omitted observation. */
  primary: boolean;
  alt?: string;
  dimensions?: Dimensions | null;
  ratio?: number | null;
}

export class ImageDiagnosticsError extends Error {
  constructor() {
    super("Image diagnostics exceed limits or are inconsistent.");
  }
}
const fail = (): never => {
  throw new ImageDiagnosticsError();
};
const SHA = /^[a-f0-9]{64}$/;

const svgRef = (ref: string) => /^data:image\/svg\+xml(?:[;,]|$)/i.test(ref) || /\.svgz?(?:[?#]|$)/i.test(ref);
const unsupportedHint = (ref: string) =>
  /^data:image\/(?:avif|bmp|tiff?|heic|heif|x-icon|vnd\.microsoft\.icon|jxl)(?:[;,]|$)/i.test(ref) || /\.(?:avif|bmp|tiff?|heic|heif|ico|jxl)(?:[?#]|$)/i.test(ref);
function knownUnsupportedSignature(bytes: Uint8Array): boolean {
  // Recognisable signatures are diagnostic hints only, never validation of an image.
  const starts = (...prefix: number[]) => prefix.every((b, i) => bytes[i] === b);
  if (starts(0x42, 0x4d) || starts(0x49, 0x49, 0x2a, 0) || starts(0x4d, 0x4d, 0, 0x2a) || starts(0, 0, 1, 0)) return true;
  if (bytes.length < 12) return false;
  const brand = String.fromCharCode(...bytes.subarray(4, 12));
  return /^ftyp(?:avif|avis|heic|heix|mif1)$/.test(brand);
}

/**
 * Classify a discovered primary raster reference. Hints can only CLASSIFY a failure; they never
 * let anything past the native sniffer. An unrecognised byte stream is `invalid_image`, not proof
 * of an unsupported format. The native sniffer does not distinguish zero dimensions from too
 * large dimensions, so a "dimensions" refusal is conservatively `invalid_image`.
 */
export function classifyRaster(resource: Resource, ref: string, canonicalPath: string | undefined, bytes: Uint8Array | undefined, occurrence: { document: string; occurrence: string }): ImageCheck {
  const identity: Identity = resource.sha256 !== undefined ? { kind: "bytes", digest: resource.sha256 }
    : canonicalPath !== undefined ? { kind: "local", path: canonicalPath }
    : resource.origin === "external" ? { kind: "remote", reference: ref }
    : { kind: "occurrence", ...occurrence };
  const declared = resource.declaredWidth !== undefined && resource.declaredHeight !== undefined ? { width: resource.declaredWidth, height: resource.declaredHeight } : null;
  const intrinsic = resource.width !== undefined && resource.height !== undefined ? { width: resource.width, height: resource.height } : declared;
  const dimensions = checkDimensions(intrinsic) ? intrinsic : null;
  if (resource.asset !== undefined) return { reason: null, identity, dimensions };
  if (svgRef(ref)) return { reason: "unsupported_svg", identity, dimensions: null };
  if (resource.origin === "external") return { reason: "unresolved_remote_image", identity, dimensions: null };
  if (resource.reason === "too-large" || resource.reason === "too-many-pixels" || resource.reason === "too-many-frames") return { reason: "oversized_image", identity, dimensions };
  if (resource.reason === "empty" || resource.reason === "dimensions") return { reason: "invalid_image", identity, dimensions: null };
  if (unsupportedHint(ref) || (bytes !== undefined && knownUnsupportedSignature(bytes))) return { reason: "unsupported_format", identity, dimensions: null };
  if (resource.origin === "local" && resource.sha256 === undefined) return { reason: "missing_local_image", identity, dimensions: null };
  return { reason: "invalid_image", identity, dimensions: null };
}

/** Recognise only a literal numeric ratio or a pair of positive literal numbers; never evaluate CSS. */
export function authoredAspectRatio(value: string | undefined, width: string | undefined, height: string | undefined): number | null {
  const numeric = (v: string | undefined): number | null => {
    if (v === undefined || v.length > 32 || !/^\s*[0-9]+(?:\.[0-9]+)?\s*$/.test(v)) return null;
    const n = Number(v);
    return checkRatio(n) ? n : null;
  };
  if (value !== undefined && value.length <= 64) {
    const parts = value.split("/");
    if (parts.length === 2) {
      const w = numeric(parts[0]);
      const h = numeric(parts[1]);
      if (w !== null && h !== null && checkRatio(w / h)) return w / h;
    } else {
      const n = numeric(value);
      if (n !== null) return n;
    }
  }
  const w = numeric(width);
  const h = numeric(height);
  return w !== null && h !== null && checkRatio(w / h) ? w / h : null;
}

function identityParts(i: Identity): readonly string[] {
  const doc = (d: string) => (d.length > 2048 ? fail() : d);
  switch (i.kind) {
    case "bytes":
      return SHA.test(i.digest) ? [i.kind, i.digest] : fail();
    case "local":
      return i.path.length <= 2048 ? [i.kind, i.path] : fail();
    case "remote":
      return i.reference.length <= 2 * 1024 * 1024 ? [i.kind, i.reference] : fail();
    case "occurrence":
      return [i.kind, doc(i.document), /^finding-[1-9][0-9]{0,5}$/.test(i.occurrence) ? i.occurrence : fail()];
    case "css":
      return i.value.length <= 4096 ? [i.kind, doc(i.document), i.value] : fail();
    case "svg":
      return SHA.test(i.digest) ? [i.kind, doc(i.document), i.digest] : fail();
    case "icon":
      return i.name.length <= 256 ? [i.kind, doc(i.document), i.name] : fail();
  }
}

export type Sha256Hex = (bytes: Uint8Array) => Promise<string>;
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
function common<T>(values: readonly (T | null)[], equal: (a: T, b: T) => boolean): T | null {
  const first = values[0];
  return first != null && values.every((v) => v != null && equal(first, v)) ? first : null;
}

/**
 * Bind observations to the ACTUAL components of the converted project (never predicted ids),
 * group them by resource and build validated records. Throws ImageDiagnosticsError on any budget
 * overflow or inconsistency (the conversion is then refused, never silently truncated).
 */
export async function mapImageDiagnostics(evidence: readonly SourceEvidence[], projectData: Readonly<Record<string, unknown>>, placeholders: number, sha256Hex: Sha256Hex, identities?: Map<string, Identity>): Promise<UnresolvedImage[]> {
  if (evidence.length > IMAGE_DIAGNOSTIC_LIMITS.totalRefs) return fail();
  const index = nativeComponentIndex(projectData) ?? fail();
  const groups = new Map<string, { key: string; reason: ImageReason; refs: ComponentRef[]; labels: string[]; dims: (Dimensions | null)[]; ratios: (number | null)[] }>();
  const encoder = new TextEncoder();
  for (const [n, e] of evidence.entries()) {
    const sourceRef = `finding-${n + 1}`;
    let componentId = e.sourceNode === null ? null : `imp-${e.sourceNode}`;
    const native = componentId === null ? undefined : index.get(componentId);
    if (native === undefined) componentId = null;
    let state: ComponentRef["state"] = "omitted";
    if (!isDecorativeReason(e.reason)) {
      if (!native?.image) componentId = null;
      else if (e.primary && !native.hasAsset) state = "placeholder";
      else if (e.reason === "unsupported_responsive_image" && native.hasAsset) state = "fallback_present";
      else if (e.reason !== "unsupported_responsive_image") componentId = null;
    }
    // Separate the same bytes used in different unsupported roles.
    const key = JSON.stringify(["openweb-imp1b-resource-v1", e.reason, ...identityParts(e.identity)]);
    const digest = await sha256Hex(encoder.encode(key));
    if (!SHA.test(digest)) return fail();
    const resourceId = `res_${digest}`;
    let g = groups.get(resourceId);
    if (g === undefined) {
      g = { key, reason: e.reason, refs: [], labels: [], dims: [], ratios: [] };
      groups.set(resourceId, g);
    } else if (g.key !== key) return fail();
    g.refs.push({ componentId, sourceRef, sectionLabel: e.section, state });
    identities?.set(resourceId, e.identity);
    g.labels.push(sanitiseImageLabel(e.alt, e.reason));
    g.dims.push(checkDimensions(e.dimensions) ? { width: e.dimensions.width, height: e.dimensions.height } : null);
    g.ratios.push(checkRatio(e.ratio) ? e.ratio : null);
  }
  if (groups.size > IMAGE_DIAGNOSTIC_LIMITS.records) return fail();
  const out: unknown[] = [];
  for (const [resourceId, g] of [...groups].sort(([a], [b]) => order(a, b))) {
    const refs = g.refs.sort((a, b) => order(a.sourceRef, b.sourceRef));
    out.push({
      resourceId, reason: g.reason, altOrLabel: [...g.labels].sort(order)[0], componentRefs: refs,
      originalDimensions: common(g.dims, (a, b) => a.width === b.width && a.height === b.height),
      intendedAspectRatio: common(g.ratios, (a, b) => a === b),
      placeholderState: aggregateState(refs), sharedReferenceCount: sharedCount(refs), supportedActions: actionsFor(g.reason, refs),
    });
  }
  if (!checkImageReferences(out, projectData, placeholders)) return fail();
  return out as UnresolvedImage[];
}
