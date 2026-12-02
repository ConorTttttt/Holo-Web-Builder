/**
 * IMP-1B: unresolved-image diagnostics. The ONE transient wire contract (import protocol v2,
 * convert response) for images that a converted candidate could not include, plus the strict
 * guards used independently by the launcher host and the browser. Pure and erasable TypeScript,
 * no Node or DOM imports. Not a persistent format: nothing here is written to a project, backup,
 * export or release.
 *
 * Two groups that must never be confused:
 *   editable  (6 reasons) a raster the page needed; an editable native placeholder exists when the
 *             source <img> became an ow-image ("placeholder"), otherwise it was omitted or a valid
 *             fallback raster is present ("fallback_present", responsive alternatives only).
 *   decorative (3 reasons) SVG, CSS backgrounds/gradients and font icons. Notices only: never an
 *             editable placeholder and never an invented component id.
 *
 * Resource ids are `res_` + 64 lowercase hex: an INERT, deterministic, domain-separated digest of
 * internal identity material (bytes digest, canonical supplied path, remote reference or source
 * occurrence). It is a display/group key, never a URL, secret or authorisation. No source URL,
 * path, markup or CSS ever appears in a record. Labels come only from alt / aria-label text and
 * must pass a conservative plain-text grammar; section labels are generated ("Header 2").
 */
export const IMAGE_DIAGNOSTIC_LIMITS = {
  records: 512,
  totalRefs: 512,
  refsPerRecord: 512,
  label: 120,
  dimension: 0xffff_ffff,
} as const;

export const EDITABLE_REASONS = [
  "missing_local_image",
  "unresolved_remote_image",
  "oversized_image",
  "unsupported_format",
  "invalid_image",
  "unsupported_responsive_image",
] as const;
export const DECORATIVE_REASONS = ["unsupported_css_background", "unsupported_svg", "missing_font_icon"] as const;
export type EditableReason = (typeof EDITABLE_REASONS)[number];
export type DecorativeReason = (typeof DECORATIVE_REASONS)[number];
export type ImageReason = EditableReason | DecorativeReason;
export type ImageAction = "replace_local" | "optimise_oversized" | "dismiss_decorative";
export type RefState = "placeholder" | "fallback_present" | "omitted";
export type PlaceholderState = RefState | "mixed";
export type ResourceId = `res_${string}`;
export interface Dimensions {
  width: number;
  height: number;
}
export interface ComponentRef {
  /** A real native component id of the converted candidate, or null. Never fabricated. */
  componentId: string | null;
  /** Occurrence id generated per selected document (`finding-N`), not an HTML id. */
  sourceRef: string;
  sectionLabel: string;
  state: RefState;
}
interface RecordFields {
  resourceId: ResourceId;
  altOrLabel: string;
  componentRefs: ComponentRef[];
  originalDimensions: Dimensions | null;
  /** Canonical numeric width / height ratio (never a CSS expression), or null when unknown. */
  intendedAspectRatio: number | null;
  placeholderState: PlaceholderState;
  sharedReferenceCount: number;
}
export type UnresolvedImage = {
  [R in ImageReason]: RecordFields & {
    reason: R;
    supportedActions: R extends DecorativeReason ? ["dismiss_decorative"] : R extends "oversized_image" ? [] | ["replace_local", "optimise_oversized"] : [] | ["replace_local"];
  };
}[ImageReason];

const LIMIT = IMAGE_DIAGNOSTIC_LIMITS;
export const RESOURCE_ID = /^res_[a-f0-9]{64}$/;
const COMPONENT = /^imp-(?:source|text)-[1-9][0-9]{0,5}$/;
const SOURCE = /^finding-[1-9][0-9]{0,5}$/;
export const SECTION = /^(?:Document|Body|(?:Header|Nav|Main|Section|Article|Aside|Footer|Dialog|Form|Figure) [1-9][0-9]{0,5})$/;
// Conservative plain text: letters, marks, digits, spaces and a little sentence punctuation.
// URL, path, markup and CSS punctuation is never admitted; domain-like text is refused below.
const LABEL = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ,.'’&()-]*$/u;
// Domain-like text ("example.org") or function-call syntax ("url(x)") is refused as a label.
const DOMAIN_LIKE = /[\p{L}\p{N}]\.[\p{L}\p{N}]|[\p{L}\p{N}]\(/u;

export const isEditableReason = (v: unknown): v is EditableReason => typeof v === "string" && (EDITABLE_REASONS as readonly string[]).includes(v);
export const isDecorativeReason = (v: unknown): v is DecorativeReason => typeof v === "string" && (DECORATIVE_REASONS as readonly string[]).includes(v);
const plain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const exact = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
const matches = (v: unknown, re: RegExp): v is string => typeof v === "string" && re.test(v);
const positiveInt = (v: unknown, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 1 && v <= max;
export const validLabel = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= LIMIT.label && v === v.trim() && !/ {2}/.test(v) && LABEL.test(v) && !DOMAIN_LIKE.test(v);

export const FALLBACK_LABELS: Record<ImageReason, string> = {
  missing_local_image: "Image",
  unresolved_remote_image: "Image",
  oversized_image: "Image",
  unsupported_format: "Image",
  invalid_image: "Image",
  unsupported_responsive_image: "Image",
  unsupported_css_background: "Decorative background",
  unsupported_svg: "Vector graphic",
  missing_font_icon: "Font icon",
};

/** Plain-text label from alt / aria-label only. Anything unsafe falls back to a generic name. */
export function sanitiseImageLabel(raw: unknown, reason: ImageReason): string {
  const fallback = FALLBACK_LABELS[reason];
  if (typeof raw !== "string" || raw.length > 2048) return fallback;
  const text = raw.normalize("NFKC").replace(/[\t\r\n ]+/g, " ").trim();
  // Reject the whole input rather than turning a URL or markup into a plausible label.
  if (!LABEL.test(text) || DOMAIN_LIKE.test(text)) return fallback;
  const capped = [...text].slice(0, LIMIT.label).join("").trimEnd();
  return validLabel(capped) ? capped : fallback;
}
export function checkDimensions(v: unknown): v is Dimensions {
  return plain(v) && exact(v, ["width", "height"]) && positiveInt(v["width"], LIMIT.dimension) && positiveInt(v["height"], LIMIT.dimension);
}
export function checkRatio(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 1 / LIMIT.dimension && v <= LIMIT.dimension;
}
export function aggregateState(refs: readonly ComponentRef[]): PlaceholderState {
  const first = refs[0]?.state;
  return first !== undefined && refs.every((r) => r.state === first) ? first : "mixed";
}
/** Distinct native components (references without a component do not count). */
export function sharedCount(refs: readonly ComponentRef[]): number {
  return new Set(refs.flatMap((r) => (r.componentId === null ? [] : [r.componentId]))).size;
}
export function actionsFor(reason: ImageReason, refs: readonly ComponentRef[]): ImageAction[] {
  if (isDecorativeReason(reason)) return ["dismiss_decorative"];
  if (!refs.some((r) => r.state === "placeholder")) return [];
  return reason === "oversized_image" ? ["replace_local", "optimise_oversized"] : ["replace_local"];
}
function checkRef(v: unknown, reason: ImageReason): v is ComponentRef {
  if (!plain(v) || !exact(v, ["componentId", "sourceRef", "sectionLabel", "state"])) return false;
  if (!(v["componentId"] === null || matches(v["componentId"], COMPONENT)) || !matches(v["sourceRef"], SOURCE) || !matches(v["sectionLabel"], SECTION)) return false;
  if (isDecorativeReason(reason)) return v["state"] === "omitted";
  if (v["state"] === "placeholder") return v["componentId"] !== null;
  if (v["state"] === "fallback_present") return reason === "unsupported_responsive_image" && v["componentId"] !== null;
  return v["state"] === "omitted" && (v["componentId"] === null || reason === "unsupported_responsive_image");
}
export function checkUnresolvedImage(v: unknown): v is UnresolvedImage {
  if (!plain(v) || !exact(v, ["resourceId", "altOrLabel", "componentRefs", "reason", "originalDimensions", "intendedAspectRatio", "placeholderState", "sharedReferenceCount", "supportedActions"])) return false;
  const reason = v["reason"];
  if (!isEditableReason(reason) && !isDecorativeReason(reason)) return false;
  if (!matches(v["resourceId"], RESOURCE_ID) || !validLabel(v["altOrLabel"])) return false;
  if (!(v["originalDimensions"] === null || checkDimensions(v["originalDimensions"])) || !(v["intendedAspectRatio"] === null || checkRatio(v["intendedAspectRatio"]))) return false;
  const refs = v["componentRefs"];
  if (!Array.isArray(refs) || refs.length === 0 || refs.length > LIMIT.refsPerRecord) return false;
  const seen = new Set<string>();
  for (const ref of refs as unknown[]) {
    if (!checkRef(ref, reason) || seen.has(ref.sourceRef)) return false;
    seen.add(ref.sourceRef);
  }
  const checked = refs as ComponentRef[];
  if (v["placeholderState"] !== aggregateState(checked) || v["sharedReferenceCount"] !== sharedCount(checked)) return false;
  const expected = actionsFor(reason, checked);
  const actions = v["supportedActions"];
  return Array.isArray(actions) && actions.length === expected.length && expected.every((a, i) => actions[i] === a);
}
export function checkUnresolvedImages(v: unknown): v is UnresolvedImage[] {
  if (!Array.isArray(v) || v.length > LIMIT.records) return false;
  const resources = new Set<string>();
  const sources = new Set<string>();
  const placeholders = new Set<string>();
  let total = 0;
  let previous = "";
  for (const record of v as unknown[]) {
    if (!checkUnresolvedImage(record) || resources.has(record.resourceId)) return false;
    // Canonical order (by resource id): a deterministic, comparable list.
    if (record.resourceId <= previous) return false;
    previous = record.resourceId;
    resources.add(record.resourceId);
    total += record.componentRefs.length;
    if (total > LIMIT.totalRefs) return false;
    for (const ref of record.componentRefs) {
      if (sources.has(ref.sourceRef)) return false;
      sources.add(ref.sourceRef);
      if (ref.state !== "placeholder") continue;
      if (ref.componentId === null || placeholders.has(ref.componentId)) return false;
      placeholders.add(ref.componentId);
    }
  }
  return true;
}
export function editablePlaceholderCount(records: readonly UnresolvedImage[]): number {
  return records.reduce((n, r) => n + r.componentRefs.filter((ref) => ref.state === "placeholder").length, 0);
}
export function partitionImageDiagnostics(records: readonly UnresolvedImage[]): { editableMissing: UnresolvedImage[]; otherImageLimitations: UnresolvedImage[]; decorative: UnresolvedImage[] } {
  return {
    editableMissing: records.filter((r) => isEditableReason(r.reason) && r.componentRefs.some((ref) => ref.state === "placeholder")),
    otherImageLimitations: records.filter((r) => isEditableReason(r.reason) && !r.componentRefs.some((ref) => ref.state === "placeholder")),
    decorative: records.filter((r) => isDecorativeReason(r.reason)),
  };
}

/** Index the ACTUAL components of a native project (ids, image type, stored picture). */
export function nativeComponentIndex(projectData: Readonly<Record<string, unknown>>): Map<string, { image: boolean; hasAsset: boolean }> | null {
  const nodes = new Map<string, { image: boolean; hasAsset: boolean }>();
  const obj = (v: unknown): Record<string, unknown> => (plain(v) ? v : {});
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  let ok = true;
  const visit = (v: unknown): void => {
    const node = obj(v);
    const attrs = obj(node["attributes"]);
    const id = attrs["id"];
    const image = node["type"] === "ow-image";
    const hasAsset = typeof attrs["data-asset"] === "string" && attrs["data-asset"].length > 0;
    if (typeof id === "string") {
      if (nodes.has(id)) ok = false;
      nodes.set(id, { image, hasAsset });
    } else if (image) ok = false;
    for (const child of list(node["components"])) visit(child);
  };
  for (const page of list(projectData["pages"])) for (const frame of list(obj(page)["frames"])) visit(obj(frame)["component"]);
  return ok ? nodes : null;
}

/**
 * Independent reference check against a project that the native backup reader has ALREADY
 * validated: every reference names a real component of the right kind, every image placeholder
 * of the project is represented exactly once, and no stored picture is called a placeholder.
 * The host cannot prove source provenance from the DTO alone; it proves consistency with the
 * candidate it is about to hand on.
 */
export function checkImageReferences(records: unknown, projectData: Readonly<Record<string, unknown>>, expectedPlaceholders: number): records is UnresolvedImage[] {
  if (!checkUnresolvedImages(records) || editablePlaceholderCount(records) !== expectedPlaceholders) return false;
  const nodes = nativeComponentIndex(projectData);
  if (nodes === null) return false;
  const missing = new Set([...nodes].filter(([, n]) => n.image && !n.hasAsset).map(([id]) => id));
  const covered = new Set<string>();
  for (const record of records) {
    for (const ref of record.componentRefs) {
      if (ref.componentId === null) continue;
      const node = nodes.get(ref.componentId);
      if (!node) return false;
      if (ref.state === "placeholder") {
        if (!node.image || node.hasAsset || covered.has(ref.componentId)) return false;
        covered.add(ref.componentId);
      } else if (ref.state === "fallback_present") {
        if (!node.image || !node.hasAsset) return false;
      } else if (isEditableReason(record.reason) && !node.image) return false;
    }
  }
  return covered.size === missing.size && [...missing].every((id) => covered.has(id));
}
