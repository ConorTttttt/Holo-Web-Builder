/**
 * Contract between the browser UI and the development launcher's JSON API.
 * Development only (see docs/security/dev-launcher.md). All endpoints are POST,
 * same-origin, JSON, and (except /api/session) require a Bearer session token.
 */
import type { AppError } from "./app-errors.ts";

export const API_PATHS = {
  session: "/api/session",
  sessionEnd: "/api/session/end",
  status: "/api/status",
  ping: "/api/holochain/ping",
  // Milestone 3: private persistence (each maps to exactly one zome function).
  sitesList: "/api/sites/list",
  sitesCreate: "/api/sites/create",
  sitesGet: "/api/sites/get",
  revisionsList: "/api/revisions/list",
  revisionsLoad: "/api/revisions/load",
  revisionsSave: "/api/revisions/save",
  revisionsRestore: "/api/revisions/restore",
  assetsPut: "/api/assets/put",
  assetsGet: "/api/assets/get",
  // Milestone 5: publishing (separate app and cell; each maps to fixed zome functions).
  publishStatus: "/api/publish/status",
  publishState: "/api/publish/state",
  publishPrepare: "/api/publish/prepare",
  publishConfirm: "/api/publish/confirm",
  verifyEvidence: "/api/verify/evidence",
  // IMP-1A: website import through the isolated import process (no Holochain access).
  importRun: "/api/import/run",
  importCancel: "/api/import/cancel",
} as const;

export interface SessionRequest {
  launchSecret: string;
}
export interface SessionResponse {
  sessionToken: string;
  idleTimeoutSeconds: number;
}

export type ConductorState = "starting" | "running" | "stopped" | "failed";

export interface LauncherStatus {
  /** Always "development": this launcher is not the production architecture. */
  launcher: "development";
  conductor: ConductorState;
  /** Isolated, project-owned loopback bootstrap/relay; never public services. */
  network: "loopback-isolated";
  appInstalled: boolean;
  /** Zome functions the session's signing capability allows (minimum set). */
  allowedFunctions: string[];
  /** Where saved websites live: the owner's private Holochain source chain. */
  projectPersistence: "holochain-private";
  /** DNA hash of the running application data format (public information). */
  dnaHash: string | null;
  /** Milestone 5: the separate publishing app (never affects the editor). */
  publishing: PublishingStatus;
  /**
   * IMP-1A: website import. "available" only when the launcher was started with --site-import
   * AND every isolation control passed its self-test; otherwise the reason (no fallback).
   */
  siteImport: { state: "available" | "unavailable"; reason: string | null };
}

export type PublishingState = "starting" | "running" | "disabled" | "unavailable";
export interface PublishingStatus {
  state: PublishingState;
  /**
   * "local-only": a random network seed private to this installation (default; no other
   * agent can be reached). "test-network": an explicitly configured synthetic test network.
   */
  network: "local-only" | "test-network";
  /** Publishing cell DNA hash = the publishing network identity (public information). */
  publishingDna: string | null;
}

export interface PingResult {
  roundTripMs: number;
  /** Shortened public agent key (public information). */
  agentShort: string;
  dnaName: string;
}

export type ApiResponse<T> = { ok: true; value: T } | { ok: false; error: AppError };

/** Upper bound for any API request body, unless raised for one path below. */
export const MAX_API_BODY_BYTES = 4096;
/** Project JSON is limited to 256 KiB; the envelope adds names, ids and asset refs. */
export const MAX_SAVE_BODY_BYTES = 256 * 1024 + 32 * 1024;
/** Assets are limited to 1 MiB; base64 adds a third, plus a small envelope. */
export const MAX_ASSET_BODY_BYTES = Math.ceil((1024 * 1024) / 3) * 4 + 1024;
/** Website import: the whole selection (16 MiB) as base64, plus paths and the envelope. */
export const MAX_IMPORT_BODY_BYTES = Math.ceil((16 * 1024 * 1024) / 3) * 4 + 128 * 1024;

export function maxBodyBytes(path: string): number {
  if (path === API_PATHS.verifyEvidence || path === API_PATHS.publishPrepare || path === API_PATHS.publishConfirm) return MAX_API_BODY_BYTES;
  if (path === API_PATHS.revisionsSave || path === API_PATHS.sitesCreate) return MAX_SAVE_BODY_BYTES;
  if (path === API_PATHS.assetsPut) return MAX_ASSET_BODY_BYTES;
  if (path === API_PATHS.importRun) return MAX_IMPORT_BODY_BYTES;
  return MAX_API_BODY_BYTES;
}

// ---- Milestone 3 DTOs (browser <-> launcher). Hashes are HoloHash base64url
// strings; digests are lowercase hex; times are milliseconds since the epoch.

/** ActionHash in Holochain's base64url form: "uhCkk" + 48 characters. */
export const ACTION_HASH_PATTERN = /^uhCkk[A-Za-z0-9_-]{48}$/;
export const SITE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const OP_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export interface AssetRefDto {
  /** SHA-256 of the image bytes, lowercase hex (the reference used in project JSON). */
  sha256: string;
  /** Opaque locator of the stored copy (AssetBlob action hash). */
  asset: string;
}

export interface SiteSummaryDto {
  site: string;
  siteId: string;
  name: string;
  createdAt: number;
  latestRevision: string | null;
  latestSavedAt: number | null;
  revisionCount: number;
}

export interface RevisionMetaDto {
  revision: string;
  site: string;
  parent: string | null;
  restoredFrom: string | null;
  name: string;
  savedAt: number;
  projectBytes: number;
  assetCount: number;
}

export interface RevisionContentDto {
  meta: RevisionMetaDto;
  /** Validated by the launcher; the browser validates again before GrapesJS. */
  project: unknown;
  assets: AssetRefDto[];
}

export interface CreateSiteRequest {
  siteId: string;
  name: string;
  first: { project: unknown; assets: AssetRefDto[]; opId: string } | null;
}
export interface CreateSiteResult {
  summary: SiteSummaryDto;
  created: boolean;
}

export interface SaveRevisionRequest {
  site: string;
  expectedParent: string | null;
  name: string;
  project: unknown;
  assets: AssetRefDto[];
  opId: string;
}
export interface RestoreRevisionRequest {
  site: string;
  revision: string;
  expectedParent: string | null;
  opId: string;
}
export type SaveStatus = "created" | "unchanged" | "replayed";
export interface SaveResultDto {
  status: SaveStatus;
  revision: RevisionMetaDto;
}

export interface PutAssetRequest {
  /** Declared type; the launcher and the zome both check it against the bytes. */
  mime: string;
  sha256: string;
  dataBase64: string;
}
export interface AssetMetaDto {
  asset: string;
  sha256: string;
  mime: string;
  width: number;
  height: number;
  bytes: number;
  deduplicated: boolean;
}
export interface AssetDataDto {
  meta: AssetMetaDto;
  dataBase64: string;
}
/** Launch secret and session token: 32 random bytes, base64url (43 chars). */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

// ---- Milestone 5 DTOs ----------------------------------------------------------

/** Publish confirmation token: 32 random bytes, base64url (43 chars). */
export const CONFIRMATION_PATTERN = TOKEN_PATTERN;
/** BCP 47-like language tag accepted for website files. */
export const LANG_PATTERN = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;

export interface OwnReleaseDto {
  release: string;
  previous: string | null;
  manifestDigest: string;
  committedAt: number;
  /** PRIVATE (owner only): the saved revision these files came from. */
  revision: string;
  /** Distinct other agents that signed a validation receipt (null = not checked). */
  peerReceipts: number | null;
}

export interface PublicationStateDto {
  /** The public website identity, or null if never published. */
  publicSite: string | null;
  /** Oldest first. */
  releases: OwnReleaseDto[];
  publishingDna: string;
  publisher: string;
}

export interface PrepareRequest {
  site: string;
  revision: string;
  lang: string;
}
export interface PreparedPublicationDto {
  /** Bound to: website, saved revision, exact manifest + digest, public identity, previous. */
  confirmation: string;
  expiresInSeconds: number;
  revision: string;
  revisionSavedAt: number;
  name: string;
  lang: string;
  manifestDigest: string;
  files: { path: string; bytes: number }[];
  totalBytes: number;
  /** null = a new public website identity will be created. */
  publicSite: string | null;
  previousRelease: string | null;
  publisher: string;
  publishingDna: string;
  network: "local-only" | "test-network";
}

export interface ConfirmRequest {
  confirmation: string;
  opId: string;
}
export interface PublishResultDto {
  publicSite: string;
  release: string;
  previous: string | null;
  committedAt: number;
  manifestDigest: string;
  replayed: boolean;
}

export interface EvidenceRequest {
  release: string;
}

// ---- IMP-1A: website import DTOs ------------------------------------------------------------

export interface ImportRunRequest {
  /** 22 base64url characters chosen by the browser for this attempt; results for any other attempt are ignored. */
  attempt: string;
  op: "inspect" | "convert";
  /** The chosen source document (convert); null for inspect. */
  source: string | null;
  /** The person's selected files as bytes (never paths on this computer). */
  files: { path: string; dataBase64: string }[];
}
/**
 * IMP-1B: optimise one oversized raster of the reviewed selection (same endpoint, same files and
 * source as the conversion under review, plus the inert resource id and an optional pinned
 * original digest). The reply carries the original and ONE proposal as base64, for review only.
 */
export interface ImportOptimiseRequest {
  attempt: string;
  op: "optimise";
  source: string;
  files: { path: string; dataBase64: string }[];
  resourceId: string;
  originalSha256: string | null;
  mode: "png-lossless" | "webp-lossless" | "webp-lossy";
  maxSide: number | null;
  quality: number | null;
}
export interface ImportCancelRequest {
  attempt: string;
}
