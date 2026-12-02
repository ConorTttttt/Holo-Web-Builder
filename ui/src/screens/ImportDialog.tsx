/**
 * Import an editable project backup (.openweb) as a NEW website (Milestone 4).
 *
 * 1. The file is size-checked before it is read, then inspected completely in
 *    memory (readBackup: ZIP structure, manifest, sizes, checksums, project
 *    validation, image structure) plus a real image decode in this browser.
 * 2. The person reviews the name. An existing website is never replaced: the
 *    import always creates a new one, with a new identity, owned by this agent.
 * 3. Persist: images first (idempotent), then the website and its first
 *    version in one atomic commit. The site id and operation id are chosen once
 *    per attempt, so "Try again" after an interruption cannot create a second
 *    website, and a half-finished import never appears as a website.
 * 4. If the attempt does not finish, the status is honest (ImportOutcome): "not added" only when
 *    that is certain; "could not confirm" when the reply was lost (with a check of the person's
 *    websites for this attempt's site id); "not connected" with reconnect-in-place, keeping the
 *    file and the attempt.
 */
import { useState, type ReactNode } from "react";
import { newOperationId } from "../domain/content";
import { holochainAssetRepository, holochainProjectRepository } from "../domain/holochain";
import type { OperationId, ProjectId, ProjectSummary } from "../domain/types";
import { BACKUP_EXTENSION, BACKUP_ISSUE_TEXT, BACKUP_LIMITS, readBackup, type ReadBackup } from "../portable/backup";
import { imagesDecode, persistImport, reconcileImport, type ImportProgress } from "../portable/workflows";
import type { Connection } from "../launcher/useConnection";
import { attemptStatus, ImportOutcome, type AttemptStatus } from "./ImportOutcome";
import { ReconnectDialog } from "./ReconnectDialog";
import { checkPlainText } from "../project/values";
import { Button, Dialog, Field, Notice } from "../ui/primitives";

type Phase =
  | { p: "pick" }
  | { p: "checking" }
  | { p: "review"; backup: ReadBackup; attempt: { siteId: string; opId: OperationId } }
  | { p: "importing"; progress: ImportProgress; backup: ReadBackup; attempt: { siteId: string; opId: OperationId } }
  | { p: "failed"; status: AttemptStatus; everUnknown: boolean; backup: ReadBackup; attempt: { siteId: string; opId: OperationId } }
  | { p: "rejected"; message: string };

const size = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const validName = (n: string): boolean => n.trim() !== "" && [...n.trim()].length <= 120 && checkPlainText(n, 480);

export function ImportDialog({ open, onClose, existing, onImported, connection }: { open: boolean; onClose: () => void; existing: readonly ProjectSummary[]; onImported: (id: ProjectId) => void; connection: Connection }): ReactNode {
  const [phase, setPhase] = useState<Phase>({ p: "pick" });
  const [reconnecting, setReconnecting] = useState(false);
  const [name, setName] = useState("");
  const close = (): void => {
    if (phase.p === "importing") return;
    setPhase({ p: "pick" });
    onClose();
  };
  const clash = existing.some((s) => s.name === name.trim());

  const inspect = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return;
    if (file.size > BACKUP_LIMITS.maxArchiveBytes) {
      setPhase({ p: "rejected", message: BACKUP_ISSUE_TEXT.ARCHIVE_TOO_LARGE });
      return;
    }
    setPhase({ p: "checking" });
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      setPhase({ p: "rejected", message: "The file could not be read." });
      return;
    }
    const r = await readBackup(bytes);
    if (!r.ok) {
      setPhase({ p: "rejected", message: BACKUP_ISSUE_TEXT[r.issue] });
      return;
    }
    if (!(await imagesDecode(r.content.assets))) {
      setPhase({ p: "rejected", message: BACKUP_ISSUE_TEXT.IMAGE_INVALID });
      return;
    }
    const base = r.content.name;
    const taken = new Set(existing.map((s) => s.name));
    const suggested = taken.has(base) ? [...`${base} (imported)`].slice(0, 120).join("") : base;
    setName(suggested);
    setPhase({ p: "review", backup: r, attempt: { siteId: crypto.randomUUID(), opId: newOperationId() } });
  };

  const persist = async (backup: ReadBackup, attempt: { siteId: string; opId: OperationId }): Promise<void> => {
    if (!validName(name)) return;
    setPhase({ p: "importing", progress: { step: "images", done: 0, total: backup.content.assets.length }, backup, attempt });
    const everUnknown = phase.p === "failed" && phase.everUnknown;
    const r = await persistImport(holochainProjectRepository, holochainAssetRepository, { content: backup.content, name: name.trim(), siteId: attempt.siteId, opId: attempt.opId }, (progress) => setPhase({ p: "importing", progress, backup, attempt }));
    if (!r.ok) {
      const status = attemptStatus(r, everUnknown);
      setPhase({ p: "failed", status, everUnknown: everUnknown || r.outcome === "unknown" || (status.kind === "disconnected" && status.everUnknown), backup, attempt });
      return;
    }
    setPhase({ p: "pick" });
    onImported(r.summary.id);
  };


  /** Settle an unknown outcome by looking for this attempt's site id (read-only). */
  const check = async (backup: ReadBackup, attempt: { siteId: string; opId: OperationId }, everUnknown: boolean): Promise<void> => {
    setPhase({ p: "failed", status: { kind: "checking" }, everUnknown, backup, attempt });
    const r = await reconcileImport(holochainProjectRepository, attempt.siteId);
    if (r.state === "found") {
      setPhase({ p: "pick" });
      onImported(r.summary.id);
    } else if (r.state === "absent") setPhase({ p: "failed", status: { kind: "absent-after-check" }, everUnknown: false, backup, attempt });
    else setPhase({ p: "failed", status: attemptStatus({ message: r.error.message, error: r.error, outcome: "unknown" }, true), everUnknown: true, backup, attempt });
  };

  const body = (): ReactNode => {
    switch (phase.p) {
      case "pick":
      case "checking":
        return (
          <>
            <p>Choose an editable project file ({BACKUP_EXTENSION}) exported from OpenWeb Studio. It is added as a new website, saved privately in your local Holochain. Your existing websites are not changed.</p>
            <Field label="Project file" hint={`Up to ${BACKUP_LIMITS.maxArchiveBytes / 1024 / 1024} MB. The file is checked completely before anything is saved.`}>
              {({ id, describedBy }) => <input id={id} type="file" accept={`${BACKUP_EXTENSION},application/zip`} aria-describedby={describedBy} data-testid="import-file" disabled={phase.p === "checking"} onChange={(e) => void inspect(e.target.files?.[0])} />}
            </Field>
            {phase.p === "checking" ? (
              <p role="status" data-testid="import-checking">
                Checking the file…
              </p>
            ) : null}
          </>
        );
      case "rejected":
        return (
          <div data-testid="import-rejected">
            <Notice tone="danger" title="This file cannot be imported.">
              {phase.message}
            </Notice>
            <p className="ow-muted">Nothing was saved. Your websites are unchanged.</p>
          </div>
        );
      case "review":
      case "importing":
      case "failed": {
        const c = phase.backup.content;
        return (
          <div data-testid="import-review">
            <Notice tone="success" title="The file was checked.">
              It contains one website with {c.assets.length === 1 ? "1 image" : `${c.assets.length} images`} ({size(phase.backup.stats.contentBytes)}).
            </Notice>
            <Field label="Name of the new website" hint="You can change it later." error={validName(name) ? null : "Give the website a name (up to 120 characters)."}>
              {({ id, describedBy, invalid }) => <input id={id} className="ow-input" value={name} maxLength={120} aria-describedby={describedBy} aria-invalid={invalid} disabled={phase.p === "importing"} onChange={(e) => setName(e.target.value)} data-testid="import-name" />}
            </Field>
            {clash ? <Notice tone="info">You already have a website with this name. Importing adds a separate website; the existing one is not changed.</Notice> : null}
            <p className="ow-muted">The import contains the website only: not the original owner's Holochain identity, earlier versions or anything else.</p>
            {phase.p === "importing" ? (
              <div role="status" data-testid="import-progress">
                <progress className="ow-progress" max={phase.progress.step === "images" ? Math.max(1, phase.progress.total) + 1 : 1} value={phase.progress.step === "images" ? phase.progress.done : 1} />
                {phase.progress.step === "images" ? `Storing image ${Math.min(phase.progress.done + 1, phase.progress.total)} of ${phase.progress.total}…` : "Saving the new website…"}
              </div>
            ) : null}
            {phase.p === "failed" ? <ImportOutcome status={phase.status} onCheck={() => void check(phase.backup, phase.attempt, phase.everUnknown)} onReconnect={() => setReconnecting(true)} /> : null}
          </div>
        );
      }
    }
  };

  const footer = (): ReactNode => {
    if (phase.p === "review" || phase.p === "failed") {
      const { backup, attempt } = phase;
      return (
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" data-testid="import-confirm" aria-disabled={validName(name) ? undefined : "true"} onClick={() => void persist(backup, attempt)}>
            {phase.p === "failed" ? "Try again" : "Import as a new website"}
          </Button>
        </>
      );
    }
    if (phase.p === "rejected") {
      return (
        <>
          <Button variant="secondary" onClick={close}>
            Close
          </Button>
          <Button variant="primary" onClick={() => setPhase({ p: "pick" })} data-testid="import-choose-another">
            Choose another file
          </Button>
        </>
      );
    }
    return (
      <Button variant="secondary" onClick={close} aria-disabled={phase.p === "importing" ? "true" : undefined}>
        Cancel
      </Button>
    );
  };

  return (
    <>
      <Dialog open={open} title="Import project" onClose={close} footer={footer()}>
        {body()}
      </Dialog>
      <ReconnectDialog
        open={reconnecting}
        connection={connection}
        onClose={() => setReconnecting(false)}
        // Reconnected: an attempt whose outcome is unknown is checked before anything else.
        onReconnected={() => {
          if (phase.p === "failed" && phase.everUnknown) void check(phase.backup, phase.attempt, true);
        }}
      />
    </>
  );
}
