/**
 * Repository contract + save state machine.
 *
 * InMemoryRepositoryTestDouble is a TEST DOUBLE that exists only in this file
 * and is never used by the application. It mirrors the zome's save algorithm
 * (replay → stale → unchanged → commit) and can inject faults, including
 * "committed, but the response was lost". The real adapters run the same
 * contract against a real conductor (ui/tests/contract/).
 */
import { describe, expect, it } from "vitest";
import { appError, err, ok, type AppErrorCode, type Result } from "../../../shared/app-errors";
import { serializeProject, validateProject } from "../project/validate";
import { SaveController, type Baseline } from "../editor/saveController";
import { contentKey } from "./content";
import { ASSET_REPOSITORY_CONTRACT, fixtureProject, opId, PROJECT_REPOSITORY_CONTRACT, uuid, withImage } from "./repository-contract";
import type {
  AssetData,
  AssetLocator,
  AssetRef,
  AssetRepository,
  CreateProjectInput,
  ProjectId,
  ProjectRepository,
  ProjectRevision,
  ProjectSummary,
  RestoreRevisionInput,
  RevisionId,
  RevisionMeta,
  SaveOutcome,
  SaveRevisionInput,
  Sha256Hex,
  StoredAsset,
} from "./types";
import { AVAILABILITY, unavailableExporter, unavailableReleaseRepository } from "./unavailable";

interface Stored {
  meta: RevisionMeta;
  json: string;
  assets: AssetRef[];
  opId: string;
}

class InMemoryRepositoryTestDouble implements ProjectRepository {
  readonly storage = "holochain-private" as const;
  private sites = new Map<ProjectId, { siteId: string; name: string; createdAt: number }>();
  private revisions: Stored[] = [];
  private blobs = new Map<AssetLocator, { data: Uint8Array; sha256: Sha256Hex }>();
  private clock = 1_000;
  /** Fault injection for the next write. */
  next: { kind: "fail"; code: AppErrorCode } | { kind: "commit-then-lose" } | null = null;
  calls = 0;

  private tick = (): number => (this.clock += 10);
  private latest(id: ProjectId): Stored | undefined {
    return this.revisions.filter((r) => r.meta.projectId === id).at(-1);
  }
  private summary(id: ProjectId): ProjectSummary {
    const s = this.sites.get(id)!;
    const l = this.latest(id);
    return { id, siteId: s.siteId, name: l?.meta.name ?? s.name, storage: "holochain-private", createdAt: s.createdAt, lastSavedAt: l?.meta.savedAt ?? null, latestRevision: l?.meta.id ?? null, revisionCount: this.revisions.filter((r) => r.meta.projectId === id).length };
  }
  private fault<T>(commit: () => Result<T>): Result<T> {
    this.calls++;
    const f = this.next;
    this.next = null;
    if (f?.kind === "fail") return err(appError(f.code));
    const r = commit();
    return f?.kind === "commit-then-lose" && r.ok ? err(appError("SAVE_OUTCOME_UNKNOWN")) : r;
  }
  private commit(id: ProjectId, expected: RevisionId | null, name: string, json: string, assets: AssetRef[], op: string, restoredFrom: RevisionId | null): Result<SaveOutcome> {
    const prev = this.revisions.find((r) => r.opId === op);
    if (prev !== undefined) return prev.json === json && prev.meta.name === name ? ok({ status: "replayed", revision: prev.meta }) : err(appError("INVALID_INPUT"));
    const l = this.latest(id);
    if ((l?.meta.id ?? null) !== expected) return err(appError("STALE_REVISION"));
    if (l !== undefined && l.json === json && l.meta.name === name) return ok({ status: "unchanged", revision: l.meta });
    if (assets.some((a) => this.blobs.get(a.locator)?.sha256 !== a.sha256)) return err(appError("VALIDATION_FAILED"));
    const meta: RevisionMeta = { id: `r${this.tick()}` as RevisionId, projectId: id, parent: l?.meta.id ?? null, restoredFrom, name, savedAt: this.clock, projectBytes: json.length, assetCount: assets.length };
    this.revisions.push({ meta, json, assets: assets.map(({ sha256, locator }) => ({ sha256, locator })), opId: op });
    return ok({ status: "created", revision: meta });
  }

  async list(): Promise<Result<ProjectSummary[]>> {
    return ok([...this.sites.keys()].map((id) => this.summary(id)));
  }
  async get(id: ProjectId): Promise<Result<ProjectSummary>> {
    return this.sites.has(id) ? ok(this.summary(id)) : err(appError("NOT_FOUND"));
  }
  async create(input: CreateProjectInput): Promise<Result<{ summary: ProjectSummary; created: boolean }>> {
    return this.fault(() => {
      if (input.name.trim() === "" || input.name.length > 120) return err(appError("INVALID_INPUT"));
      const existing = [...this.sites.entries()].find(([, s]) => s.siteId === input.siteId);
      if (existing !== undefined) return ok({ summary: this.summary(existing[0]), created: false });
      const id = `s${this.tick()}` as ProjectId;
      this.sites.set(id, { siteId: input.siteId, name: input.name, createdAt: this.clock });
      if (input.first !== null) this.commit(id, null, input.name, serializeProject(input.first.project), input.first.assets, input.first.opId, null);
      return ok({ summary: this.summary(id), created: true });
    });
  }
  async loadRevision(id: ProjectId, revision: RevisionId | null): Promise<Result<ProjectRevision>> {
    const r = revision === null ? this.latest(id) : this.revisions.find((x) => x.meta.id === revision && x.meta.projectId === id);
    if (r === undefined) return err(appError("NOT_FOUND"));
    const v = validateProject(JSON.parse(r.json));
    return v.ok ? ok({ meta: r.meta, project: v.project, assets: r.assets }) : err(appError("VALIDATION_FAILED"));
  }
  async listRevisions(id: ProjectId): Promise<Result<RevisionMeta[]>> {
    if (!this.sites.has(id)) return err(appError("NOT_FOUND"));
    return ok(this.revisions.filter((r) => r.meta.projectId === id).map((r) => r.meta).reverse());
  }
  async saveRevision(i: SaveRevisionInput): Promise<Result<SaveOutcome>> {
    return this.fault(() => (this.sites.has(i.projectId) ? this.commit(i.projectId, i.expectedParent, i.name, serializeProject(i.project), i.assets, i.opId, null) : err(appError("NOT_FOUND"))));
  }
  async restoreRevision(i: RestoreRevisionInput): Promise<Result<SaveOutcome>> {
    const t = this.revisions.find((r) => r.meta.id === i.revision && r.meta.projectId === i.projectId);
    if (t === undefined) return err(appError("NOT_FOUND"));
    return this.fault(() => this.commit(i.projectId, i.expectedParent, t.meta.name, t.json, t.assets, i.opId, i.revision));
  }
  /** The asset side (a separate object: both interfaces have a `get`). */
  readonly assets: AssetRepository = {
    put: async (input) => {
      const existing = [...this.blobs.entries()].find(([, b]) => b.sha256 === input.sha256);
      const locator = existing?.[0] ?? (`a${this.tick()}` as AssetLocator);
      if (existing === undefined) this.blobs.set(locator, { data: input.data, sha256: input.sha256 });
      const stored: StoredAsset = { sha256: input.sha256, locator, mime: input.mime, width: 1, height: 1, bytes: input.data.length, deduplicated: existing !== undefined };
      return ok(stored);
    },
    get: async (ref) => {
      const b = this.blobs.get(ref.locator);
      const data: AssetData | null = b === undefined || b.sha256 !== ref.sha256 ? null : { data: b.data, mime: "image/png", width: 1, height: 1 };
      return data === null ? err(appError("NOT_FOUND")) : ok(data);
    },
  };
}

describe("ProjectRepository contract: in-memory test double", () => {
  for (const c of PROJECT_REPOSITORY_CONTRACT) {
    it(c.name, async () => {
      await c.run(new InMemoryRepositoryTestDouble(), (cond, msg) => expect(cond, msg).toBeTruthy());
    });
  }
  it(ASSET_REPOSITORY_CONTRACT.name, async () => {
    const repo = new InMemoryRepositoryTestDouble();
    await ASSET_REPOSITORY_CONTRACT.run(repo, repo.assets, new Uint8Array([1, 2, 3]), "c".repeat(64) as Sha256Hex, (cond, msg) => expect(cond, msg).toBeTruthy());
  });
});

// ---- save state machine ------------------------------------------------------

const content = (heading: string, name = "Bakery") => ({ name, project: fixtureProject(heading), assets: [] as AssetRef[] });
const keyOf = (c: ReturnType<typeof content>): string => contentKey(c.name, c.project, c.assets);
const fresh = (): Baseline => ({ projectId: null, siteId: uuid(), revision: null, key: "", savedAt: null });

async function savedSite(repo: InMemoryRepositoryTestDouble): Promise<SaveController> {
  const ctrl = new SaveController(repo, fresh(), opId);
  const r = await ctrl.save(content("v1"), keyOf(content("v1")));
  expect(r.kind).toBe("saved");
  return ctrl;
}

describe("SaveController", () => {
  it("first save creates the website; later saves add revisions; unchanged content is not saved", async () => {
    const repo = new InMemoryRepositoryTestDouble();
    const ctrl = await savedSite(repo);
    expect(ctrl.baseline.projectId).not.toBeNull();
    expect(ctrl.isDirty(keyOf(content("v1")))).toBe(false);
    expect(ctrl.isDirty(keyOf(content("v2")))).toBe(true);
    const before = repo.calls;
    expect((await ctrl.save(content("v1"), keyOf(content("v1")))).kind).toBe("nothing-to-save");
    expect(repo.calls).toBe(before);
    const r2 = await ctrl.save(content("v2"), keyOf(content("v2")));
    expect(r2.kind === "saved" && r2.status).toBe("created");
    const h = await repo.listRevisions(ctrl.baseline.projectId!);
    expect(h.ok && h.value.length).toBe(2);
  });

  it("a renamed website is a change (new revision), not a silent no-op", async () => {
    const repo = new InMemoryRepositoryTestDouble();
    const ctrl = await savedSite(repo);
    const renamed = content("v1", "Corner Bakery");
    expect(ctrl.isDirty(keyOf(renamed))).toBe(true);
    const r = await ctrl.save(renamed, keyOf(renamed));
    expect(r.kind === "saved" && r.revision.name).toBe("Corner Bakery");
  });

  it("a failed save keeps the editor dirty and reports a typed problem", async () => {
    const repo = new InMemoryRepositoryTestDouble();
    const ctrl = await savedSite(repo);
    repo.next = { kind: "fail", code: "CONDUCTOR_UNAVAILABLE" };
    const r = await ctrl.save(content("v2"), keyOf(content("v2")));
    expect(r.kind === "problem" && r.problem.kind).toBe("unknown");
    expect(ctrl.isDirty(keyOf(content("v2")))).toBe(true);
    expect(ctrl.hasUnconfirmedSave).toBe(true);
    const again = await ctrl.save(content("v2"), keyOf(content("v2")));
    expect(again.kind === "saved" && again.status).toBe("created");
    expect(ctrl.isDirty(keyOf(content("v2")))).toBe(false);
  });

  it("reconciles a save that committed but whose response was lost (no duplicate revision)", async () => {
    const repo = new InMemoryRepositoryTestDouble();
    const ctrl = await savedSite(repo);
    repo.next = { kind: "commit-then-lose" };
    const lost = await ctrl.save(content("v2"), keyOf(content("v2")));
    expect(lost.kind === "problem" && lost.problem.kind).toBe("unknown");
    expect(ctrl.isDirty(keyOf(content("v2")))).toBe(true); // never shown as saved before confirmation
    const retry = await ctrl.save(content("v2"), keyOf(content("v2")));
    expect(retry.kind === "saved" && retry.status).toBe("replayed");
    const h = await repo.listRevisions(ctrl.baseline.projectId!);
    expect(h.ok && h.value.length).toBe(2);
  });

  it("reconciles first, then saves newer edits made after the lost response", async () => {
    const repo = new InMemoryRepositoryTestDouble();
    const ctrl = await savedSite(repo);
    repo.next = { kind: "commit-then-lose" };
    await ctrl.save(content("v2"), keyOf(content("v2")));
    const r = await ctrl.save(content("v3"), keyOf(content("v3")));
    expect(r.kind === "saved" && r.status).toBe("created");
    const h = await repo.listRevisions(ctrl.baseline.projectId!);
    expect(h.ok && h.value.length).toBe(3); // v1, v2 (reconciled, not duplicated), v3
    const latest = await repo.loadRevision(ctrl.baseline.projectId!, null);
    expect(latest.ok && serializeProject(latest.value.project)).toBe(serializeProject(fixtureProject("v3")));
  });

  it("a lost first save (create) is reconciled by siteId, never creating two websites", async () => {
    const repo = new InMemoryRepositoryTestDouble();
    const ctrl = new SaveController(repo, fresh(), opId);
    repo.next = { kind: "commit-then-lose" };
    expect((await ctrl.save(content("v1"), keyOf(content("v1")))).kind).toBe("problem");
    expect(ctrl.baseline.projectId).toBeNull();
    const r = await ctrl.save(content("v1"), keyOf(content("v1")));
    expect(r.kind === "saved" && r.status).toBe("replayed");
    const l = await repo.list();
    expect(l.ok && l.value.length).toBe(1);
  });

  it("detects a concurrent save from another window (stale) and never overwrites silently", async () => {
    const repo = new InMemoryRepositoryTestDouble();
    const a = await savedSite(repo);
    const b = new SaveController(repo, { ...a.baseline }, opId);
    expect((await b.save(content("from B"), keyOf(content("from B")))).kind).toBe("saved");
    const r = await a.save(content("from A"), keyOf(content("from A")));
    expect(r.kind === "problem" && r.problem.kind).toBe("stale");
    expect(a.isDirty(keyOf(content("from A")))).toBe(true);
    const latest = await repo.loadRevision(a.baseline.projectId!, null);
    expect(latest.ok && serializeProject(latest.value.project)).toBe(serializeProject(fixtureProject("from B")));
    // Explicit choice: keep A's version as a NEW revision on top; B's stays in history.
    expect((await a.rebaseOntoLatest()).ok).toBe(true);
    const kept = await a.save(content("from A"), keyOf(content("from A")));
    expect(kept.kind === "saved" && kept.status).toBe("created");
    const h = await repo.listRevisions(a.baseline.projectId!);
    expect(h.ok && h.value.length).toBe(3);
  });

  it("does not keep a request that provably never ran (session ended, conflict)", async () => {
    const repo = new InMemoryRepositoryTestDouble();
    const ctrl = await savedSite(repo);
    for (const code of ["SESSION_EXPIRED", "CONFLICT"] as const) {
      repo.next = { kind: "fail", code };
      const r = await ctrl.save(content("v2"), keyOf(content("v2")));
      expect(r.kind === "problem" && r.problem.kind).toBe("failed");
      expect(ctrl.hasUnconfirmedSave).toBe(false);
    }
  });

  it("refuses overlapping saves", async () => {
    const repo = new InMemoryRepositoryTestDouble();
    const ctrl = await savedSite(repo);
    const [x, y] = await Promise.all([ctrl.save(content("v2"), keyOf(content("v2"))), ctrl.save(content("v3"), keyOf(content("v3")))]);
    expect([x.kind, y.kind].sort()).toEqual(["busy", "saved"]);
  });

  it("image references bind to stored assets and survive the round trip", async () => {
    const repo = new InMemoryRepositoryTestDouble();
    const sha = "d".repeat(64) as Sha256Hex;
    const stored = await repo.assets.put({ data: new Uint8Array([9]), mime: "image/png", sha256: sha });
    if (!stored.ok) throw new Error("put");
    const ctrl = new SaveController(repo, fresh(), opId);
    const ref: AssetRef = { sha256: stored.value.sha256, locator: stored.value.locator };
    const c = { name: "Gallery", project: withImage(sha), assets: [ref] };
    expect((await ctrl.save(c, contentKey(c.name, c.project, c.assets))).kind).toBe("saved");
    const loaded = await repo.loadRevision(ctrl.baseline.projectId!, null);
    expect(loaded.ok && loaded.value.assets).toEqual([ref]);
    // A reference to an image that is not in the repository is refused, nothing written.
    const bad = { ...c, project: withImage("e".repeat(64) as Sha256Hex, "Other"), assets: [{ sha256: "e".repeat(64) as Sha256Hex, locator: "zzz" as AssetLocator }] };
    const r = await ctrl.save(bad, contentKey(bad.name, bad.project, bad.assets));
    expect(r.kind === "problem" && r.problem.kind).toBe("failed");
  });
});

describe("features that still do not exist are labelled honestly", () => {
  it("exporter and releases report UNSUPPORTED", async () => {
    const e = await unavailableExporter.exportStatic(fixtureProject(), { put: async () => err(appError("UNSUPPORTED")), get: async () => err(appError("UNSUPPORTED")) });
    expect(!e.ok && e.error.code).toBe("UNSUPPORTED");
    const rel = await unavailableReleaseRepository.listReleases("s" as never);
    expect(!rel.ok && rel.error.code).toBe("UNSUPPORTED");
  });
  it("every unavailable feature has a plain-language reason", () => {
    for (const f of Object.values(AVAILABILITY)) {
      expect(f.available).toBe(false);
      expect(f.reason.length).toBeGreaterThan(20);
    }
    expect(AVAILABILITY.deleteWebsite.reason).toMatch(/would not erase/);
  });
  it("generates distinct operation ids", () => {
    expect(new Set(Array.from({ length: 50 }, () => opId())).size).toBe(50);
  });
});
