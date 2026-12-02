/**
 * IMP-1B: the detached staged-candidate controller — the ONE authority over an import candidate
 * between conversion and the first private save. The dialog is a projection of `view()`.
 *
 * - Mutations (local replacement, approved optimisation proposal) are transactional: validate the
 *   new bytes with the native path, rebuild project → backup → strict re-read → real image decode
 *   → generated website → overflow → image diagnostics, then commit atomically, advance the
 *   numeric revision and clear ALL acknowledgements. Failure or cancellation leaves the previous
 *   candidate and its acknowledgements untouched; stale completions are discarded.
 * - Default replacement is ONE component; a grouped replacement needs the explicit current
 *   same-resource target set (confirmed by the person in the UI and re-checked here).
 * - Staged bytes live only in this object (BackupContent.assets, deduplicated by SHA-256;
 *   unreferenced bytes are dropped on every rebuild). No durable write happens before
 *   createWebsite(); then candidate, name, approvals, site id and operation id are frozen, and an
 *   uncertain outcome must be reconciled before the SAME operation is retried (never a new site).
 */
import { newOperationId } from "../domain/content";
import type { AssetRepository, OperationId, ProjectRepository, ProjectSummary } from "../domain/types";
import { prepareImage, type PreparedImage } from "../editor/assets";
import { generateStaticSite, previewDocument, type StaticSite } from "../export/static-site";
import { measureOverflow } from "../export/overflow";
import { buildBackup, readBackup, type BackupAsset, type BackupContent } from "../portable/backup";
import { imagesDecode, persistImport, reconcileImport, type ImportFailure, type ImportProgress } from "../portable/workflows";
import { validateProject } from "../project/validate";
import { checkPlainText } from "../project/values";
import type { ConvertResponseHeader, InspectResponseHeader, ReviewFigures } from "../../../shared/import-protocol";
import { OPT, type Mode, type Proposal as OptimiseProposal } from "../../../shared/optimise-protocol";
import { actionsFor, aggregateState, checkImageReferences, isEditableReason, sharedCount, type UnresolvedImage } from "../../../shared/unresolved-images";
import { reviewImport, type ReviewOutcome } from "./review-policy";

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
const fail = (code: StageErrorCode): never => {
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
export interface CandidateSource {
  content: BackupContent;
  inspect: Pick<InspectResponseHeader, "tokenFiles" | "resources">;
  convert: Pick<ConvertResponseHeader, "state" | "review" | "diagnostics" | "language" | "source" | "unresolvedImages">;
}
export interface Candidate {
  revision: number;
  content: BackupContent;
  /** Remaining unresolved records (filled placeholders removed, counts recomputed). */
  unresolved: UnresolvedImage[];
  figures: ReviewFigures;
  review: ReviewOutcome;
  site: StaticSite;
  preview: string;
  overflowAt: number[];
  exportBytes: number;
  backupBytes: number;
}
export type Phase = "review" | "rebuilding" | "saving" | "uncertain" | "checking" | "retry-ready" | "not-created" | "created" | "discarded";
export interface FrozenOperation {
  siteId: string;
  opId: OperationId;
  revision: number;
  name: string;
}
export interface StagedProposal {
  proposalId: string;
  revision: number;
  resourceId: string;
  targetIds: string[];
  sha256: string;
  report: OptimiseProposal;
  /** Quarantined bytes for the comparison preview only (original may exceed the asset cap). */
  original: Uint8Array;
  candidate: Uint8Array;
}
export interface StageView {
  phase: Phase;
  candidate: Candidate;
  name: string;
  acknowledged: string[];
  operation: FrozenOperation | null;
  progress: ImportProgress | null;
  summary: ProjectSummary | null;
  canCreate: boolean;
  proposals: StagedProposal[];
  /** Plain-language code of the last refused mutation (never a raw error). */
  lastError: StageErrorCode | null;
  /** The last failed save (catalogue message and typed error only), for the honest outcome text. */
  saveFailure: Pick<ImportFailure, "message" | "error" | "outcome"> | null;
  /** True once any save attempt of the frozen operation had an unknown outcome. */
  everUnknown: boolean;
}

/** Boundary to the isolated optimiser (ui/src/importing/api.ts optimiseImport), bound per call. */
export type OptimiseCall = (request: { resourceId: string; originalSha256: string | null; mode: Mode; maxSide: number | null; quality: number | null; signal: AbortSignal }) => Promise<
  { ok: true; resourceId: string; originalSha256: string; report: OptimiseProposal; original: Uint8Array; candidate: Uint8Array } | { ok: false; reason: string }
>;

/** Browser checks (production defaults). Injectable only so the state machine can be unit tested. */
export interface StageChecks {
  prepare: (file: Blob) => Promise<{ ok: true; value: PreparedImage } | { ok: false }>;
  decode: (assets: readonly BackupAsset[]) => Promise<boolean>;
  overflow: (site: StaticSite) => Promise<number[]>;
}
export const BROWSER_CHECKS: StageChecks = { prepare: prepareImage, decode: imagesDecode, overflow: measureOverflow };

type Obj = Record<string, unknown>;
const object = (x: unknown): Obj | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Obj) : null);
const array = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
/** ow-image attribute objects of the single native page, by component id. */
function imageAttributes(project: BackupContent["project"]): { all: Obj[]; byId: Map<string, Obj> } {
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
export function targetSet(candidate: Candidate, resourceId: string): string[] {
  const rec = candidate.unresolved.find((r) => r.resourceId === resourceId && isEditableReason(r.reason));
  return rec === undefined ? [] : [...new Set(rec.componentRefs.filter((c) => c.state === "placeholder" && c.componentId !== null).map((c) => c.componentId!))].sort();
}
function resolveTargets(candidate: Candidate, t: ReplacementTarget): string[] {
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
function remaining(records: readonly UnresolvedImage[], filled: ReadonlySet<string>): UnresolvedImage[] {
  return records.flatMap((r) => {
    if (!isEditableReason(r.reason)) return [copy(r)];
    const refs = r.componentRefs.filter((c) => !(c.state === "placeholder" && c.componentId !== null && filled.has(c.componentId)));
    if (refs.length === 0) return [];
    return [{ ...copy(r), componentRefs: copy(refs), placeholderState: aggregateState(refs), sharedReferenceCount: sharedCount(refs), supportedActions: actionsFor(r.reason, refs) } as UnresolvedImage];
  });
}

export function replaceDetached(candidate: Candidate, target: ReplacementTarget, asset: BackupAsset): BackupContent {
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

async function rebuild(source: Omit<CandidateSource, "content">, records: readonly UnresolvedImage[], content: BackupContent, revision: number, checks: StageChecks): Promise<Candidate> {
  const v = validateProject(content.project.data);
  if (!v.ok) return fail("PROJECT_INVALID");
  const built = await buildBackup({ ...content, project: v.project });
  if (!built.ok) return fail("BACKUP_INVALID");
  const read = await readBackup(built.backup.bytes);
  if (!read.ok) return fail("BACKUP_INVALID");
  const checked = read.content;
  if (!(await checks.decode(checked.assets))) fail("IMAGE_DECODE_FAILED");
  const result = await generateStaticSite({ name: checked.name, lang: source.convert.language || "en", project: checked.project, images: checked.assets });
  if (!result.ok) return fail("WEBSITE_FAILED");
  const overflowAt = await checks.overflow(result.site);
  const { all, byId } = imageAttributes(checked.project);
  const filled = new Set([...byId].filter(([, a]) => typeof a["data-asset"] === "string").map(([id]) => id));
  const unresolved = remaining(records, filled);
  const figures: ReviewFigures = { ...source.convert.review!, imagesNative: all.length, placeholders: all.filter((a) => typeof a["data-asset"] !== "string").length };
  // The rebuilt candidate must still satisfy the exact-coverage invariant the launcher checked.
  if (!checkImageReferences(unresolved, checked.project.data, figures.placeholders)) fail("DIAGNOSTICS_INCONSISTENT");
  const review = reviewImport(source.inspect, { state: "ready", review: figures, diagnostics: source.convert.diagnostics, unresolvedImages: unresolved }, { overflowAt });
  return { revision, content: checked, unresolved, figures, review, site: result.site, preview: previewDocument(result.site), overflowAt, exportBytes: result.site.totalBytes, backupBytes: built.backup.bytes.length };
}

export class StagedCandidateController {
  #phase: Phase = "review";
  #candidate: Candidate;
  readonly #source: Omit<CandidateSource, "content">;
  #name: string;
  #acks = new Set<string>();
  #frozen: (FrozenOperation & { content: BackupContent }) | null = null;
  #everUnknown = false;
  #progress: ImportProgress | null = null;
  #summary: ProjectSummary | null = null;
  #job: AbortController | null = null;
  #proposals: StagedProposal[] = [];
  #lastError: StageErrorCode | null = null;
  #saveFailure: StageView["saveFailure"] = null;
  readonly #listeners = new Set<() => void>();
  readonly #repo: ProjectRepository;
  readonly #assets: AssetRepository;
  readonly #checks: StageChecks;
  /** Pinned original digest per oversized resource, proven by the first optimiser reply. */
  readonly #originals = new Map<string, string>();

  private constructor(source: Omit<CandidateSource, "content">, candidate: Candidate, name: string, repo: ProjectRepository, assets: AssetRepository, checks: StageChecks) {
    this.#source = source;
    this.#candidate = candidate;
    this.#name = name;
    this.#repo = repo;
    this.#assets = assets;
    this.#checks = checks;
  }

  /** Build the controller from a conversion whose backup was ALREADY strictly re-read. */
  static async create(source: CandidateSource, name: string, repo: ProjectRepository, assets: AssetRepository, checks: StageChecks = BROWSER_CHECKS): Promise<StagedCandidateController> {
    const owned = copy(source);
    if (owned.convert.state !== "ready" || owned.convert.review === null) fail("CONVERSION_NOT_READY");
    // Missing diagnostics fail closed: the records must match the candidate exactly (an empty,
    // validated list is a clean import; an absent or inconsistent one is refused).
    if (!checkImageReferences(owned.convert.unresolvedImages, owned.content.project.data, owned.convert.review!.placeholders)) fail("BAD_RESOURCE_REFERENCE");
    const { content, ...base } = owned;
    return new StagedCandidateController(base, await rebuild(base, base.convert.unresolvedImages, content, 0, checks), name, repo, assets, checks);
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  #emit(): void {
    for (const l of this.#listeners) {
      try {
        l();
      } catch {
        /* a UI error never changes the transaction outcome */
      }
    }
  }
  #editable(): void {
    if (this.#phase !== "review") fail("CANDIDATE_LOCKED");
  }
  #validName(): boolean {
    const n = this.#name.trim();
    return n !== "" && [...n].length <= 120 && checkPlainText(this.#name, 480);
  }
  #canCreate(): boolean {
    return this.#phase === "review" && this.#validName() && this.#candidate.review.refusals.length === 0 && this.#candidate.review.acknowledge.every((f) => this.#acks.has(f.id));
  }
  view(): StageView {
    const f = this.#frozen;
    return {
      phase: this.#phase, candidate: this.#candidate, name: this.#name, acknowledged: [...this.#acks],
      operation: f ? { siteId: f.siteId, opId: f.opId, revision: f.revision, name: f.name } : null,
      progress: this.#progress, summary: this.#summary, canCreate: this.#canCreate(), proposals: [...this.#proposals], lastError: this.#lastError,
      saveFailure: this.#saveFailure, everUnknown: this.#everUnknown,
    };
  }
  get revision(): number {
    return this.#candidate.revision;
  }
  setName(name: string): void {
    this.#editable();
    this.#name = name;
    this.#emit();
  }
  acknowledge(revision: number, id: string, checked: boolean): void {
    this.#editable();
    if (revision !== this.#candidate.revision || !this.#candidate.review.acknowledge.some((f) => f.id === id)) fail("STALE_ACKNOWLEDGEMENT");
    if (checked) this.#acks.add(id);
    else this.#acks.delete(id);
    this.#emit();
  }

  #startJob(): AbortController {
    this.#editable();
    const job = new AbortController();
    this.#job = job;
    this.#phase = "rebuilding";
    this.#lastError = null;
    this.#emit();
    return job;
  }
  #assertJob(job: AbortController): void {
    if (this.#job !== job || job.signal.aborted) fail("STALE_OR_CANCELLED");
  }
  #finishJob(job: AbortController, error: unknown): void {
    if (this.#job !== job) return;
    this.#job = null;
    this.#phase = "review";
    if (error !== undefined) this.#lastError = error instanceof StageError ? error.code : "STALE_OR_CANCELLED";
    this.#emit();
  }
  /** Cancel the running mutation: the previous candidate stays; a late result is discarded. */
  cancel(): void {
    if (this.#phase !== "rebuilding") return;
    this.#job?.abort();
    const job = this.#job;
    if (job) this.#finishJob(job, new StageError("STALE_OR_CANCELLED"));
  }
  async #commit(job: AbortController, target: ReplacementTarget, asset: BackupAsset): Promise<void> {
    this.#assertJob(job);
    const content = replaceDetached(this.#candidate, target, asset);
    const next = await rebuild(this.#source, this.#candidate.unresolved, content, this.#candidate.revision + 1, this.#checks);
    this.#assertJob(job);
    this.#candidate = next;
    // Conservative: EVERY acknowledgement is cleared after a successful change; proposals for
    // the previous revision are discarded.
    this.#acks.clear();
    this.#proposals = [];
  }
  async #run(body: (job: AbortController) => Promise<void>): Promise<boolean> {
    const job = this.#startJob();
    let error: unknown;
    try {
      await body(job);
    } catch (e) {
      error = e;
    } finally {
      this.#finishJob(job, error);
    }
    return error === undefined;
  }

  /** A person chose a local file for this target (that choice is the approval). */
  async replaceLocal(target: ReplacementTarget, file: Blob): Promise<boolean> {
    this.#editable();
    const t = copy(target);
    resolveTargets(this.#candidate, t);
    return this.#run(async (job) => {
      const prepared = await this.#checks.prepare(file); // native size/signature/decode/digest
      this.#assertJob(job);
      if (!prepared.ok) fail("IMAGE_REJECTED");
      await this.#commit(job, t, (prepared as { value: PreparedImage }).value);
    });
  }

  /**
   * Ask the isolated optimiser for ONE proposal (one fresh attempt). The candidate is not changed
   * and nothing is approved. Several modes are requested sequentially; each reply is bound to the
   * current revision, resource and pinned original digest.
   */
  async propose(target: ReplacementTarget, mode: Mode, options: { maxSide: number | null; quality: number | null }, call: OptimiseCall): Promise<boolean> {
    this.#editable();
    const t = copy(target);
    const ids = resolveTargets(this.#candidate, t);
    const rec = this.#candidate.unresolved.find((r) => r.resourceId === t.resourceId);
    if (rec?.reason !== "oversized_image" || !(rec.supportedActions as readonly string[]).includes("optimise_oversized")) fail("NOT_OVERSIZED");
    const revision = this.#candidate.revision;
    const pinned = this.#originals.get(t.resourceId) ?? null;
    return this.#run(async (job) => {
      const reply = await call({ resourceId: t.resourceId, originalSha256: pinned, mode, maxSide: options.maxSide, quality: options.quality, signal: job.signal });
      this.#assertJob(job);
      if (!reply.ok) fail("INVALID_PROPOSAL");
      const r = reply as Extract<Awaited<ReturnType<OptimiseCall>>, { ok: true }>;
      if (r.resourceId !== t.resourceId || (pinned !== null && r.originalSha256 !== pinned) || r.report.mode !== mode || r.candidate.length === 0 || r.candidate.length > OPT.assetBytes) fail("INVALID_PROPOSAL");
      // The proposal is re-validated by the native path (signature, limits, real decode, digest).
      const prepared = await this.#checks.prepare(new Blob([r.candidate.slice() as Uint8Array<ArrayBuffer>]));
      this.#assertJob(job);
      if (!prepared.ok) fail("IMAGE_REJECTED");
      const p = (prepared as { value: PreparedImage }).value;
      if (p.sha256 !== r.report.sha256 || p.width !== r.report.proposed.width || p.height !== r.report.proposed.height) fail("INVALID_PROPOSAL");
      if (revision !== this.#candidate.revision) fail("STALE_OR_CANCELLED");
      this.#originals.set(t.resourceId, r.originalSha256);
      this.#proposals = [...this.#proposals.filter((x) => !(x.resourceId === t.resourceId && x.report.mode === mode && x.targetIds.join() === ids.join())),
        { proposalId: newOperationId(), revision, resourceId: t.resourceId, targetIds: ids, sha256: p.sha256, report: copy(r.report), original: r.original.slice(), candidate: r.candidate.slice() }];
    });
  }

  /** Explicit approval of one proposal: re-checks revision, target set and bytes, then commits. */
  async approve(proposalId: string, target: ReplacementTarget, sha256: string): Promise<boolean> {
    this.#editable();
    const p = this.#proposals.find((x) => x.proposalId === proposalId);
    const t = copy(target);
    if (!p || p.sha256 !== sha256 || p.revision !== this.#candidate.revision || t.revision !== p.revision || t.resourceId !== p.resourceId) fail("STALE_PROPOSAL");
    const ids = resolveTargets(this.#candidate, t);
    if (ids.join() !== p!.targetIds.join()) fail("STALE_PROPOSAL");
    return this.#run(async (job) => {
      const prepared = await this.#checks.prepare(new Blob([p!.candidate.slice() as Uint8Array<ArrayBuffer>]));
      this.#assertJob(job);
      if (!prepared.ok || (prepared as { value: PreparedImage }).value.sha256 !== sha256) fail("IMAGE_REJECTED");
      await this.#commit(job, t, (prepared as { value: PreparedImage }).value);
    });
  }
  discardProposals(): void {
    this.#editable();
    this.#proposals = [];
    this.#emit();
  }

  /** First durable write: freeze site id, operation id, name, approvals and exact bytes, then persist. */
  async createWebsite(revision: number): Promise<void> {
    if (revision !== this.#candidate.revision) fail("STALE_CANDIDATE");
    if (!this.#canCreate()) fail("NOT_READY_TO_CREATE");
    this.#proposals = [];
    this.#frozen = { siteId: crypto.randomUUID(), opId: newOperationId(), revision: this.#candidate.revision, name: this.#name.trim(), content: copy(this.#candidate.content) };
    this.#everUnknown = false;
    await this.#persistFrozen();
  }
  async #persistFrozen(): Promise<void> {
    const frozen = this.#frozen ?? fail("NO_OPERATION");
    this.#phase = "saving";
    this.#progress = { step: "images", done: 0, total: frozen.content.assets.length };
    this.#emit();
    try {
      const r = await persistImport(this.#repo, this.#assets, { content: copy(frozen.content), name: frozen.name, siteId: frozen.siteId, opId: frozen.opId }, (progress) => {
        if (this.#phase === "saving") {
          this.#progress = copy(progress);
          this.#emit();
        }
      });
      if (r.ok) {
        this.#summary = r.summary;
        this.#saveFailure = null;
        this.#phase = "created";
      } else {
        this.#everUnknown ||= r.outcome === "unknown";
        this.#saveFailure = { message: r.message, ...(r.error === undefined ? {} : { error: r.error }), outcome: r.outcome };
        this.#phase = this.#everUnknown ? "uncertain" : "not-created";
      }
    } catch {
      this.#everUnknown = true;
      this.#saveFailure = { message: "The reply was lost.", outcome: "unknown" };
      this.#phase = "uncertain";
    } finally {
      this.#progress = null;
      this.#emit();
    }
  }
  /** Read-only check after an uncertain outcome. Absence permits only a replay of the SAME operation. */
  async reconcile(): Promise<void> {
    if (this.#phase !== "uncertain") fail("RECONCILIATION_NOT_REQUIRED");
    const frozen = this.#frozen ?? fail("NO_OPERATION");
    this.#phase = "checking";
    this.#emit();
    try {
      const r = await reconcileImport(this.#repo, frozen.siteId);
      if (r.state === "found") {
        this.#summary = r.summary;
        this.#phase = "created";
      } else this.#phase = r.state === "absent" ? "retry-ready" : "uncertain";
    } catch {
      this.#phase = "uncertain";
    } finally {
      this.#emit();
    }
  }
  async retry(): Promise<void> {
    if (this.#phase !== "retry-ready" && this.#phase !== "not-created") fail("RECONCILE_FIRST");
    await this.#persistFrozen();
  }
  /** A CONFIRMED rejection with no earlier uncertainty may return to review (fresh ids next time). */
  returnToReview(): void {
    if (this.#phase !== "not-created" || this.#everUnknown) fail("OPERATION_UNRESOLVED");
    this.#frozen = null;
    this.#acks.clear();
    this.#candidate = { ...this.#candidate, revision: this.#candidate.revision + 1 };
    this.#phase = "review";
    this.#emit();
  }
  /** Discard (close) is possible only while nothing durable may be pending. */
  canDiscard(): boolean {
    return this.#phase === "review" || this.#phase === "rebuilding" || (this.#phase === "not-created" && !this.#everUnknown) || this.#phase === "created";
  }
  discard(): void {
    if (!this.canDiscard()) fail("OPERATION_UNRESOLVED");
    this.#job?.abort();
    this.#job = null;
    this.#proposals = [];
    this.#frozen = null;
    this.#acks.clear();
    this.#phase = "discarded";
    this.#emit();
  }
}
