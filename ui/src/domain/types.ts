/**
 * Domain types and repository interfaces (approved architecture, T06).
 * Independent of GrapesJS and of UI components. Implementations:
 * - Milestone 2: "unavailable" adapters only (unavailable.ts). Test doubles
 *   exist only under automated tests.
 * - Milestone 3: Holochain ProjectRepository (private SiteDraft/DraftRevision).
 * - Milestone 4: WebsiteExporter + portable backup. Milestone 5: releases.
 */
import type { Result } from "../../../shared/app-errors";
import type { ValidatedProject } from "../project/validate";

declare const brand: unique symbol;
type Brand<T, B extends string> = T & { readonly [brand]: B };

/** Opaque project identifier (M3: derived from the private SiteDraft action). */
export type ProjectId = Brand<string, "ProjectId">;
/** Opaque revision identifier (M3: DraftRevision action hash). */
export type RevisionId = Brand<string, "RevisionId">;
/** Lowercase hex SHA-256 of asset bytes. */
export type Sha256Hex = Brand<string, "Sha256Hex">;
/** Opaque published-site identifier (M5: public PublishedSite action hash). */
export type PublishedSiteId = Brand<string, "PublishedSiteId">;
export type ReleaseId = Brand<string, "ReleaseId">;

/** Where a project's data actually lives. Shown to people; never guessed. */
export type StorageKind = "temporary-memory" | "holochain-private";

export interface ProjectSummary {
  id: ProjectId;
  name: string;
  storage: StorageKind;
  updatedAt: number;
  latestRevision: RevisionId | null;
}

export interface ProjectRevision {
  projectId: ProjectId;
  revisionId: RevisionId;
  parent: RevisionId | null;
  schemaVersion: 1;
  /** Always validated before it is stored or returned. */
  project: ValidatedProject;
  savedAt: number;
}

export interface SaveRevisionInput {
  projectId: ProjectId;
  /** Optimistic concurrency: must equal the latest revision, else STALE (INVALID_INPUT). */
  expectedParent: RevisionId | null;
  project: ValidatedProject;
}

export interface ProjectRepository {
  readonly storage: StorageKind;
  list(): Promise<Result<ProjectSummary[]>>;
  create(input: { name: string }): Promise<Result<ProjectSummary>>;
  loadLatest(id: ProjectId): Promise<Result<ProjectRevision>>;
  saveRevision(input: SaveRevisionInput): Promise<Result<ProjectRevision>>;
}

export type AllowedImageMime = "image/png" | "image/jpeg" | "image/webp" | "image/gif";
export interface AssetRef {
  sha256: Sha256Hex;
  mime: AllowedImageMime;
  bytes: number;
}
/** Storage-agnostic so assets can later move to the filesystem or object storage. */
export interface AssetRepository {
  put(input: { data: Uint8Array; mime: AllowedImageMime }): Promise<Result<AssetRef>>;
  get(ref: AssetRef): Promise<Result<Uint8Array>>;
  has(ref: AssetRef): Promise<Result<boolean>>;
}

export interface ExportFile {
  path: string;
  sha256: Sha256Hex;
  bytes: number;
}
export interface ExportResult {
  files: ExportFile[];
  /** Canonical manifest (sorted, no timestamps, excludes itself). */
  manifestDigest: Sha256Hex;
  totalBytes: number;
}
export interface WebsiteExporter {
  exportStatic(project: ValidatedProject, assets: AssetRepository): Promise<Result<{ result: ExportResult; contents: Map<string, Uint8Array> }>>;
}

export interface ReleaseMetadata {
  releaseId: ReleaseId;
  site: PublishedSiteId;
  previous: ReleaseId | null;
  manifestDigest: Sha256Hex;
  /** A release is a signed declaration, not proof of hosting. */
  committedAt: number;
}
/** Distinct, never-conflated publishing states (approved plan §9). */
export type PublishState = "saved-locally" | "exported" | "release-committed-locally" | "release-observed-by-peer" | "hosted";
export interface ReleaseRepository {
  listReleases(site: PublishedSiteId): Promise<Result<ReleaseMetadata[]>>;
  commitRelease(input: { site: PublishedSiteId | null; expectedPrevious: ReleaseId | null; manifestDigest: Sha256Hex }): Promise<Result<ReleaseMetadata>>;
}
