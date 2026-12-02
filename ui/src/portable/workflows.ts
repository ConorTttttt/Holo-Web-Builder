/**
 * Export and import workflows (Milestone 4), between the editor UI and the
 * formats in backup.ts / export/static-site.ts. Everything happens in the
 * browser, through the EXISTING typed launcher endpoints (no new zome function,
 * no new capability): reading a saved revision and its images for export, and
 * `put_asset` + `create_site` for import. Exports never write to Holochain.
 * Files reach the person only as a browser download.
 */
import { appError, type AppError } from "../../../shared/app-errors";
import { writeZip } from "../../../shared/zip";
import { generateStaticSite, STATIC_ISSUE_TEXT, type StaticSite } from "../export/static-site";
import type { AssetRef, AssetRepository, OperationId, ProjectId, ProjectRepository, ProjectSummary, RevisionId, RevisionMeta } from "../domain/types";
import type { ValidatedProject } from "../project/validate";
import { BACKUP_EXTENSION, BACKUP_ISSUE_TEXT, buildBackup, downloadName, type BackupAsset, type BackupContent, type BuiltBackup } from "./backup";

export type Failure = { ok: false; message: string; error?: AppError };
const fromApp = (e: AppError): Failure => ({ ok: false, message: e.message, error: e });

/** One saved revision with every image it references (bytes verified by the repository). */
export interface SavedSnapshot {
  revision: RevisionMeta;
  name: string;
  project: ValidatedProject;
  refs: AssetRef[];
  assets: BackupAsset[];
}

/** Load the LATEST SAVED revision (never the editor's unsaved state). */
export async function loadLatestSaved(repo: ProjectRepository, assets: AssetRepository, id: ProjectId): Promise<{ ok: true; snapshot: SavedSnapshot } | Failure> {
  return loadSaved(repo, assets, id, null);
}

/** Load one SAVED revision (null = the latest) with every image it references. */
export async function loadSaved(repo: ProjectRepository, assets: AssetRepository, id: ProjectId, revision: RevisionId | null): Promise<{ ok: true; snapshot: SavedSnapshot } | Failure> {
  const r = await repo.loadRevision(id, revision);
  if (!r.ok) return fromApp(r.error);
  const out: BackupAsset[] = [];
  for (const ref of r.value.assets) {
    const a = await assets.get(ref);
    // A missing or damaged image stops the export: never a silently incomplete copy.
    if (!a.ok) return { ok: false, message: BACKUP_ISSUE_TEXT.IMAGE_MISSING, error: a.error };
    out.push({ sha256: ref.sha256, mime: a.value.mime, data: a.value.data, width: a.value.width, height: a.value.height });
  }
  return { ok: true, snapshot: { revision: r.value.meta, name: r.value.meta.name, project: r.value.project, refs: r.value.assets, assets: out } };
}

export interface Download {
  bytes: Uint8Array;
  filename: string;
  mime: string;
}

export async function backupDownload(s: SavedSnapshot): Promise<{ ok: true; download: Download; backup: BuiltBackup } | Failure> {
  const b = await buildBackup({ name: s.name, project: s.project, assets: s.assets });
  if (!b.ok) return { ok: false, message: BACKUP_ISSUE_TEXT[b.issue] };
  return { ok: true, backup: b.backup, download: { bytes: b.backup.bytes, filename: downloadName(s.name, BACKUP_EXTENSION), mime: "application/zip" } };
}

export async function staticSite(input: { name: string; lang: string; project: ValidatedProject; assets: readonly BackupAsset[] }): Promise<{ ok: true; site: StaticSite } | Failure> {
  const r = await generateStaticSite({ name: input.name, lang: input.lang, project: input.project, images: input.assets });
  return r.ok ? r : { ok: false, message: STATIC_ISSUE_TEXT[r.issue] };
}

/** The website files as one deterministic ZIP (index.html, styles.css, assets/, manifest). */
export function websiteDownload(name: string, site: StaticSite): Download {
  return { bytes: writeZip([...site.files].map(([path, data]) => ({ path, data }))), filename: downloadName(name, "-website.zip"), mime: "application/zip" };
}

/** Hand bytes to the browser as a download. Nothing is stored by the app. */
export function startDownload(d: Download): void {
  const url = URL.createObjectURL(new Blob([d.bytes as Uint8Array<ArrayBuffer>], { type: d.mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = d.filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Browser-only extra check on import: every image must really decode at its declared size. */
export async function imagesDecode(assets: readonly BackupAsset[]): Promise<boolean> {
  for (const a of assets) {
    try {
      const bmp = await createImageBitmap(new Blob([a.data as Uint8Array<ArrayBuffer>], { type: a.mime }));
      const ok = bmp.width === a.width && bmp.height === a.height;
      bmp.close();
      if (!ok) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export type ImportProgress = { step: "images"; done: number; total: number } | { step: "website" };

/**
 * Whether a failed import attempt may nevertheless have created the website. Only errors the
 * launcher returns BEFORE any Holochain write are confirmed rejections; a lost response, an
 * unreachable launcher or a timeout leave the outcome unknown (the website may exist).
 */
export type ImportFailureOutcome = "not-created" | "unknown";
const CONFIRMED_REJECTIONS: ReadonlySet<string> = new Set(["SESSION_REQUIRED", "SESSION_EXPIRED", "INVALID_INPUT", "OVERSIZED", "VALIDATION_FAILED", "UNSUPPORTED_MEDIA", "CONDUCTOR_STARTING", "ORIGIN_REJECTED", "AUTH_REJECTED"]);
export function createOutcome(e: AppError | undefined): ImportFailureOutcome {
  return e !== undefined && CONFIRMED_REJECTIONS.has(e.code) ? "not-created" : "unknown";
}
export type ImportFailure = Failure & { stage: "images" | "website"; outcome: ImportFailureOutcome };

/**
 * After an unknown outcome: does a website with this attempt's site id exist? Reads only.
 * `found` = it was created (open it, never create it again); `absent` = it was not; `unknown` = cannot tell yet.
 */
export async function reconcileImport(repo: ProjectRepository, siteId: string): Promise<{ state: "found"; summary: ProjectSummary } | { state: "absent" } | { state: "unknown"; error: AppError }> {
  const r = await repo.list();
  if (!r.ok) return { state: "unknown", error: r.error };
  const s = r.value.find((x) => x.siteId === siteId);
  return s === undefined ? { state: "absent" } : { state: "found", summary: s };
}

/**
 * Persist a validated backup as a NEW private website of the current owner.
 * Stage 1 stores the images (idempotent, deduplicated); stage 2 creates the
 * website and its first revision in ONE atomic commit, with a `siteId` chosen
 * once per import attempt, so a retry after an interruption never creates a
 * second website and a half-finished import never appears as one.
 */
export async function persistImport(
  repo: ProjectRepository,
  assets: AssetRepository,
  input: { content: BackupContent; name: string; siteId: string; opId: OperationId },
  onProgress: (p: ImportProgress) => void,
): Promise<{ ok: true; summary: ProjectSummary } | ImportFailure> {
  const refs: AssetRef[] = [];
  const total = input.content.assets.length;
  for (const [i, a] of input.content.assets.entries()) {
    onProgress({ step: "images", done: i, total });
    const r = await assets.put({ data: a.data, mime: a.mime, sha256: a.sha256 as AssetRef["sha256"] });
    // Images are stored before the website exists: a failure here never created a website.
    if (!r.ok) return { ...fromApp(r.error), stage: "images", outcome: "not-created" };
    refs.push({ sha256: r.value.sha256, locator: r.value.locator });
  }
  onProgress({ step: "website" });
  const c = await repo.create({ siteId: input.siteId, name: input.name, first: { project: input.content.project, assets: refs, opId: input.opId } });
  if (!c.ok) return { ...fromApp(c.error), stage: "website", outcome: createOutcome(c.error) };
  if (c.value.summary.latestRevision === null) return { ...fromApp(appError("INTERNAL")), stage: "website", outcome: "unknown" };
  return { ok: true, summary: c.value.summary };
}
