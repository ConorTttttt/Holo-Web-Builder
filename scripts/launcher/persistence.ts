/**
 * Typed persistence endpoints of the development launcher (Milestone 3).
 *
 * Trust boundary (ADR 0007, ADR 0011): the browser is untrusted. Every request
 * body is checked here, field by field, before anything reaches the conductor:
 * exact key sets, formats, sizes, the SAME project validator the browser uses
 * (ui/src/project/validate.ts), and the SAME image sniffer
 * (shared/image-sniff.ts). Each endpoint calls exactly one allowlisted zome
 * function. Zome responses are converted to plain DTOs (no raw conductor data,
 * no raw errors) and project JSON is re-validated on the way out.
 */
import { decodeHashFromBase64, encodeHashToBase64, type ActionHash } from "@holochain/client";
import { createHash } from "node:crypto";
import { appError, err, ok, type AppError, type AppErrorCode, type Operation, type Result } from "../../shared/app-errors.ts";
import { DIGEST_HEX, sniffImage, ALLOWED_IMAGE_MIME, IMAGE_LIMITS } from "../../shared/image-sniff.ts";
import {
  ACTION_HASH_PATTERN,
  API_PATHS,
  OP_ID_PATTERN,
  SITE_ID_PATTERN,
  type AssetDataDto,
  type AssetMetaDto,
  type AssetRefDto,
  type CreateSiteResult,
  type RevisionContentDto,
  type RevisionMetaDto,
  type SaveResultDto,
  type SiteSummaryDto,
} from "../../shared/launcher-api.ts";
import { LIMITS } from "../../ui/src/project/schema.ts";
import { serializeProject, validateProject } from "../../ui/src/project/validate.ts";
import type { ZomeFn } from "./holochain-runtime.ts";

// ---- zome wire types (snake_case, msgpack) ---------------------------------

type Bytes = Uint8Array;
interface ZAssetLink {
  sha256: Bytes;
  blob: ActionHash;
}
interface ZSiteSummary {
  site: ActionHash;
  site_id: string;
  name: string;
  created_at: number | bigint;
  latest_revision: ActionHash | null;
  latest_saved_at: number | bigint | null;
  revision_count: number;
}
interface ZRevisionMeta {
  revision: ActionHash;
  site: ActionHash;
  parent: ActionHash | null;
  restored_from: ActionHash | null;
  name: string;
  saved_at: number | bigint;
  chain_seq: number;
  project_bytes: number;
  asset_count: number;
}
interface ZRevisionContent {
  meta: ZRevisionMeta;
  project_json: string;
  assets: ZAssetLink[];
}
interface ZSaveOutput {
  status: "created" | "unchanged" | "replayed";
  revision: ZRevisionMeta;
}
interface ZAssetMeta {
  blob: ActionHash;
  sha256: Bytes;
  mime: string;
  width: number;
  height: number;
  bytes: number;
  deduplicated: boolean;
}

/** What the persistence handlers need from the runtime (a fake in unit tests). */
export interface ZomeCaller {
  call<T>(fn: ZomeFn, payload: unknown, operation: Operation, timeoutMs?: number): Promise<Result<T>>;
}

// ---- request validation (pure) ---------------------------------------------

type Body = Record<string, unknown>;
const bad = (operation: Operation): Result<never> => err(appError("INVALID_INPUT", { operation }));

/** The body must be a plain object with exactly these keys (optional ones may be absent). */
export function exactObject(v: unknown, required: readonly string[], optional: readonly string[] = []): Body | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const proto = Object.getPrototypeOf(v) as unknown;
  if (proto !== Object.prototype && proto !== null) return null;
  const keys = Object.keys(v);
  if (keys.some((k) => !required.includes(k) && !optional.includes(k))) return null;
  if (required.some((k) => !Object.prototype.hasOwnProperty.call(v, k))) return null;
  return v as Body;
}

/** HoloHash ActionHash from its base64url form, with the type prefix checked. */
export function parseActionHash(v: unknown): ActionHash | null {
  if (typeof v !== "string" || !ACTION_HASH_PATTERN.test(v)) return null;
  try {
    const h = decodeHashFromBase64(v);
    return h.length === 39 && h[0] === 0x84 && h[1] === 0x29 && h[2] === 0x24 ? h : null;
  } catch {
    return null;
  }
}

const nullableHash = (v: unknown): ActionHash | null | undefined => (v === null ? null : (parseActionHash(v) ?? undefined));

const UNSAFE_NAME = new RegExp("[" + [[0x0, 0x1f], [0x7f, 0x9f], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180e, 0x180e], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff, 0xfeff], [0xfff9, 0xfffb]].map(([a, b]) => `\\u{${(a as number).toString(16)}}-\\u{${(b as number).toString(16)}}`).join("") + "]", "u");

/** Website names: 1-120 characters, not blank, no control/bidi/invisible characters (mirrors integrity). */
export function validName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const n = [...v].length;
  return n >= 1 && n <= LIMITS.maxNameLength && v.trim() !== "" && !UNSAFE_NAME.test(v) ? v : null;
}

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
export const bytesToHex = (b: Uint8Array): string => Buffer.from(b).toString("hex");

/**
 * Validate project + asset list. The asset list must name exactly the digests
 * the project references (sorted, unique), each with a valid locator.
 */
export function validateProjectAndAssets(project: unknown, assets: unknown, operation: Operation): Result<{ json: string; links: ZAssetLink[] }> {
  const r = validateProject(project);
  if (!r.ok) return err(appError("VALIDATION_FAILED", { operation }));
  if (!Array.isArray(assets) || assets.length > 200) return bad(operation);
  const links: ZAssetLink[] = [];
  const shas: string[] = [];
  for (const a of assets) {
    const o = exactObject(a, ["sha256", "asset"]);
    const blob = o === null ? null : parseActionHash(o["asset"]);
    if (o === null || typeof o["sha256"] !== "string" || !DIGEST_HEX.test(o["sha256"]) || blob === null) return bad(operation);
    shas.push(o["sha256"]);
    links.push({ sha256: hexToBytes(o["sha256"]), blob });
  }
  const sortedUnique = shas.every((s, i) => i === 0 || (shas[i - 1] as string) < s);
  if (!sortedUnique || shas.join() !== r.assetRefs.join()) return err(appError("VALIDATION_FAILED", { operation }));
  const json = serializeProject(r.project);
  if (Buffer.byteLength(json, "utf8") > LIMITS.maxProjectBytes) return err(appError("OVERSIZED", { operation }));
  return ok({ json, links });
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Decode and check an uploaded image: size, digest, signature-sniffed type, limits. */
export function validateAssetUpload(body: unknown): Result<{ mime: string; sha256: Uint8Array; data: Uint8Array }> {
  const operation: Operation = "asset.put";
  const o = exactObject(body, ["mime", "sha256", "dataBase64"]);
  if (o === null) return bad(operation);
  const { mime, sha256, dataBase64 } = o;
  if (typeof mime !== "string" || typeof sha256 !== "string" || !DIGEST_HEX.test(sha256) || typeof dataBase64 !== "string" || !BASE64.test(dataBase64) || dataBase64.length % 4 !== 0) {
    return bad(operation);
  }
  if (!(ALLOWED_IMAGE_MIME as readonly string[]).includes(mime)) return err(appError("UNSUPPORTED_MEDIA", { operation }));
  if (dataBase64.length > Math.ceil(IMAGE_LIMITS.maxBytes / 3) * 4) return err(appError("OVERSIZED", { operation }));
  const data = new Uint8Array(Buffer.from(dataBase64, "base64"));
  if (data.length === 0) return bad(operation);
  if (data.length > IMAGE_LIMITS.maxBytes) return err(appError("OVERSIZED", { operation }));
  if (createHash("sha256").update(data).digest("hex") !== sha256) return err(appError("VALIDATION_FAILED", { operation }));
  const s = sniffImage(data);
  if (!s.ok) return err(appError(s.reason === "too-large" ? "OVERSIZED" : "UNSUPPORTED_MEDIA", { operation }));
  // Never trust the declared type: it must equal what the bytes are.
  if (s.info.mime !== mime) return err(appError("UNSUPPORTED_MEDIA", { operation }));
  return ok({ mime, sha256: hexToBytes(sha256), data });
}

// ---- response conversion ----------------------------------------------------

const ms = (micros: number | bigint): number => Math.floor(Number(micros) / 1000);
const b64 = (h: ActionHash): string => encodeHashToBase64(h);
const b64n = (h: ActionHash | null): string | null => (h === null ? null : b64(h));

export const toSiteDto = (s: ZSiteSummary): SiteSummaryDto => ({
  site: b64(s.site),
  siteId: s.site_id,
  name: s.name,
  createdAt: ms(s.created_at),
  latestRevision: b64n(s.latest_revision),
  latestSavedAt: s.latest_saved_at === null ? null : ms(s.latest_saved_at),
  revisionCount: s.revision_count,
});

export const toRevisionDto = (m: ZRevisionMeta): RevisionMetaDto => ({
  revision: b64(m.revision),
  site: b64(m.site),
  parent: b64n(m.parent),
  restoredFrom: b64n(m.restored_from),
  name: m.name,
  savedAt: ms(m.saved_at),
  projectBytes: m.project_bytes,
  assetCount: m.asset_count,
});

const toAssetRefs = (links: ZAssetLink[]): AssetRefDto[] => links.map((l) => ({ sha256: bytesToHex(l.sha256), asset: b64(l.blob) }));

const toAssetMeta = (m: ZAssetMeta): AssetMetaDto => ({
  asset: b64(m.blob),
  sha256: bytesToHex(m.sha256),
  mime: m.mime,
  width: m.width,
  height: m.height,
  bytes: m.bytes,
  deduplicated: m.deduplicated,
});

// ---- handlers ----------------------------------------------------------------

/** HTTP status for an AppError code returned by a persistence endpoint. */
export function httpStatusFor(code: AppErrorCode): number {
  switch (code) {
    case "INVALID_INPUT":
      return 400;
    case "NOT_FOUND":
      return 404;
    case "STALE_REVISION":
    case "CONFLICT":
    case "STALE_RELEASE":
    case "SITE_MISMATCH":
    case "OP_ID_CONFLICT":
      return 409;
    case "CONFIRMATION_EXPIRED":
      return 410;
    case "OVERSIZED":
      return 413;
    case "UNSUPPORTED_MEDIA":
      return 415;
    case "VALIDATION_FAILED":
      return 422;
    case "CONDUCTOR_UNAVAILABLE":
    case "CONDUCTOR_STARTING":
    case "PUBLISHING_UNAVAILABLE":
    case "IMPORT_UNAVAILABLE":
      return 503;
    case "IMPORT_BUSY":
      return 409;
    case "IMPORT_CANCELLED":
      return 499;
    case "IMPORT_DEADLINE":
      return 504;
    case "IMPORT_MEMORY":
      return 507;
    case "TIMEOUT":
    case "SAVE_OUTCOME_UNKNOWN":
    case "PUBLISH_OUTCOME_UNKNOWN":
      return 504;
    default:
      return 502;
  }
}

/**
 * A write. A `CONFLICT` (HeadMoved) is known to have written nothing, so it is
 * retried a few times. A timeout or lost connection may or may not have
 * committed: report SAVE_OUTCOME_UNKNOWN and let the client resend the same
 * op_id, which the zome resolves (replayed / created / stale).
 */
async function write<T>(z: ZomeCaller, fn: ZomeFn, payload: unknown, operation: Operation): Promise<Result<T>> {
  for (let attempt = 1; ; attempt++) {
    const r = await z.call<T>(fn, payload, operation, 60_000);
    if (r.ok || r.error.code !== "CONFLICT" || attempt >= 4) {
      if (!r.ok && (r.error.code === "TIMEOUT" || r.error.code === "NETWORK")) return err(appError("SAVE_OUTCOME_UNKNOWN", { operation }));
      return r;
    }
    await new Promise((res) => setTimeout(res, 25 * attempt));
  }
}

const map = <A, B>(r: Result<A>, f: (a: A) => B): Result<B> => (r.ok ? ok(f(r.value)) : r);

export type PersistenceHandler = (z: ZomeCaller, body: unknown) => Promise<Result<unknown>>;

export const PERSISTENCE_HANDLERS: Readonly<Record<string, PersistenceHandler>> = {
  [API_PATHS.sitesList]: async (z, body) => {
    if (exactObject(body, []) === null) return bad("zome.list_sites");
    return map(await z.call<ZSiteSummary[]>("list_sites", null, "zome.list_sites"), (l) => l.map(toSiteDto));
  },

  [API_PATHS.sitesGet]: async (z, body) => {
    const o = exactObject(body, ["site"]);
    const site = o === null ? null : parseActionHash(o["site"]);
    if (site === null) return bad("zome.get_site");
    return map(await z.call<ZSiteSummary>("get_site", { site }, "zome.get_site"), toSiteDto);
  },

  [API_PATHS.sitesCreate]: async (z, body): Promise<Result<CreateSiteResult>> => {
    const op: Operation = "zome.create_site";
    const o = exactObject(body, ["siteId", "name", "first"]);
    if (o === null || typeof o["siteId"] !== "string" || !SITE_ID_PATTERN.test(o["siteId"])) return bad(op);
    const name = validName(o["name"]);
    if (name === null) return bad(op);
    let first: { project_json: string; assets: ZAssetLink[]; op_id: string } | null = null;
    if (o["first"] !== null) {
      const f = exactObject(o["first"], ["project", "assets", "opId"]);
      if (f === null || typeof f["opId"] !== "string" || !OP_ID_PATTERN.test(f["opId"])) return bad(op);
      const v = validateProjectAndAssets(f["project"], f["assets"], "project.save");
      if (!v.ok) return v;
      first = { project_json: v.value.json, assets: v.value.links, op_id: f["opId"] };
    }
    const r = await write<{ summary: ZSiteSummary; created: boolean }>(z, "create_site", { site_id: o["siteId"], name, first }, op);
    return map(r, (v) => ({ summary: toSiteDto(v.summary), created: v.created }));
  },

  [API_PATHS.revisionsList]: async (z, body) => {
    const o = exactObject(body, ["site"]);
    const site = o === null ? null : parseActionHash(o["site"]);
    if (site === null) return bad("zome.list_revisions");
    return map(await z.call<ZRevisionMeta[]>("list_revisions", { site }, "zome.list_revisions"), (l) => l.map(toRevisionDto));
  },

  [API_PATHS.revisionsLoad]: async (z, body): Promise<Result<RevisionContentDto>> => {
    const op: Operation = "zome.load_revision";
    const o = exactObject(body, ["site", "revision"]);
    const site = o === null ? null : parseActionHash(o["site"]);
    const revision = o === null ? undefined : nullableHash(o["revision"]);
    if (site === null || revision === undefined) return bad(op);
    const r = await z.call<ZRevisionContent>("load_revision", { site, revision }, op);
    if (!r.ok) return r;
    // Defence in depth: stored content is re-validated before it leaves the launcher.
    let parsed: unknown;
    try {
      parsed = JSON.parse(r.value.project_json) as unknown;
    } catch {
      return err(appError("VALIDATION_FAILED", { operation: "project.load" }));
    }
    const v = validateProject(parsed);
    if (!v.ok) return err(appError("VALIDATION_FAILED", { operation: "project.load" }));
    return ok({ meta: toRevisionDto(r.value.meta), project: v.project.data, assets: toAssetRefs(r.value.assets) });
  },

  [API_PATHS.revisionsSave]: async (z, body): Promise<Result<SaveResultDto>> => {
    const op: Operation = "zome.save_revision";
    const o = exactObject(body, ["site", "expectedParent", "name", "project", "assets", "opId"]);
    if (o === null) return bad(op);
    const site = parseActionHash(o["site"]);
    const expected = nullableHash(o["expectedParent"]);
    const name = validName(o["name"]);
    if (site === null || expected === undefined || name === null || typeof o["opId"] !== "string" || !OP_ID_PATTERN.test(o["opId"])) return bad(op);
    const v = validateProjectAndAssets(o["project"], o["assets"], "project.save");
    if (!v.ok) return v;
    const r = await write<ZSaveOutput>(z, "save_revision", { site, expected_parent: expected, name, project_json: v.value.json, assets: v.value.links, op_id: o["opId"] }, op);
    return map(r, (s) => ({ status: s.status, revision: toRevisionDto(s.revision) }));
  },

  [API_PATHS.revisionsRestore]: async (z, body): Promise<Result<SaveResultDto>> => {
    const op: Operation = "zome.restore_revision";
    const o = exactObject(body, ["site", "revision", "expectedParent", "opId"]);
    if (o === null) return bad(op);
    const site = parseActionHash(o["site"]);
    const revision = parseActionHash(o["revision"]);
    const expected = nullableHash(o["expectedParent"]);
    if (site === null || revision === null || expected === undefined || typeof o["opId"] !== "string" || !OP_ID_PATTERN.test(o["opId"])) return bad(op);
    const r = await write<ZSaveOutput>(z, "restore_revision", { site, revision, expected_parent: expected, op_id: o["opId"] }, op);
    return map(r, (s) => ({ status: s.status, revision: toRevisionDto(s.revision) }));
  },

  [API_PATHS.assetsPut]: async (z, body): Promise<Result<AssetMetaDto>> => {
    const v = validateAssetUpload(body);
    if (!v.ok) return v;
    const r = await write<ZAssetMeta>(z, "put_asset", { mime: v.value.mime, sha256: v.value.sha256, data: v.value.data }, "zome.put_asset");
    return map(r, toAssetMeta);
  },

  [API_PATHS.assetsGet]: async (z, body): Promise<Result<AssetDataDto>> => {
    const op: Operation = "zome.get_asset";
    const o = exactObject(body, ["asset"]);
    const blob = o === null ? null : parseActionHash(o["asset"]);
    if (blob === null) return bad(op);
    const r = await z.call<{ meta: ZAssetMeta; data: Uint8Array }>("get_asset", { blob }, op);
    if (!r.ok) return r;
    // Only bytes that are still an allowed image ever go to the browser.
    const s = sniffImage(r.value.data);
    if (!s.ok || s.info.mime !== r.value.meta.mime) return err(appError("UNSUPPORTED_MEDIA", { operation: "asset.get" }));
    return ok({ meta: toAssetMeta(r.value.meta), dataBase64: Buffer.from(r.value.data).toString("base64") });
  },
};

export function isPersistencePath(p: string): boolean {
  return Object.prototype.hasOwnProperty.call(PERSISTENCE_HANDLERS, p);
}

export type { AppError };
