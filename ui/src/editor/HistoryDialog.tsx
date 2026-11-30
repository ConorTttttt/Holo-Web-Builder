/**
 * Basic revision history (Milestone 3): list saved revisions, inspect one, and
 * restore it. Restoring never rewrites history: it saves a NEW revision with
 * the earlier content, whose parent is the current latest revision.
 * Visual comparison and branching are deferred.
 */
import { useEffect, useState, type ReactNode } from "react";
import type { AppError } from "../../../shared/app-errors";
import type { ProjectId, ProjectRepository, RevisionId, RevisionMeta } from "../domain/types";
import type { ValidatedProject } from "../project/validate";
import { Button, Dialog, Notice } from "../ui/primitives";

const when = (ms: number): string => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
const kb = (n: number): string => `${Math.max(1, Math.round(n / 1024))} KB`;

/** Plain-text outline of a revision (texts + number of stored images): enough to recognise it. */
export function outline(project: ValidatedProject): { lines: string[]; images: number } {
  const lines: string[] = [];
  let images = 0;
  const text = (c: unknown): string => {
    if (typeof c !== "object" || c === null) return "";
    const o = c as { content?: unknown; components?: unknown };
    if (typeof o.content === "string") return o.content;
    return Array.isArray(o.components) ? o.components.map(text).join("") : "";
  };
  const walk = (c: unknown): void => {
    if (typeof c !== "object" || c === null) return;
    const o = c as { type?: unknown; components?: unknown; attributes?: Record<string, unknown> };
    if (o.type === "ow-image" && typeof o.attributes?.["data-asset"] === "string") images++;
    if (o.type === "ow-heading" || o.type === "ow-paragraph" || o.type === "ow-button") {
      const t = text(o).trim();
      if (t !== "" && lines.length < 12) lines.push(t.length > 90 ? `${t.slice(0, 90)}…` : t);
      return;
    }
    if (Array.isArray(o.components)) o.components.forEach(walk);
  };
  const pages = (project.data as { pages?: { frames?: { component?: unknown }[] }[] }).pages ?? [];
  walk(pages[0]?.frames?.[0]?.component);
  return { lines, images };
}

export function HistoryDialog({
  open,
  projectId,
  repo,
  current,
  dirty,
  onClose,
  onRestore,
}: {
  open: boolean;
  projectId: ProjectId | null;
  repo: ProjectRepository;
  current: RevisionId | null;
  dirty: boolean;
  onClose: () => void;
  onRestore: (revision: RevisionId) => Promise<AppError | null>;
}): ReactNode {
  const [list, setList] = useState<{ state: "loading" } | { state: "error"; error: AppError } | { state: "ready"; items: RevisionMeta[] }>({ state: "loading" });
  const [inspected, setInspected] = useState<{ id: RevisionId; lines: string[]; images: number } | { id: RevisionId; error: AppError } | null>(null);
  const [confirm, setConfirm] = useState<RevisionMeta | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!open || projectId === null) return;
    let live = true;
    setList({ state: "loading" });
    void repo.listRevisions(projectId).then((r) => {
      if (live) setList(r.ok ? { state: "ready", items: r.value } : { state: "error", error: r.error });
    });
    return () => {
      live = false;
    };
  }, [open, projectId, repo, reload, current]);

  const inspect = async (m: RevisionMeta): Promise<void> => {
    if (projectId === null) return;
    const r = await repo.loadRevision(projectId, m.id);
    setInspected(r.ok ? { id: m.id, ...outline(r.value.project) } : { id: m.id, error: r.error });
  };
  const byId = (id: RevisionId | null): RevisionMeta | undefined => (list.state === "ready" ? list.items.find((x) => x.id === id) : undefined);

  return (
    <Dialog
      open={open}
      wide
      title="Revision history"
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <p className="ow-muted">Every save is kept. Restoring an earlier version saves it again as the newest version; nothing is deleted or rewritten.</p>
      {projectId === null ? <Notice tone="info">This website has not been saved yet, so it has no history.</Notice> : null}
      {list.state === "loading" && projectId !== null ? <p role="status">Loading saved versions…</p> : null}
      {list.state === "error" ? (
        <Notice tone="danger" title="Could not load the history.">
          {list.error.message}{" "}
          <Button size="sm" variant="secondary" onClick={() => setReload((n) => n + 1)}>
            Try again
          </Button>
        </Notice>
      ) : null}
      {confirm !== null ? (
        <Notice tone="warning" title={`Restore the version saved ${when(confirm.savedAt)}?`}>
          {dirty ? "You have unsaved changes. Restoring replaces what is in the editor, and those changes will be lost. " : ""}
          The restored content is saved as a new version. All existing versions stay in the history.
          <div className="ow-inline">
            <Button
              size="sm"
              variant="primary"
              data-testid="restore-confirm"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void onRestore(confirm.id).then((e) => {
                  setBusy(false);
                  setConfirm(null);
                  if (e === null) onClose();
                  else setReload((n) => n + 1);
                });
              }}
            >
              Restore this version
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
          </div>
        </Notice>
      ) : null}
      {list.state === "ready" ? (
        <ol className="ow-history" aria-label="Saved versions, newest first" data-testid="history-list">
          {list.items.map((m, i) => (
            <li key={m.id} className="ow-history__item" data-testid="history-item">
              <div className="ow-history__main">
                <strong>{when(m.savedAt)}</strong> {m.id === current ? <span className="ow-badge ow-badge--saved">Current</span> : null}
                <div className="ow-muted">
                  {m.name} · {kb(m.projectBytes)} · {m.assetCount === 1 ? "1 image" : `${m.assetCount} images`} · version {list.items.length - i}
                  {m.restoredFrom !== null ? ` · restored from the version of ${byId(m.restoredFrom) === undefined ? "an earlier save" : when(byId(m.restoredFrom)!.savedAt)}` : ""}
                </div>
                {inspected?.id === m.id ? (
                  "error" in inspected ? (
                    <Notice tone="danger">{inspected.error.message}</Notice>
                  ) : (
                    <div className="ow-history__outline" data-testid="history-outline">
                      <ul>
                        {inspected.lines.map((l, k) => (
                          <li key={k}>{l}</li>
                        ))}
                      </ul>
                      <p className="ow-muted">{inspected.images === 1 ? "1 image" : `${inspected.images} images`}</p>
                    </div>
                  )
                ) : null}
              </div>
              <div className="ow-history__actions">
                <Button size="sm" variant="ghost" onClick={() => void inspect(m)} aria-label={`Inspect the version saved ${when(m.savedAt)}`}>
                  Inspect
                </Button>
                <Button size="sm" variant="secondary" disabled={m.id === current || busy} data-testid="history-restore" onClick={() => setConfirm(m)} aria-label={`Restore the version saved ${when(m.savedAt)}`}>
                  Restore
                </Button>
              </div>
            </li>
          ))}
        </ol>
      ) : null}
    </Dialog>
  );
}
