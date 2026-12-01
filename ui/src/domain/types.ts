/**
 * Domain types and repository interfaces (approved architecture, T06).
 * Independent of GrapesJS, React and of any transport. Implementations:
 * - Milestone 3: Holochain-backed ProjectRepository and AssetRepository
 *   (holochain.ts: private SiteDraft / DraftRevision / AssetBlob entries on
 *   the owner's source chain, reached through the development launcher).
 * - Milestone 4: the static WebsiteExporter (export/exporter.ts).
 * - Milestone 2 "unavailable" adapter remains for releases.
 * - Test doubles exist only under automated tests.
 */
import type { Result } from "../../../shared/app-errors";
import type { AllowedImageMime } from "../../../shared/image-sniff";
import type { ValidatedProject } from "../project/validate";

declare const brand: unique symbol;
type Brand<T, B extends string> = T & { readonly [brand]: B };

/** Opaque, stable project identifier (the private SiteDraft's action hash). */
export type ProjectId = Brand<string, "ProjectId">;
/** Opaque revision identifier (DraftRevision action hash). */
export type RevisionId = Brand<string, "RevisionId">;
/** Lowercase hex SHA-256 of asset bytes: the storage-independent image reference. */
export type Sha256Hex = Brand<string, "Sha256Hex">;
/** Backend-specific locator of a stored asset copy (AssetBlob action hash). */
export type AssetLocator = Brand<string, "AssetLocator">;
/** Client idempotency key for one save attempt (128 random bits, base64url). */
export type OperationId = Brand<string, "OperationId">;
/** Opaque published-site identifier (M5: public PublishedSite action hash). */
export type PublishedSiteId = Brand<string, "PublishedSiteId">;
export type ReleaseId = Brand<string, "ReleaseId">;

/** Where a project's data actually lives. Shown to people; never guessed. */
export type StorageKind = "temporary-memory" | "holochain-private";

export interface ProjectSummary {
  id: ProjectId;
  /** Portable identity (UUID v4), chosen when the website was created. */
  siteId: string;
  name: string;
  storage: StorageKind;
  createdAt: number;
  /** Last confirmed save, or null if no content has been saved. */
  lastSavedAt: number | null;
  latestRevision: RevisionId | null;
  revisionCount: number;
}

export interface RevisionMeta {
  id: RevisionId;
  projectId: ProjectId;
  parent: RevisionId | null;
  /** Set when this revision restored an earlier one. */
  restoredFrom: RevisionId | null;
  name: string;
  savedAt: number;
  projectBytes: number;
  assetCount: number;
}

export interface AssetRef {
  sha256: Sha256Hex;
  locator: AssetLocator;
}

export interface ProjectRevision {
  meta: RevisionMeta;
  /** Always validated before it is returned. */
  project: ValidatedProject;
  /** Exactly the images the project references. */
  assets: AssetRef[];
}

/** Content of one save: what the editor holds right now. */
export interface ProjectContent {
  name: string;
  project: ValidatedProject;
  assets: AssetRef[];
}

export type SaveStatus = "created" | "unchanged" | "replayed";
export interface SaveOutcome {
  status: SaveStatus;
  revision: RevisionMeta;
}

export interface CreateProjectInput {
  /** Client-chosen UUID v4: repeating the same create is a no-op (idempotent). */
  siteId: string;
  name: string;
  /** First revision, saved atomically with the website. */
  first: { project: ValidatedProject; assets: AssetRef[]; opId: OperationId } | null;
}

export interface SaveRevisionInput extends ProjectContent {
  projectId: ProjectId;
  /** Optimistic concurrency: must equal the latest revision, else STALE_REVISION. */
  expectedParent: RevisionId | null;
  /** Same id ⇒ same save: a repeated request returns the committed revision. */
  opId: OperationId;
}

export interface RestoreRevisionInput {
  projectId: ProjectId;
  revision: RevisionId;
  expectedParent: RevisionId | null;
  opId: OperationId;
}

export interface ProjectRepository {
  readonly storage: StorageKind;
  list(): Promise<Result<ProjectSummary[]>>;
  get(id: ProjectId): Promise<Result<ProjectSummary>>;
  create(input: CreateProjectInput): Promise<Result<{ summary: ProjectSummary; created: boolean }>>;
  /** `revision: null` loads the latest. */
  loadRevision(id: ProjectId, revision: RevisionId | null): Promise<Result<ProjectRevision>>;
  listRevisions(id: ProjectId): Promise<Result<RevisionMeta[]>>;
  saveRevision(input: SaveRevisionInput): Promise<Result<SaveOutcome>>;
  restoreRevision(input: RestoreRevisionInput): Promise<Result<SaveOutcome>>;
}

export type { AllowedImageMime };
export interface StoredAsset extends AssetRef {
  mime: AllowedImageMime;
  width: number;
  height: number;
  bytes: number;
  /** True if an identical image was already stored (nothing new was written). */
  deduplicated: boolean;
}
export interface AssetData {
  data: Uint8Array;
  mime: AllowedImageMime;
  width: number;
  height: number;
}
/** Storage-agnostic so assets can later move to the filesystem or object storage. */
export interface AssetRepository {
  put(input: { data: Uint8Array; mime: AllowedImageMime; sha256: Sha256Hex }): Promise<Result<StoredAsset>>;
  get(ref: AssetRef): Promise<Result<AssetData>>;
}

export interface ExportFile {
  path: string;
  sha256: Sha256Hex;
  bytes: number;
}
export interface ExportResult {
  /** Every generated file except the manifest, sorted by path. */
  files: ExportFile[];
  /** SHA-256 of the canonical manifest (sorted, no timestamps, excludes itself). */
  manifestDigest: Sha256Hex;
  /** All files including the manifest. */
  totalBytes: number;
  /** Image elements without a chosen picture (not exported). */
  omittedPlaceholders: number;
  /** Exported images without a description (alt=""). */
  imagesWithoutDescription: number;
}
export interface StaticExportInput {
  name: string;
  /** Language of the website (BCP 47, e.g. "en"). */
  lang: string;
  project: ValidatedProject;
  /** Exactly the images the project references. */
  assets: readonly AssetRef[];
}
/**
 * Milestone 4 (implemented in export/exporter.ts). The M2 placeholder took only
 * the project; a real website also needs its title, language and image references.
 */
export interface WebsiteExporter {
  exportStatic(input: StaticExportInput, assets: AssetRepository): Promise<Result<{ result: ExportResult; contents: Map<string, Uint8Array> }>>;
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
