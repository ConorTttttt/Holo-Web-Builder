/**
 * Export (Milestone 4): an editable project backup (.openweb) or website files
 * (.zip). Always exports a SAVED revision, never unsaved editor state:
 * - with unsaved changes, the person chooses "Save, then export" or "Export the
 *   last saved version" (with its time), so nothing is saved silently and an
 *   older version is never presented as the current one;
 * - a website that was never saved cannot be exported until it is saved.
 * Exporting writes nothing to Holochain and publishes nothing.
 */
import { useEffect, useState, type ReactNode } from "react";
import type { AssetRepository, ProjectId, ProjectRepository, RevisionId } from "../domain/types";
import { BACKUP_LIMITS } from "../portable/backup";
import { backupDownload, loadLatestSaved, staticSite, startDownload, websiteDownload, type Download } from "../portable/workflows";
import { Button, Dialog, Field, Notice } from "../ui/primitives";

export type ExportKind = "project" | "website";
export interface ExportDone {
  kind: ExportKind;
  filename: string;
  bytes: number;
  images: number;
  savedAt: number;
  /** True if the exported version is not the one this window last saved/loaded. */
  newerElsewhere: boolean;
  manifestDigest: string | null;
  notes: string[];
}

const time = (ms: number): string => new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const size = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const LANG = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;

export function ExportDialog({
  open,
  onClose,
  projectId,
  unsaved,
  savedAt,
  currentRevision,
  repo,
  assets,
  save,
  onExported,
}: {
  open: boolean;
  onClose: () => void;
  projectId: ProjectId | null;
  unsaved: boolean;
  savedAt: number | null;
  currentRevision: () => RevisionId | null;
  repo: ProjectRepository;
  assets: AssetRepository;
  save: () => Promise<boolean>;
  onExported: (d: ExportDone) => void;
}): ReactNode {
  const [kind, setKind] = useState<ExportKind>("project");
  const [lang, setLang] = useState("en");
  const [phase, setPhase] = useState<{ p: "choose" } | { p: "working"; text: string } | { p: "error"; message: string } | { p: "done"; done: ExportDone }>({ p: "choose" });
  useEffect(() => {
    if (open) setPhase({ p: "choose" });
  }, [open]);

  const langOk = kind === "project" || LANG.test(lang);
  const run = async (saveFirst: boolean): Promise<void> => {
    if (projectId === null) return;
    if (saveFirst) {
      setPhase({ p: "working", text: "Saving your changes…" });
      if (!(await save())) {
        setPhase({ p: "error", message: "Your changes could not be saved, so nothing was exported. Your changes are still in the editor; see the message there." });
        return;
      }
    }
    const expected = currentRevision();
    setPhase({ p: "working", text: "Reading the saved version and its images…" });
    const s = await loadLatestSaved(repo, assets, projectId);
    if (!s.ok) {
      setPhase({ p: "error", message: `Nothing was exported. ${s.message}` });
      return;
    }
    const snap = s.snapshot;
    setPhase({ p: "working", text: kind === "project" ? "Checking and packing the project…" : "Generating the website files…" });
    let download: Download;
    let digest: string | null = null;
    const notes: string[] = [];
    if (kind === "project") {
      const b = await backupDownload(snap);
      if (!b.ok) {
        setPhase({ p: "error", message: `Nothing was exported. ${b.message}` });
        return;
      }
      download = b.download;
    } else {
      const w = await staticSite({ name: snap.name, lang, project: snap.project, assets: snap.assets });
      if (!w.ok) {
        setPhase({ p: "error", message: `Nothing was exported. ${w.message}` });
        return;
      }
      download = websiteDownload(snap.name, w.site);
      digest = w.site.manifestDigest;
      if (w.site.omittedPlaceholders > 0) notes.push(`${w.site.omittedPlaceholders} image element${w.site.omittedPlaceholders === 1 ? " has" : "s have"} no picture and ${w.site.omittedPlaceholders === 1 ? "was" : "were"} left out.`);
      if (w.site.imagesWithoutDescription > 0) notes.push(`${w.site.imagesWithoutDescription} image${w.site.imagesWithoutDescription === 1 ? " has" : "s have"} no description for people who cannot see ${w.site.imagesWithoutDescription === 1 ? "it" : "them"}.`);
    }
    startDownload(download);
    const done: ExportDone = { kind, filename: download.filename, bytes: download.bytes.length, images: snap.assets.length, savedAt: snap.revision.savedAt, newerElsewhere: expected !== null && expected !== snap.revision.id, manifestDigest: digest, notes };
    setPhase({ p: "done", done });
    onExported(done);
  };

  const neverSaved = projectId === null;
  const working = phase.p === "working";
  const footer =
    phase.p === "done" || phase.p === "error" ? (
      <>
        {phase.p === "error" ? (
          <Button variant="secondary" onClick={() => setPhase({ p: "choose" })} data-testid="export-retry">
            Try again
          </Button>
        ) : null}
        <Button variant="primary" onClick={onClose} data-testid="export-close">
          Close
        </Button>
      </>
    ) : (
      <>
        <Button variant="secondary" onClick={() => !working && onClose()} aria-disabled={working ? "true" : undefined}>
          Cancel
        </Button>
        {neverSaved ? null : unsaved ? (
          <>
            <Button variant="secondary" data-testid="export-last-saved" aria-disabled={working || !langOk ? "true" : undefined} onClick={() => !working && langOk && void run(false)}>
              Export the last saved version
            </Button>
            <Button variant="primary" data-testid="export-save-then" aria-disabled={working || !langOk ? "true" : undefined} onClick={() => !working && langOk && void run(true)}>
              Save, then export
            </Button>
          </>
        ) : (
          <Button variant="primary" data-testid="export-confirm" aria-disabled={working || !langOk ? "true" : undefined} onClick={() => !working && langOk && void run(false)}>
            {kind === "project" ? "Export editable project" : "Export website files"}
          </Button>
        )}
      </>
    );

  return (
    <Dialog open={open} wide title="Export" onClose={() => !working && onClose()} footer={footer}>
      {phase.p === "done" ? (
        <div data-testid="export-done" data-kind={phase.done.kind}>
          <Notice tone="success" title={phase.done.kind === "project" ? "Exported as an editable project." : "Exported as website files."}>
            {phase.done.filename} ({size(phase.done.bytes)}, {phase.done.images === 1 ? "1 image" : `${phase.done.images} images`}) was handed to your browser, which saves it in your downloads. It contains the version saved at {time(phase.done.savedAt)}.
          </Notice>
          {phase.done.newerElsewhere ? (
            <Notice tone="warning" title="A newer version was exported.">
              This website was saved from somewhere else after this window last saved it, so the export contains that newer version.
            </Notice>
          ) : null}
          {phase.done.notes.length > 0 ? <Notice tone="info">{phase.done.notes.join(" ")}</Notice> : null}
          <p className="ow-muted">
            {phase.done.kind === "project"
              ? "To continue editing elsewhere, use Import project on the Your websites page of OpenWeb Studio. The file does not contain your Holochain identity or earlier versions."
              : "Unzip the file and open index.html, or upload the files to any web host. Exporting did not publish or host anything."}
          </p>
          {phase.done.manifestDigest !== null ? (
            <details>
              <summary>Content fingerprint</summary>
              <p className="ow-muted">
                SHA-256 of the file list (openweb-manifest.json): <span className="ow-mono" data-testid="export-digest">{phase.done.manifestDigest}</span>. Exporting the same saved version again gives the same fingerprint.
              </p>
            </details>
          ) : null}
        </div>
      ) : phase.p === "error" ? (
        <div data-testid="export-error">
          <Notice tone="danger" title="Export failed.">
            {phase.message}
          </Notice>
          <p className="ow-muted">Your website and your unsaved changes are unchanged.</p>
        </div>
      ) : (
        <>
          <fieldset className="ow-format-choice">
            <legend className="ow-field__label">What do you want to export?</legend>
            <label className="ow-format-card">
              <input type="radio" name="export-kind" value="project" checked={kind === "project"} onChange={() => setKind("project")} data-testid="export-kind-project" disabled={working} />
              <span>
                <strong>Editable project</strong>
                Continue editing in OpenWeb Studio, on this or another computer. A .openweb file with the page, its design and its images.
              </span>
            </label>
            <label className="ow-format-card">
              <input type="radio" name="export-kind" value="website" checked={kind === "website"} onChange={() => setKind("website")} data-testid="export-kind-website" disabled={working} />
              <span>
                <strong>Website files</strong>
                Host your website anywhere. A .zip file with index.html, styles.css and images that opens in any browser. It cannot be imported back for editing.
              </span>
            </label>
          </fieldset>
          {kind === "website" ? (
            <Field label="Website language" hint="A language code such as en, fr or pt-BR. It helps browsers and screen readers." error={langOk ? null : "Use a language code such as en, fr or pt-BR."}>
              {({ id, describedBy, invalid }) => <input id={id} className="ow-input" value={lang} maxLength={35} aria-describedby={describedBy} aria-invalid={invalid} onChange={(e) => setLang(e.target.value.trim())} disabled={working} data-testid="export-lang" />}
            </Field>
          ) : (
            <p className="ow-muted">Size limit for editable projects: {BACKUP_LIMITS.maxTotalBytes / 1024 / 1024} MiB including images.</p>
          )}
          {neverSaved ? (
            <Notice tone="warning" title="Save the website first.">
              Only saved versions can be exported. Choose Save in the toolbar, then export.
            </Notice>
          ) : unsaved ? (
            <div data-testid="export-unsaved">
              <Notice tone="warning" title="You have changes that are not saved.">
                The export contains a saved version only. Choose <strong>Save, then export</strong> to include your current changes, or export the last saved version{savedAt !== null ? ` (saved at ${time(savedAt)})` : ""} without them.
              </Notice>
            </div>
          ) : (
            <p className="ow-muted">The export contains the version saved{savedAt !== null ? ` at ${time(savedAt)}` : ""}, which matches what you see now.</p>
          )}
          {working ? (
            <p role="status" data-testid="export-progress">
              {phase.text}
            </p>
          ) : null}
        </>
      )}
    </Dialog>
  );
}
