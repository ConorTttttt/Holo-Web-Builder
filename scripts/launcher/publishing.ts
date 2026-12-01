/**
 * Typed PUBLISHING endpoints of the development launcher (Milestone 5; ADR 0014).
 *
 * Trust boundary (ADR 0007): the browser is untrusted. Requests carry only website /
 * revision / release identifiers, a language tag, a confirmation token and an op id;
 * never cell ids, agent keys, function names or digests to sign. Exact key sets are
 * enforced, so a request cannot substitute a cell, an agent or a zome function.
 *
 * The confirmation binding (M5 implementation §7): `prepare` READS the saved revision
 * and its images from the website cell, regenerates the website files HERE with the
 * deterministic exporter, computes the manifest digest, reads the current public
 * identity and latest release, and returns a single-purpose confirmation token bound to
 * exactly {website, saved revision, manifest bytes + digest, public identity, previous
 * release}. `confirm` commits exactly those values; the browser cannot change them.
 * The website cell is only read (WEBSITE_READ_FUNCTIONS); every publication write is one
 * atomic call to the publishing cell.
 */
import { encodeHashToBase64, type ActionHash, type AgentPubKey } from "@holochain/client";
import { randomBytes } from "node:crypto";
import { appError, err, ok, type Operation, type Result } from "../../shared/app-errors.ts";
import { sniffImage, type AllowedImageMime } from "../../shared/image-sniff.ts";
import {
  API_PATHS,
  CONFIRMATION_PATTERN,
  LANG_PATTERN,
  OP_ID_PATTERN,
  type OwnReleaseDto,
  type PreparedPublicationDto,
  type PublicationStateDto,
  type PublishResultDto,
} from "../../shared/launcher-api.ts";
import { EVIDENCE_PROTOCOL, PUBLISHING_PROTOCOL, VERIFY_LIMITS, type ReleaseEvidence, type ReleaseObservation } from "../../shared/release-verify.ts";
import { generateStaticSite } from "../../ui/src/export/static-site.ts";
import { validateProject } from "../../ui/src/project/validate.ts";
import type { PublishingFn, WebsiteReadFn } from "./holochain-runtime.ts";
import { bytesToHex, exactObject, hexToBytes, parseActionHash } from "./persistence.ts";

/** What the publishing handlers need from the runtime (a fake in unit tests). */
export interface PublishingRuntime {
  publishingState: "starting" | "running" | "disabled" | "unavailable";
  publishingNetwork: "local-only" | "test-network";
  publishingDna(): string | null;
  agentKey(): string | null;
  callPublishing<T>(fn: PublishingFn, payload: unknown, operation: Operation, timeoutMs?: number): Promise<Result<T>>;
  readWebsite<T>(fn: WebsiteReadFn, payload: unknown, operation: Operation): Promise<Result<T>>;
}

// ---- zome wire types ----------------------------------------------------------
type Bytes = Uint8Array;
interface ZOwnRelease {
  release: ActionHash;
  previous: ActionHash | null;
  manifest_digest: Bytes;
  committed_at: number | bigint;
  private_revision: ActionHash;
}
interface ZOwnPublication {
  private_site_id: string;
  site: ActionHash;
  releases: ZOwnRelease[];
}
interface ZPublishOutput {
  site: ActionHash;
  release: ActionHash;
  previous: ActionHash | null;
  committed_at: number | bigint;
  replayed: boolean;
}
interface ZReleaseRecord {
  release: ActionHash;
  author: AgentPubKey;
  committed_at: number | bigint;
  schema_version: number;
  site: ActionHash;
  previous: ActionHash | null;
  manifest_format: string;
  digest_algorithm: string;
  manifest_digest: Bytes;
}
interface ZSiteInfo {
  site: ActionHash;
  author: AgentPubKey;
  created_at: number | bigint;
}
interface ZSiteHistory {
  site: ActionHash;
  releases: ZReleaseRecord[];
  unavailable: number;
  truncated: boolean;
}
interface ZSiteSummary {
  site_id: string;
}
interface ZRevisionContent {
  meta: { revision: ActionHash; site: ActionHash; name: string; saved_at: number | bigint };
  project_json: string;
  assets: { sha256: Bytes; blob: ActionHash }[];
}
interface ZAssetData {
  meta: { mime: string; sha256: Bytes };
  data: Bytes;
}

const ms = (micros: number | bigint): number => Math.floor(Number(micros) / 1000);
const b64 = (h: Uint8Array): string => encodeHashToBase64(h);
const bad = (operation: Operation): Result<never> => err(appError("INVALID_INPUT", { operation }));

// ---- confirmation store ---------------------------------------------------------

interface Pending {
  privateSiteId: string;
  revision: ActionHash;
  digest: string;
  publicSite: ActionHash | null;
  previous: ActionHash | null;
  expiresAt: number;
  /** Set after a successful commit, so a retried confirm returns the same result. */
  result?: PublishResultDto;
}

export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING = 16;

export class ConfirmationStore {
  private readonly items = new Map<string, Pending>();
  private readonly now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }
  issue(p: Omit<Pending, "expiresAt">): string {
    this.sweep();
    while (this.items.size >= MAX_PENDING) this.items.delete(this.items.keys().next().value as string);
    const token = randomBytes(32).toString("base64url");
    this.items.set(token, { ...p, expiresAt: this.now() + CONFIRMATION_TTL_MS });
    return token;
  }
  get(token: string): Pending | undefined {
    this.sweep();
    return this.items.get(token);
  }
  private sweep(): void {
    const t = this.now();
    for (const [k, v] of this.items) if (v.expiresAt <= t && v.result === undefined) this.items.delete(k);
  }
}

// ---- helpers ------------------------------------------------------------------

function ownRelease(r: ZOwnRelease, receipts: number | null): OwnReleaseDto {
  return { release: b64(r.release), previous: r.previous === null ? null : b64(r.previous), manifestDigest: bytesToHex(r.manifest_digest), committedAt: ms(r.committed_at), revision: b64(r.private_revision), peerReceipts: receipts };
}

function observation(r: ZReleaseRecord): ReleaseObservation {
  return {
    release: b64(r.release),
    site: b64(r.site),
    previous: r.previous === null ? null : b64(r.previous),
    author: b64(r.author),
    committedAt: ms(r.committed_at),
    schemaVersion: r.schema_version,
    manifestFormat: r.manifest_format,
    digestAlgorithm: r.digest_algorithm,
    manifestDigest: bytesToHex(r.manifest_digest),
  };
}

async function privateSiteId(rt: PublishingRuntime, site: ActionHash, operation: Operation): Promise<Result<string>> {
  const r = await rt.readWebsite<ZSiteSummary>("get_site", { site }, operation);
  return r.ok ? ok(r.value.site_id) : r;
}

/** Regenerate the website files of one saved revision (read-only on the website cell). */
async function buildFiles(rt: PublishingRuntime, site: ActionHash, revision: ActionHash, lang: string, operation: Operation) {
  const r = await rt.readWebsite<ZRevisionContent>("load_revision", { site, revision }, operation);
  if (!r.ok) return r;
  let parsed: unknown;
  try {
    parsed = JSON.parse(r.value.project_json) as unknown;
  } catch {
    return err(appError("VALIDATION_FAILED", { operation }));
  }
  const v = validateProject(parsed);
  if (!v.ok) return err(appError("VALIDATION_FAILED", { operation }));
  const images: { sha256: string; mime: AllowedImageMime; data: Uint8Array }[] = [];
  for (const a of r.value.assets) {
    const g = await rt.readWebsite<ZAssetData>("get_asset", { blob: a.blob }, operation);
    if (!g.ok) return g;
    const s = sniffImage(g.value.data);
    if (!s.ok || s.info.mime !== g.value.meta.mime) return err(appError("UNSUPPORTED_MEDIA", { operation }));
    images.push({ sha256: bytesToHex(a.sha256), mime: s.info.mime, data: g.value.data });
  }
  const out = await generateStaticSite({ name: r.value.meta.name, lang, project: v.project, images });
  if (!out.ok) return err(appError(out.issue === "TOO_LARGE" ? "OVERSIZED" : "VALIDATION_FAILED", { operation }));
  return ok({ site: out.site, meta: r.value.meta });
}

function requireRunning(rt: PublishingRuntime, operation: Operation): Result<{ dna: string; agent: string }> {
  const dna = rt.publishingDna();
  const agent = rt.agentKey();
  if (rt.publishingState !== "running" || dna === null || agent === null) {
    return err(appError(rt.publishingState === "starting" ? "CONDUCTOR_STARTING" : "PUBLISHING_UNAVAILABLE", { operation }));
  }
  return ok({ dna, agent });
}

// ---- handlers -------------------------------------------------------------------

export type PublishingHandler = (rt: PublishingRuntime, body: unknown, store: ConfirmationStore) => Promise<Result<unknown>>;

export const PUBLISHING_HANDLERS: Readonly<Record<string, PublishingHandler>> = {
  [API_PATHS.publishStatus]: async (rt, body) => {
    if (exactObject(body, []) === null) return bad("publish.state");
    return ok({ state: rt.publishingState, network: rt.publishingNetwork, publishingDna: rt.publishingDna() });
  },

  /** The owner's publication state for one private website (releases + peer receipts). */
  [API_PATHS.publishState]: async (rt, body): Promise<Result<PublicationStateDto>> => {
    const op: Operation = "publish.state";
    const o = exactObject(body, ["site"]);
    const site = o === null ? null : parseActionHash(o["site"]);
    if (site === null) return bad(op);
    const run = requireRunning(rt, op);
    if (!run.ok) return run;
    const id = await privateSiteId(rt, site, op);
    if (!id.ok) return id;
    const p = await rt.callPublishing<ZOwnPublication | null>("my_publication", { private_site_id: id.value }, "zome.my_publication");
    if (!p.ok) return p;
    const releases: OwnReleaseDto[] = [];
    const list = p.value?.releases ?? [];
    for (const [i, r] of list.entries()) {
      // Receipts for the latest 20 only (bounded work per request).
      let n: number | null = null;
      if (i >= list.length - 20) {
        const rc = await rt.callPublishing<{ validators: AgentPubKey[] }>("release_receipts", r.release, "zome.release_receipts");
        n = rc.ok ? rc.value.validators.length : null;
      }
      releases.push(ownRelease(r, n));
    }
    return ok({ publicSite: p.value === null ? null : b64(p.value.site), releases, publishingDna: run.value.dna, publisher: run.value.agent });
  },

  /** Build the exact website files of a SAVED revision and bind a confirmation to them. */
  [API_PATHS.publishPrepare]: async (rt, body, store): Promise<Result<PreparedPublicationDto>> => {
    const op: Operation = "publish.prepare";
    const o = exactObject(body, ["site", "revision", "lang"]);
    const site = o === null ? null : parseActionHash(o["site"]);
    const revision = o === null ? null : parseActionHash(o["revision"]);
    const lang = o?.["lang"];
    if (site === null || revision === null || typeof lang !== "string" || !LANG_PATTERN.test(lang)) return bad(op);
    const run = requireRunning(rt, op);
    if (!run.ok) return run;
    const id = await privateSiteId(rt, site, op);
    if (!id.ok) return id;
    const built = await buildFiles(rt, site, revision, lang, op);
    if (!built.ok) return built;
    if (b64(built.value.meta.revision) !== b64(revision) || b64(built.value.meta.site) !== b64(site)) return err(appError("NOT_FOUND", { operation: op }));
    const p = await rt.callPublishing<ZOwnPublication | null>("my_publication", { private_site_id: id.value }, "zome.my_publication");
    if (!p.ok) return p;
    const publicSite = p.value?.site ?? null;
    const previous = p.value?.releases.at(-1)?.release ?? null;
    const s = built.value.site;
    const confirmation = store.issue({ privateSiteId: id.value, revision, digest: s.manifestDigest, publicSite, previous });
    return ok({
      confirmation,
      expiresInSeconds: CONFIRMATION_TTL_MS / 1000,
      revision: b64(revision),
      revisionSavedAt: ms(built.value.meta.saved_at),
      name: built.value.meta.name,
      lang,
      manifestDigest: s.manifestDigest,
      files: s.listed.map((f) => ({ path: f.path, bytes: f.bytes })),
      totalBytes: s.totalBytes,
      publicSite: publicSite === null ? null : b64(publicSite),
      previousRelease: previous === null ? null : b64(previous),
      publisher: run.value.agent,
      publishingDna: run.value.dna,
      network: rt.publishingNetwork,
    });
  },

  /** Commit exactly what the confirmation is bound to. Retries with the same op id replay. */
  [API_PATHS.publishConfirm]: async (rt, body, store): Promise<Result<PublishResultDto>> => {
    const op: Operation = "publish.confirm";
    const o = exactObject(body, ["confirmation", "opId"]);
    if (o === null || typeof o["confirmation"] !== "string" || !CONFIRMATION_PATTERN.test(o["confirmation"]) || typeof o["opId"] !== "string" || !OP_ID_PATTERN.test(o["opId"])) return bad(op);
    const pending = store.get(o["confirmation"]);
    if (pending === undefined) return err(appError("CONFIRMATION_EXPIRED", { operation: op }));
    if (pending.result !== undefined) return ok({ ...pending.result, replayed: true });
    const run = requireRunning(rt, op);
    if (!run.ok) return run;
    const payload = {
      op_id: o["opId"],
      private_site_id: pending.privateSiteId,
      private_revision: pending.revision,
      expected_site: pending.publicSite,
      expected_previous: pending.previous,
      manifest_digest: hexToBytes(pending.digest),
    };
    const r = await rt.callPublishing<ZPublishOutput>("publish", payload, "zome.publish", 60_000);
    if (!r.ok) {
      // A timeout or lost connection may or may not have committed: the client resends the
      // SAME confirmation + op id, which the zome resolves (replay / conflict / stale).
      if (r.error.code === "TIMEOUT" || r.error.code === "NETWORK") return err(appError("PUBLISH_OUTCOME_UNKNOWN", { operation: op }));
      return r;
    }
    const result: PublishResultDto = {
      publicSite: b64(r.value.site),
      release: b64(r.value.release),
      previous: r.value.previous === null ? null : b64(r.value.previous),
      committedAt: ms(r.value.committed_at),
      manifestDigest: pending.digest,
      replayed: r.value.replayed,
    };
    pending.result = result;
    return ok(result);
  },

  /** Evidence about a release from THIS agent's view of the publishing network. */
  [API_PATHS.verifyEvidence]: async (rt, body): Promise<Result<ReleaseEvidence>> => {
    const op: Operation = "verify.evidence";
    const o = exactObject(body, ["release"]);
    const release = o === null ? null : parseActionHash(o["release"]);
    if (release === null) return bad(op);
    const run = requireRunning(rt, op);
    if (!run.ok) return run;
    const r = await rt.callPublishing<ZReleaseRecord | null>("get_release", release, "zome.get_release");
    if (!r.ok) return r;
    if (r.value === null) return err(appError("NOT_FOUND", { operation: op }));
    const s = await rt.callPublishing<ZSiteInfo | null>("site_info", r.value.site, "zome.site_info");
    const h = await rt.callPublishing<ZSiteHistory>("site_history", r.value.site, "zome.site_history");
    return ok({
      protocol: EVIDENCE_PROTOCOL,
      source: "holochain-agent",
      network: { protocol: PUBLISHING_PROTOCOL, publishingDna: run.value.dna },
      observedAt: Date.now(),
      release: observation(r.value),
      site: s.ok && s.value !== null ? { site: b64(s.value.site), author: b64(s.value.author), createdAt: ms(s.value.created_at) } : null,
      history: h.ok ? { releases: h.value.releases.slice(0, VERIFY_LIMITS.maxHistory).map(observation), unavailable: h.value.unavailable, truncated: h.value.truncated || h.value.releases.length > VERIFY_LIMITS.maxHistory } : null,
    });
  },
};

export function isPublishingPath(p: string): boolean {
  return Object.prototype.hasOwnProperty.call(PUBLISHING_HANDLERS, p);
}
