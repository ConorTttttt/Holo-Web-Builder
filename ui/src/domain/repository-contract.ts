/**
 * The behaviour every ProjectRepository/AssetRepository must have. Run against
 * an in-memory TEST DOUBLE in Vitest (repository-contract.test.ts) and against
 * the REAL Holochain adapters, launcher and conductor in
 * ui/tests/contract/holochain-repository.contract.test.ts.
 *
 * Plain functions (no Vitest imports) so both runners can use them.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseProjectJson, type ValidatedProject } from "../project/validate";
import type { AssetRepository, OperationId, ProjectId, ProjectRepository, RevisionId, Sha256Hex } from "./types";

export const fixtureProject = (heading = "Welcome"): ValidatedProject => {
  const text = readFileSync(path.resolve(import.meta.dirname, "../../tests/fixtures/projects/valid-basic.json"), "utf8").replace(/"content": ?"[^"]*"/, `"content":"${heading}"`);
  const r = parseProjectJson(text);
  if (!r.ok) throw new Error("fixture invalid");
  return r.project;
};

export function withImage(sha: Sha256Hex, heading = "Gallery"): ValidatedProject {
  const data = structuredClone(fixtureProject(heading).data) as { pages: [{ frames: [{ component: { components: unknown[] } }] }] };
  data.pages[0].frames[0].component.components.push({ type: "ow-image", attributes: { "data-ow": "image", role: "img", "aria-label": "Shop front", "data-asset": sha } });
  const r = parseProjectJson(JSON.stringify(data));
  if (!r.ok) throw new Error("image fixture invalid");
  return r.project;
}

let n = 0;
export const opId = (): OperationId => `op${String(++n).padStart(8, "0")}${"x".repeat(12)}` as OperationId;
export const uuid = (): string => {
  const h = (k: number): string => [...crypto.getRandomValues(new Uint8Array(k))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${h(4)}-${h(2)}-4${h(2).slice(1)}-a${h(2).slice(1)}-${h(6)}`;
};

type Check = (cond: unknown, msg: string) => void;
export interface ContractCase {
  name: string;
  run: (repo: ProjectRepository, check: Check) => Promise<void>;
}

export const PROJECT_REPOSITORY_CONTRACT: ContractCase[] = [
  {
    name: "create (with first revision) → list → loadRevision round-trips validated data",
    async run(repo, check) {
      const c = await repo.create({ siteId: uuid(), name: "Contract site", first: { project: fixtureProject("One"), assets: [], opId: opId() } });
      check(c.ok && c.value.created, "create");
      if (!c.ok) return;
      check(c.value.summary.revisionCount === 1 && c.value.summary.latestRevision !== null, "first revision recorded");
      const loaded = await repo.loadRevision(c.value.summary.id, null);
      check(loaded.ok && JSON.stringify(loaded.value.project.data) === JSON.stringify(fixtureProject("One").data), "content round-trips");
      const list = await repo.list();
      check(list.ok && list.value.some((p) => p.id === c.value.summary.id && p.name === "Contract site" && p.storage === "holochain-private"), "listed");
    },
  },
  {
    name: "create is idempotent by siteId",
    async run(repo, check) {
      const siteId = uuid();
      const a = await repo.create({ siteId, name: "Once", first: null });
      const b = await repo.create({ siteId, name: "Twice", first: null });
      check(a.ok && b.ok && a.value.created && !b.value.created && a.value.summary.id === b.value.summary.id, "same site, created once");
    },
  },
  {
    name: "save → history; unchanged content writes no revision; replay returns the committed revision",
    async run(repo, check) {
      const c = await repo.create({ siteId: uuid(), name: "History", first: { project: fixtureProject("v1"), assets: [], opId: opId() } });
      if (!c.ok) return check(false, "create");
      const id = c.value.summary.id;
      const r1 = c.value.summary.latestRevision;
      const op = opId();
      const s2 = await repo.saveRevision({ projectId: id, expectedParent: r1, name: "History", project: fixtureProject("v2"), assets: [], opId: op });
      check(s2.ok && s2.value.status === "created" && s2.value.revision.parent === r1, "created with parent");
      if (!s2.ok) return;
      const replay = await repo.saveRevision({ projectId: id, expectedParent: r1, name: "History", project: fixtureProject("v2"), assets: [], opId: op });
      check(replay.ok && replay.value.status === "replayed" && replay.value.revision.id === s2.value.revision.id, "replayed");
      const same = await repo.saveRevision({ projectId: id, expectedParent: s2.value.revision.id, name: "History", project: fixtureProject("v2"), assets: [], opId: opId() });
      check(same.ok && same.value.status === "unchanged", "unchanged");
      const h = await repo.listRevisions(id);
      check(h.ok && h.value.length === 2 && h.value[0]?.id === s2.value.revision.id, "two revisions, newest first");
      const old = await repo.loadRevision(id, r1);
      check(old.ok && JSON.stringify(old.value.project.data) === JSON.stringify(fixtureProject("v1").data), "earlier revision loads");
    },
  },
  {
    name: "a stale save is rejected and the latest revision is kept",
    async run(repo, check) {
      const c = await repo.create({ siteId: uuid(), name: "Stale", first: { project: fixtureProject("base"), assets: [], opId: opId() } });
      if (!c.ok) return check(false, "create");
      const base = c.value.summary.latestRevision;
      const a = await repo.saveRevision({ projectId: c.value.summary.id, expectedParent: base, name: "Stale", project: fixtureProject("window A"), assets: [], opId: opId() });
      const b = await repo.saveRevision({ projectId: c.value.summary.id, expectedParent: base, name: "Stale", project: fixtureProject("window B"), assets: [], opId: opId() });
      check(a.ok, "first window saves");
      check(!b.ok && b.error.code === "STALE_REVISION", "second window is told it is stale");
      const latest = await repo.loadRevision(c.value.summary.id, null);
      check(latest.ok && a.ok && latest.value.meta.id === a.value.revision.id, "first window's revision is the latest");
    },
  },
  {
    name: "restore creates a new revision with the latest as parent and keeps history",
    async run(repo, check) {
      const c = await repo.create({ siteId: uuid(), name: "Restore", first: { project: fixtureProject("original"), assets: [], opId: opId() } });
      if (!c.ok) return check(false, "create");
      const id = c.value.summary.id;
      const r1 = c.value.summary.latestRevision as RevisionId;
      const s2 = await repo.saveRevision({ projectId: id, expectedParent: r1, name: "Restore", project: fixtureProject("changed"), assets: [], opId: opId() });
      if (!s2.ok) return check(false, "save");
      const r = await repo.restoreRevision({ projectId: id, revision: r1, expectedParent: s2.value.revision.id, opId: opId() });
      check(r.ok && r.value.status === "created" && r.value.revision.parent === s2.value.revision.id && r.value.revision.restoredFrom === r1, "restored revision");
      const latest = await repo.loadRevision(id, null);
      check(latest.ok && JSON.stringify(latest.value.project.data) === JSON.stringify(fixtureProject("original").data), "content restored");
      const h = await repo.listRevisions(id);
      check(h.ok && h.value.length === 3, "history kept");
    },
  },
  {
    name: "invalid names and unknown projects are rejected with typed errors",
    async run(repo, check) {
      const bad = await repo.create({ siteId: uuid(), name: "  ", first: null });
      check(!bad.ok && bad.error.code === "INVALID_INPUT", "blank name");
      const unknown = "uhCkk" + "A".repeat(48);
      const missing = await repo.loadRevision(unknown as ProjectId, null);
      check(!missing.ok && (missing.error.code === "NOT_FOUND" || missing.error.code === "INVALID_INPUT"), "unknown project");
    },
  },
];

export const ASSET_REPOSITORY_CONTRACT = {
  name: "put deduplicates identical bytes; get returns the exact bytes; images bind into revisions",
  async run(repo: ProjectRepository, assets: AssetRepository, image: Uint8Array, sha: Sha256Hex, check: Check): Promise<void> {
    const a = await assets.put({ data: image, mime: "image/png", sha256: sha });
    const b = await assets.put({ data: image, mime: "image/png", sha256: sha });
    check(a.ok && b.ok && a.value.locator === b.value.locator && b.value.deduplicated, "deduplicated");
    if (!a.ok) return;
    const got = await assets.get(a.value);
    check(got.ok && got.value.data.length === image.length && got.value.data.every((x, i) => x === image[i]), "same bytes");
    const c = await repo.create({ siteId: uuid(), name: "With image", first: { project: withImage(sha), assets: [a.value], opId: opId() } });
    check(c.ok, "revision with image saved");
    if (!c.ok) return;
    const loaded = await repo.loadRevision(c.value.summary.id, null);
    check(loaded.ok && loaded.value.assets.length === 1 && loaded.value.assets[0]?.sha256 === sha, "image reference restored");
  },
};
