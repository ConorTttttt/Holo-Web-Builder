/**
 * ProjectRepository contract. Written now so the Milestone 3 Holochain adapter
 * must satisfy the same behaviour. The in-memory implementation below is a
 * TEST DOUBLE: it exists only in this test file and is never used by the app.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appError, err, ok, type Result } from "../../../shared/app-errors";
import { parseProjectJson, type ValidatedProject } from "../project/validate";
import type { ProjectId, ProjectRepository, ProjectRevision, ProjectSummary, RevisionId, SaveRevisionInput } from "./types";
import { AVAILABILITY, unavailableExporter, unavailableProjectRepository, unavailableReleaseRepository } from "./unavailable";

class InMemoryProjectRepositoryTestDouble implements ProjectRepository {
  readonly storage = "temporary-memory" as const;
  private projects = new Map<ProjectId, { summary: ProjectSummary; revisions: ProjectRevision[] }>();
  private n = 0;
  async list(): Promise<Result<ProjectSummary[]>> {
    return ok([...this.projects.values()].map((p) => p.summary));
  }
  async create({ name }: { name: string }): Promise<Result<ProjectSummary>> {
    if (name.trim().length === 0 || name.length > 120) return err(appError("INVALID_INPUT"));
    const id = `p${++this.n}` as ProjectId;
    const summary: ProjectSummary = { id, name, storage: this.storage, updatedAt: this.n, latestRevision: null };
    this.projects.set(id, { summary, revisions: [] });
    return ok(summary);
  }
  async loadLatest(id: ProjectId): Promise<Result<ProjectRevision>> {
    const p = this.projects.get(id);
    const last = p?.revisions.at(-1);
    return last === undefined ? err(appError("NOT_FOUND")) : ok(last);
  }
  async saveRevision(input: SaveRevisionInput): Promise<Result<ProjectRevision>> {
    const p = this.projects.get(input.projectId);
    if (p === undefined) return err(appError("NOT_FOUND"));
    if (input.expectedParent !== p.summary.latestRevision) return err(appError("INVALID_INPUT")); // stale
    const rev: ProjectRevision = { projectId: input.projectId, revisionId: `r${++this.n}` as RevisionId, parent: input.expectedParent, schemaVersion: 1, project: input.project, savedAt: this.n };
    p.revisions.push(rev);
    p.summary = { ...p.summary, latestRevision: rev.revisionId, updatedAt: this.n };
    return ok(rev);
  }
}

const fixture = (): ValidatedProject => {
  const r = parseProjectJson(readFileSync(path.resolve(import.meta.dirname, "../../tests/fixtures/projects/valid-basic.json"), "utf8"));
  if (!r.ok) throw new Error("fixture invalid");
  return r.project;
};

/** The contract every ProjectRepository must meet (M3 reuses this suite). */
export function projectRepositoryContract(name: string, make: () => ProjectRepository): void {
  describe(`ProjectRepository contract: ${name}`, () => {
    it("create → list → save → loadLatest round-trips validated data", async () => {
      const repo = make();
      const created = await repo.create({ name: "My site" });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const saved = await repo.saveRevision({ projectId: created.value.id, expectedParent: null, project: fixture() });
      expect(saved.ok).toBe(true);
      const loaded = await repo.loadLatest(created.value.id);
      expect(loaded.ok && loaded.value.project.data).toEqual(fixture().data);
      const list = await repo.list();
      expect(list.ok && list.value.map((p) => p.name)).toEqual(["My site"]);
    });
    it("rejects a stale save (expectedParent mismatch) and keeps the latest revision", async () => {
      const repo = make();
      const c = await repo.create({ name: "Site" });
      if (!c.ok) throw new Error("create failed");
      const r1 = await repo.saveRevision({ projectId: c.value.id, expectedParent: null, project: fixture() });
      if (!r1.ok) throw new Error("save failed");
      const stale = await repo.saveRevision({ projectId: c.value.id, expectedParent: null, project: fixture() });
      expect(stale.ok).toBe(false);
      const latest = await repo.loadLatest(c.value.id);
      expect(latest.ok && latest.value.revisionId).toBe(r1.value.revisionId);
    });
    it("rejects empty names and unknown projects with typed errors", async () => {
      const repo = make();
      const bad = await repo.create({ name: "  " });
      expect(!bad.ok && bad.error.code).toBe("INVALID_INPUT");
      const missing = await repo.loadLatest("nope" as ProjectId);
      expect(!missing.ok && missing.error.code).toBe("NOT_FOUND");
    });
  });
}

projectRepositoryContract("in-memory test double", () => new InMemoryProjectRepositoryTestDouble());

describe("Milestone 2 adapters never pretend to persist, export or publish", () => {
  it("project repository reports UNSUPPORTED for every operation", async () => {
    for (const r of [
      await unavailableProjectRepository.list(),
      await unavailableProjectRepository.create({ name: "x" }),
      await unavailableProjectRepository.loadLatest("x" as ProjectId),
      await unavailableProjectRepository.saveRevision({ projectId: "x" as ProjectId, expectedParent: null, project: fixture() }),
    ]) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("UNSUPPORTED");
    }
  });
  it("exporter and releases report UNSUPPORTED", async () => {
    const e = await unavailableExporter.exportStatic(fixture(), { put: async () => err(appError("UNSUPPORTED")), get: async () => err(appError("UNSUPPORTED")), has: async () => err(appError("UNSUPPORTED")) });
    expect(!e.ok && e.error.code).toBe("UNSUPPORTED");
    const rel = await unavailableReleaseRepository.listReleases("s" as never);
    expect(!rel.ok && rel.error.code).toBe("UNSUPPORTED");
  });
  it("every unavailable feature has a plain-language reason", () => {
    for (const f of Object.values(AVAILABILITY)) {
      expect(f.available).toBe(false);
      expect(f.reason).toMatch(/Milestone \d/);
    }
  });
});
