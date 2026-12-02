/**
 * IMP-1B: the pure part of a staged replacement (no DOM, no repositories): target resolution
 * against the CURRENT candidate, the detached project/asset change and the recomputed records.
 * Shared by the staged-candidate controller and the renderer-parity harness (Node-importable).
 */
import { validateProject } from "../project/validate.ts";
import type { BackupAsset, BackupContent } from "../portable/backup.ts";
import { actionsFor, aggregateState, isEditableReason, sharedCount, type UnresolvedImage } from "../../../shared/unresolved-images.ts";

export class StageError extends Error {
  readonly code: StageErrorCode;
  constructor(code: StageErrorCode) {
    super(code);
    this.name = "StageError";
    this.code = code;
  }
}
export type StageErrorCode =
  | "CONVERSION_NOT_READY" | "BAD_RESOURCE_REFERENCE" | "STALE_CANDIDATE" | "NOT_REPLACEABLE" | "TARGET_SET_CHANGED" | "NOT_AN_IMAGE_COMPONENT"
  | "PROJECT_INVALID" | "BACKUP_INVALID" | "IMAGE_REJECTED" | "IMAGE_DECODE_FAILED" | "WEBSITE_FAILED" | "DIGEST_CONFLICT" | "ASSET_MISSING"
  | "DIAGNOSTICS_INCONSISTENT" | "CANDIDATE_LOCKED" | "STALE_OR_CANCELLED" | "NOT_OVERSIZED" | "INVALID_PROPOSAL" | "STALE_PROPOSAL"
  | "STALE_ACKNOWLEDGEMENT" | "NOT_READY_TO_CREATE" | "NO_OPERATION" | "RECONCILIATION_NOT_REQUIRED" | "RECONCILE_FIRST" | "OPERATION_UNRESOLVED";
export const fail = (code: StageErrorCode): never => {
  throw new StageError(code);
};
const copy = <T>(x: T): T => structuredClone(x);

export interface ReplacementTarget {
  revision: number;
  resourceId: string;
  componentId: string;
  /**
   * The explicitly confirmed grouped target set (sorted component ids), or undefined for the
   * default single-component replacement. Re-checked against the CURRENT set at commit.
   */
  group?: readonly string[];
}
/** The part of a candidate a replacement needs. */
export interface ReplaceableCandidate {
  revision: number;
  content: BackupContent;
  unresolved: UnresolvedImage[];
}

type Obj = Record<string, unknown>;
const object = (x: unknown): Obj | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Obj) : null);
const array = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
/** ow-image attribute objects of the single native page, by component id. */
export function imageAttributes(project: BackupContent["project"]): { all: Obj[]; byId: Map<string, Obj> } {
  const all: Obj[] = [];
  const byId = new Map<string, Obj>();
  const page = object(array(project.data["pages"])[0]);
  const frame = object(array(page?.["frames"])[0]);
  const visit = (raw: unknown): void => {
    const node = object(raw);
    if (!node) return;
    if (node["type"] === "ow-image") {
      const a = object(node["attributes"]) ?? fail("PROJECT_INVALID");
      all.push(a);
      if (typeof a["id"] === "string") {
        if (byId.has(a["id"])) fail("PROJECT_INVALID");
        byId.set(a["id"], a);
      }
    }
    for (const child of array(node["components"])) visit(child);
  };
  visit(frame?.["component"]);
  return { all, byId };
}

/** Current replaceable placeholder ids of an editable resource (sorted). */
export function targetSet(candidate: ReplaceableCandidate, resourceId: string): string[] {
  const rec = candidate.unresolved.find((r) => r.resourceId === resourceId && isEditableReason(r.reason));
  return rec === undefined ? [] : [...new Set(rec.componentRefs.filter((c) => c.state === "placeholder" && c.componentId !== null).map((c) => c.componentId!))].sort();
}
export function resolveTargets(candidate: ReplaceableCandidate, t: ReplacementTarget): string[] {
  if (candidate.revision !== t.revision) fail("STALE_CANDIDATE");
  const current = targetSet(candidate, t.resourceId);
  if (!current.includes(t.componentId)) fail("NOT_REPLACEABLE");
  if (t.group !== undefined) {
    const g = [...t.group].sort();
    // The confirmed set must be EXACTLY the current same-resource set (nothing added or removed).
    if (g.length < 2 || g.length !== current.length || g.some((id, i) => id !== current[i]) || !g.includes(t.componentId)) fail("TARGET_SET_CHANGED");
    return g;
  }
  return [t.componentId];
}

/** Records after `filled` placeholders received a picture; counts and actions recomputed. */
export function remaining(records: readonly UnresolvedImage[], filled: ReadonlySet<string>): UnresolvedImage[] {
  return records.flatMap((r) => {
    if (!isEditableReason(r.reason)) return [copy(r)];
    const refs = r.componentRefs.filter((c) => !(c.state === "placeholder" && c.componentId !== null && filled.has(c.componentId)));
    if (refs.length === 0) return [];
    return [{ ...copy(r), componentRefs: copy(refs), placeholderState: aggregateState(refs), sharedReferenceCount: sharedCount(refs), supportedActions: actionsFor(r.reason, refs) } as UnresolvedImage];
  });
}

export function replaceDetached(candidate: ReplaceableCandidate, target: ReplacementTarget, asset: BackupAsset): BackupContent {
  const ids = resolveTargets(candidate, target);
  const project = copy(candidate.content.project);
  const { byId } = imageAttributes(project);
  for (const id of ids) {
    const attrs = byId.get(id) ?? fail("NOT_AN_IMAGE_COMPONENT");
    // Editor canonical attribute order (id last); every other attribute (aria-label, role) kept.
    delete attrs["id"];
    attrs["data-asset"] = asset.sha256;
    attrs["id"] = id;
  }
  const valid = validateProject(project.data);
  if (!valid.ok) return fail("PROJECT_INVALID");
  // Transient index (dedup by digest), never a second registry; unreferenced bytes are dropped.
  const byDigest = new Map(candidate.content.assets.map((a) => [a.sha256, a]));
  const old = byDigest.get(asset.sha256);
  if (old && (old.data.length !== asset.data.length || old.data.some((b, i) => b !== asset.data[i]))) fail("DIGEST_CONFLICT");
  if (!old) byDigest.set(asset.sha256, asset);
  const assets = valid.assetRefs.map((d) => copy(byDigest.get(d) ?? fail("ASSET_MISSING")));
  return { name: candidate.content.name, project: valid.project, assets };
}

