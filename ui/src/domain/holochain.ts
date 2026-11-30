/**
 * Milestone 3 adapters: ProjectRepository and AssetRepository backed by the
 * owner's private Holochain source chain, reached ONLY through the development
 * launcher's typed endpoints (the browser holds no Holochain credentials,
 * ADR 0007). Nothing is cached or stored in the browser: no localStorage, no
 * IndexedDB. Everything returned is re-validated here before the editor uses it.
 *
 * Transport details stay in this file; the editor and React state see only the
 * domain types in types.ts.
 */
import { appError, err, ok, type Result } from "../../../shared/app-errors";
import { DIGEST_HEX, sniffImage } from "../../../shared/image-sniff";
import {
  API_PATHS,
  type AssetDataDto,
  type AssetMetaDto,
  type AssetRefDto,
  type CreateSiteResult,
  type RevisionContentDto,
  type RevisionMetaDto,
  type SaveResultDto,
  type SiteSummaryDto,
} from "../../../shared/launcher-api";
import { persistenceCall } from "../launcher/client";
import { validateProject } from "../project/validate";
import { sha256Hex } from "./content";
import type {
  AssetData,
  AssetLocator,
  AssetRef,
  AssetRepository,
  ProjectId,
  ProjectRepository,
  ProjectSummary,
  RevisionId,
  RevisionMeta,
  SaveOutcome,
  Sha256Hex,
  StoredAsset,
} from "./types";

const toSummary = (s: SiteSummaryDto): ProjectSummary => ({
  id: s.site as ProjectId,
  siteId: s.siteId,
  name: s.name,
  storage: "holochain-private",
  createdAt: s.createdAt,
  lastSavedAt: s.latestSavedAt,
  latestRevision: s.latestRevision as RevisionId | null,
  revisionCount: s.revisionCount,
});

const toMeta = (m: RevisionMetaDto): RevisionMeta => ({
  id: m.revision as RevisionId,
  projectId: m.site as ProjectId,
  parent: m.parent as RevisionId | null,
  restoredFrom: m.restoredFrom as RevisionId | null,
  name: m.name,
  savedAt: m.savedAt,
  projectBytes: m.projectBytes,
  assetCount: m.assetCount,
});

const toRefs = (a: AssetRefDto[]): AssetRef[] => a.map((x) => ({ sha256: x.sha256 as Sha256Hex, locator: x.asset as AssetLocator }));
const fromRefs = (a: readonly AssetRef[]): AssetRefDto[] => [...a].sort((x, y) => (x.sha256 < y.sha256 ? -1 : 1)).map((x) => ({ sha256: x.sha256, asset: x.locator }));
const saved = (r: Result<SaveResultDto>): Result<SaveOutcome> => (r.ok ? ok({ status: r.value.status, revision: toMeta(r.value.revision) }) : r);

export const holochainProjectRepository: ProjectRepository = {
  storage: "holochain-private",

  async list() {
    const r = await persistenceCall<SiteSummaryDto[]>(API_PATHS.sitesList, {});
    return r.ok ? ok(r.value.map(toSummary)) : r;
  },

  async get(id) {
    const r = await persistenceCall<SiteSummaryDto>(API_PATHS.sitesGet, { site: id });
    return r.ok ? ok(toSummary(r.value)) : r;
  },

  async create(input) {
    const first = input.first === null ? null : { project: input.first.project.data, assets: fromRefs(input.first.assets), opId: input.first.opId };
    const r = await persistenceCall<CreateSiteResult>(API_PATHS.sitesCreate, { siteId: input.siteId, name: input.name, first });
    return r.ok ? ok({ summary: toSummary(r.value.summary), created: r.value.created }) : r;
  },

  async loadRevision(id, revision) {
    const r = await persistenceCall<RevisionContentDto>(API_PATHS.revisionsLoad, { site: id, revision });
    if (!r.ok) return r;
    // Validation boundary (ADR 0008): nothing reaches GrapesJS unvalidated, even from our own launcher.
    const v = validateProject(r.value.project);
    if (!v.ok) return err(appError("VALIDATION_FAILED", { operation: "project.load" }));
    const assets = toRefs(r.value.assets);
    if (assets.some((a) => !DIGEST_HEX.test(a.sha256)) || assets.map((a) => a.sha256).join() !== v.assetRefs.join()) {
      return err(appError("VALIDATION_FAILED", { operation: "project.load" }));
    }
    return ok({ meta: toMeta(r.value.meta), project: v.project, assets });
  },

  async listRevisions(id) {
    const r = await persistenceCall<RevisionMetaDto[]>(API_PATHS.revisionsList, { site: id });
    return r.ok ? ok(r.value.map(toMeta)) : r;
  },

  async saveRevision(input) {
    return saved(
      await persistenceCall<SaveResultDto>(API_PATHS.revisionsSave, {
        site: input.projectId,
        expectedParent: input.expectedParent,
        name: input.name,
        project: input.project.data,
        assets: fromRefs(input.assets),
        opId: input.opId,
      }),
    );
  },

  async restoreRevision(input) {
    return saved(await persistenceCall<SaveResultDto>(API_PATHS.revisionsRestore, { site: input.projectId, revision: input.revision, expectedParent: input.expectedParent, opId: input.opId }));
  },
};

function toBase64(data: Uint8Array): string {
  let s = "";
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export const holochainAssetRepository: AssetRepository = {
  async put({ data, mime, sha256 }) {
    const r = await persistenceCall<AssetMetaDto>(API_PATHS.assetsPut, { mime, sha256, dataBase64: toBase64(data) });
    if (!r.ok) return r;
    const m = r.value;
    if (m.sha256 !== sha256 || m.mime !== mime) return err(appError("INTERNAL", { operation: "asset.put" }));
    const stored: StoredAsset = { sha256, locator: m.asset as AssetLocator, mime, width: m.width, height: m.height, bytes: m.bytes, deduplicated: m.deduplicated };
    return ok(stored);
  },

  async get(ref) {
    const r = await persistenceCall<AssetDataDto>(API_PATHS.assetsGet, { asset: ref.locator });
    if (!r.ok) return r;
    let data: Uint8Array;
    try {
      data = fromBase64(r.value.dataBase64);
    } catch {
      return err(appError("UNSUPPORTED_MEDIA", { operation: "asset.get" }));
    }
    // Only bytes that are an allowed image AND hash to the referenced digest are used.
    const s = sniffImage(data);
    if (!s.ok || (await sha256Hex(data)) !== ref.sha256) return err(appError("UNSUPPORTED_MEDIA", { operation: "asset.get" }));
    const out: AssetData = { data, mime: s.info.mime, width: s.info.width, height: s.info.height };
    return ok(out);
  },
};
