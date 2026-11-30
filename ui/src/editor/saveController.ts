/**
 * Save state machine (no React, no GrapesJS, no transport). ADR 0011.
 *
 * - The baseline is the most recently CONFIRMED saved state (revision + content
 *   key). "Dirty" means the editor content differs from it.
 * - Each save attempt gets an operation id bound to one exact snapshot and one
 *   expected parent. If the outcome is unknown (lost response, timeout,
 *   conductor or launcher gone), that SAME request is re-sent before anything
 *   else: the zome answers `replayed` (it had committed), `created` (it had
 *   not), or STALE (someone else saved first). Only then is newer content saved.
 * - Errors that prove nothing was written (stale, invalid, …) drop the pending
 *   request. Nothing is ever reported as saved until the repository confirms it.
 * - The editor's content is never touched here: a failed save keeps it.
 */
import type { AppError, AppErrorCode, Result } from "../../../shared/app-errors";
import { appError } from "../../../shared/app-errors";
import type { OperationId, ProjectContent, ProjectId, ProjectRepository, RevisionId, RevisionMeta, SaveStatus } from "../domain/types";

export interface Baseline {
  projectId: ProjectId | null;
  /** Portable id of the website; for a new website it makes `create` idempotent. */
  siteId: string;
  revision: RevisionId | null;
  /** Content key of the confirmed saved state ("" = nothing saved yet). */
  key: string;
  savedAt: number | null;
}

export type SaveProblemKind = "stale" | "unknown" | "failed";
export interface SaveProblem {
  kind: SaveProblemKind;
  error: AppError;
}

export type SaveResult =
  | { kind: "saved"; status: SaveStatus; revision: RevisionMeta; projectId: ProjectId }
  | { kind: "nothing-to-save" }
  | { kind: "busy" }
  | { kind: "problem"; problem: SaveProblem };

interface Confirmed {
  status: SaveStatus;
  revision: RevisionMeta;
  projectId: ProjectId;
}

interface Pending {
  opId: OperationId;
  key: string;
  /** True once an attempt ended without a conclusive answer. */
  ambiguous: boolean;
  send: () => Promise<Result<Confirmed>>;
}

/** Answers from the zome or launcher that prove THIS operation was not committed. */
const CONCLUSIVE: ReadonlySet<AppErrorCode> = new Set(["STALE_REVISION", "VALIDATION_FAILED", "INVALID_INPUT", "OVERSIZED", "UNSUPPORTED_MEDIA", "NOT_FOUND"]);
/** Failures after which the request may or may not have been committed. */
const AMBIGUOUS: ReadonlySet<AppErrorCode> = new Set(["SAVE_OUTCOME_UNKNOWN", "LAUNCHER_UNREACHABLE", "NETWORK", "TIMEOUT", "CONDUCTOR_UNAVAILABLE", "INTERNAL"]);

export class SaveController {
  private readonly repo: ProjectRepository;
  private readonly newOpId: () => OperationId;
  private base: Baseline;
  private pending: Pending | null = null;
  private busy = false;

  constructor(repo: ProjectRepository, baseline: Baseline, newOpId: () => OperationId) {
    this.repo = repo;
    this.base = { ...baseline };
    this.newOpId = newOpId;
  }

  get baseline(): Readonly<Baseline> {
    return this.base;
  }
  /** An earlier save's outcome is still unconfirmed (it will be reconciled first). */
  get hasUnconfirmedSave(): boolean {
    return this.pending !== null;
  }
  get saving(): boolean {
    return this.busy;
  }
  isDirty(key: string): boolean {
    return key !== this.base.key;
  }

  /** Replace the baseline after loading a revision (open, reload, restore). */
  accept(baseline: Baseline): void {
    this.base = { ...baseline };
    this.pending = null;
  }

  /**
   * After STALE: the user chose to keep their version. The latest revision
   * becomes the parent, so the next save adds a NEW revision on top. The other
   * window's revision stays in history; nothing is silently overwritten.
   */
  async rebaseOntoLatest(): Promise<Result<RevisionId | null>> {
    if (this.base.projectId === null) return { ok: true, value: null };
    const r = await this.repo.get(this.base.projectId);
    if (!r.ok) return r;
    this.base = { ...this.base, revision: r.value.latestRevision, key: "" };
    this.pending = null;
    return { ok: true, value: r.value.latestRevision };
  }

  private request(content: ProjectContent, opId: OperationId): () => Promise<Result<Confirmed>> {
    const { projectId, revision, siteId } = this.base;
    if (projectId === null) {
      return async () => {
        const r = await this.repo.create({ siteId, name: content.name, first: { project: content.project, assets: content.assets, opId } });
        if (!r.ok) return r;
        const s = r.value.summary;
        if (s.latestRevision === null) return { ok: false, error: appError("INTERNAL") };
        const revision: RevisionMeta = {
          id: s.latestRevision,
          projectId: s.id,
          parent: null,
          restoredFrom: null,
          name: s.name,
          savedAt: s.lastSavedAt ?? s.createdAt,
          projectBytes: 0,
          assetCount: content.assets.length,
        };
        return { ok: true, value: { status: r.value.created ? "created" : "replayed", revision, projectId: s.id } };
      };
    }
    return async () => {
      const r = await this.repo.saveRevision({ projectId, expectedParent: revision, opId, ...content });
      return r.ok ? { ok: true, value: { ...r.value, projectId } } : r;
    };
  }

  /** Send (or re-send) the pending request and fold the answer into the state. */
  private async attempt(p: Pending): Promise<SaveResult> {
    const r = await p.send();
    if (r.ok) {
      this.base = { ...this.base, projectId: r.value.projectId, revision: r.value.revision.id, key: p.key, savedAt: r.value.revision.savedAt };
      this.pending = null;
      return { kind: "saved", ...r.value };
    }
    const code = r.error.code;
    if (CONCLUSIVE.has(code)) {
      this.pending = null;
      return { kind: "problem", problem: { kind: code === "STALE_REVISION" ? "stale" : "failed", error: r.error } };
    }
    if (p.ambiguous || AMBIGUOUS.has(code)) {
      p.ambiguous = true; // keep it: the next save re-sends exactly this request first
      return { kind: "problem", problem: { kind: "unknown", error: r.error } };
    }
    this.pending = null; // e.g. session ended or conflict: this request never ran
    return { kind: "problem", problem: { kind: "failed", error: r.error } };
  }

  async save(content: ProjectContent, key: string): Promise<SaveResult> {
    if (this.busy) return { kind: "busy" };
    this.busy = true;
    try {
      if (this.pending !== null) {
        const reconciled = await this.attempt(this.pending);
        if (reconciled.kind !== "saved" || key === this.base.key) return reconciled;
        // The earlier save is now confirmed; the editor has newer content: save that too.
      }
      if (key === this.base.key) return { kind: "nothing-to-save" };
      const opId = this.newOpId();
      const p: Pending = { opId, key, ambiguous: false, send: this.request(content, opId) };
      this.pending = p;
      return await this.attempt(p);
    } finally {
      this.busy = false;
    }
  }
}
