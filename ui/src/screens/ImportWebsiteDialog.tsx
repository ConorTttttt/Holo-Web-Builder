/**
 * Import website (IMP-1A): local HTML/CSS files, a website ZIP or a Google Stitch export becomes a
 * NEW private single-page website. Nothing is saved until the person confirms.
 *
 * 1. Files are size-checked before they are read, then sent as bytes to the launcher's ISOLATED
 *    import process (no network, no access to this computer's files; docs/importing/execution-boundary.md).
 * 2. Inspection lists every page; byte-identical pages are grouped; the person must choose one.
 *    Different screen versions are never merged and never chosen from a file name.
 * 3. Conversion returns a native editable candidate, re-read here with the strict backup reader.
 * 4. Review: a generated preview (export output, never the source), measured overflow, a real
 *    decode of every image, and every limitation that must be acknowledged one by one.
 *    Badly degraded or invalid results are refused. Acknowledging is not publication approval.
 * 5. Confirm: the existing idempotent private persistence (images, then one atomic website), with
 *    honest outcomes (ImportOutcome).
 *
 * IMP-1B: from step 4 on, the detached StagedCandidateController (importing/staged-candidate.ts)
 * is the ONE authority over the candidate, its revision, acknowledgements, image replacements,
 * optimisation proposals, the name, and the frozen save operation. This dialog only projects its
 * view and forwards actions; it keeps no competing candidate, acknowledgement or save state.
 * Missing or inconsistent image diagnostics fail closed (no candidate is offered).
 */
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { appError } from "../../../shared/app-errors";
import { checkImageReferences } from "../../../shared/unresolved-images";
import type { Mode } from "../../../shared/optimise-protocol";
import { checkZipPath } from "../../../shared/zip";
import { holochainAssetRepository, holochainProjectRepository } from "../domain/holochain";
import type { ProjectId, ProjectSummary } from "../domain/types";
import { cancelImport, convertImport, inspectImport, newAttempt, optimiseImport, type InspectResult } from "../importing/api";
import { IMPORT_LIMITS } from "../importing/model";
import { reviewImport, type ReviewOutcome } from "../importing/review-policy";
import { StagedCandidateController, type OptimiseCall, type ReplacementTarget, type StagedProposal } from "../importing/staged-candidate";
import { ImageResolutionPanel, type ImageActions } from "../importing/image-review/ImageResolutionPanel";
import type { Connection } from "../launcher/useConnection";
import { BACKUP_EXTENSION, readBackup } from "../portable/backup";
import { checkPlainText } from "../project/values";
import { Button, Dialog, Field, Notice } from "../ui/primitives";
import { attemptStatus, ImportOutcome, type AttemptStatus } from "./ImportOutcome";
import { ReconnectDialog } from "./ReconnectDialog";

type Files = { path: string; bytes: Uint8Array }[];
type Phase =
  | { p: "pick"; notice?: string }
  | { p: "rejected"; message: string }
  | { p: "inspecting"; files: Files }
  | { p: "choose"; files: Files; inspect: InspectResult; choice: string | null }
  | { p: "converting"; files: Files; inspect: InspectResult; choice: string }
  | { p: "stage"; files: Files; inspect: InspectResult; choice: string; stage: StagedCandidateController };

const ACCEPT = [".html", ".htm", ".css", ".zip", ".md", ".png", ".jpg", ".jpeg", ".gif", ".webp"];
const MB = (n: number) => `${Math.round((n / 1024 / 1024) * 10) / 10} MB`;
const validName = (n: string): boolean => n.trim() !== "" && [...n.trim()].length <= 120 && checkPlainText(n, 480);
const widthLabel = (w: number | null) => (w === null ? "no screen size in the file name" : w >= 1200 ? `desktop (${w} px, from the file name)` : w >= 700 ? `tablet (${w} px, from the file name)` : `mobile (${w} px, from the file name)`);
const shortName = (id: string) => id.split("/").slice(-2).join("/");
const PREVIEW = [
  { id: "desktop", label: "Desktop", width: 1280 },
  { id: "tablet", label: "Tablet", width: 768 },
  { id: "mobile", label: "Mobile", width: 390 },
] as const;
/** Phases of the frozen save in which the dialog must not close and nothing may change. */
const LOCKED = new Set(["saving", "uncertain", "checking", "retry-ready"]);

/** Check the selection BEFORE reading any bytes. Returns a plain-language refusal or null. */
export function precheck(list: readonly { name: string; size: number }[]): string | null {
  if (list.length === 0) return "Choose at least one file.";
  if (list.length > IMPORT_LIMITS.archiveEntries) return `Choose at most ${IMPORT_LIMITS.archiveEntries} files.`;
  if (list.some((f) => f.name.toLowerCase().endsWith(BACKUP_EXTENSION))) return `This is an editable OpenWeb project (${BACKUP_EXTENSION}). Use Import project instead.`;
  let total = 0;
  for (const f of list) {
    const lower = f.name.toLowerCase();
    if (!ACCEPT.some((x) => lower.endsWith(x)) || !checkZipPath(f.name)) return `${f.name.slice(0, 80)} is not a supported file. Use HTML, CSS, a ZIP archive, a DESIGN.md file or PNG, JPEG, GIF or WebP images.`;
    if (f.size === 0) return `${f.name.slice(0, 80)} is empty.`;
    const cap = lower.endsWith(".zip") ? IMPORT_LIMITS.archiveBytes : IMPORT_LIMITS.sourceBytes;
    if (f.size > cap) return `${f.name.slice(0, 80)} is larger than ${MB(cap)}.`;
    total += f.size;
  }
  if (total > IMPORT_LIMITS.expandedBytes) return `The files are larger than ${MB(IMPORT_LIMITS.expandedBytes)} in total.`;
  if (new Set(list.map((f) => f.name.toLowerCase())).size !== list.length) return "Two files have the same name.";
  return null;
}

export function ImportWebsiteDialog({ open, onClose, existing, onImported, connection }: { open: boolean; onClose: () => void; existing: readonly ProjectSummary[]; onImported: (id: ProjectId) => void; connection: Connection }): ReactNode {
  const [phase, setPhase] = useState<Phase>({ p: "pick" });
  const [previewWidth, setPreviewWidth] = useState<(typeof PREVIEW)[number]["id"]>("desktop");
  const [reconnecting, setReconnecting] = useState(false);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  /** The launcher call this dialog is waiting for; replies for any other attempt are ignored (stale). */
  const current = useRef<string | null>(null);
  /** The optimiser attempt in flight (cancelled with the controller's job). */
  const optimising = useRef<string | null>(null);
  const status = connection.status?.siteImport;
  const unavailable = status !== undefined && status.state !== "available";
  const stage = phase.p === "stage" ? phase.stage : null;

  // Project the controller's view: re-render on every change; open the website once created.
  useEffect(() => {
    if (stage === null) return;
    return stage.subscribe(() => {
      rerender();
      const v = stage.view();
      if (v.phase === "created" && v.summary !== null) {
        const id = v.summary.id;
        current.current = null;
        setPhase({ p: "pick" });
        onImported(id);
      }
    });
  }, [stage, onImported]);
  const view = stage?.view() ?? null;
  const locked = view !== null && LOCKED.has(view.phase);

  const reset = (notice?: string): void => {
    current.current = null;
    setPhase(notice === undefined ? { p: "pick" } : { p: "pick", notice });
  };
  const close = (): void => {
    if (locked) return; // a pending or unresolved save keeps the dialog (and its operation) open
    if ((phase.p === "inspecting" || phase.p === "converting") && current.current !== null) void cancelImport(current.current);
    if (optimising.current !== null) void cancelImport(optimising.current);
    if (stage !== null && stage.canDiscard()) stage.discard();
    reset();
    onClose();
  };
  const cancel = (): void => {
    const a = current.current;
    current.current = null; // any late reply is now stale
    if (a !== null) void cancelImport(a);
    reset("The check was cancelled. Nothing was saved.");
  };

  const choose = async (list: FileList | null): Promise<void> => {
    if (list === null) return;
    const meta = [...list].map((f) => ({ name: f.name, size: f.size }));
    const refusal = precheck(meta);
    if (refusal !== null) return setPhase({ p: "rejected", message: refusal });
    let files: Files;
    try {
      files = await Promise.all([...list].map(async (f) => ({ path: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
    } catch {
      return setPhase({ p: "rejected", message: "The files could not be read." });
    }
    const attempt = newAttempt();
    current.current = attempt;
    setPhase({ p: "inspecting", files });
    const r = await inspectImport(attempt, files);
    if (current.current !== attempt) return; // cancelled or superseded
    current.current = null;
    if (!r.ok) return setPhase({ p: "rejected", message: r.error.message });
    if (r.value.state !== "ready") return setPhase({ p: "rejected", message: rejectionText(r.value.diagnostics.map((d) => d.code)) });
    const distinct = r.value.documents.filter((d) => d.duplicateOf === null);
    setPhase({ p: "choose", files, inspect: r.value, choice: distinct.length === 1 ? distinct[0]!.id : null });
  };

  const convert = async (files: Files, inspect: InspectResult, choice: string): Promise<void> => {
    const attempt = newAttempt();
    current.current = attempt;
    setPhase({ p: "converting", files, inspect, choice });
    const r = await convertImport(attempt, choice, files);
    if (current.current !== attempt) return;
    if (!r.ok) {
      current.current = null;
      return setPhase({ p: "rejected", message: r.error.message });
    }
    const v = r.value;
    if (v.state !== "ready" || v.backup === null || v.review === null) {
      current.current = null;
      const review = reviewImport(inspect, v, null);
      return setPhase({ p: "rejected", message: review.refusals.join(" ") || rejectionText(v.diagnostics.map((d) => d.code)) });
    }
    // Independent re-read here too, and the image records checked against THAT project.
    const backup = await readBackup(v.backup);
    if (current.current !== attempt) return;
    if (!backup.ok || !checkImageReferences(v.unresolvedImages, backup.content.project.data, v.review.placeholders)) {
      current.current = null;
      return setPhase({ p: "rejected", message: "The converted website did not pass the checks for editable projects. Nothing was saved." });
    }
    const base = inspect.documents.find((d) => d.id === choice)?.id.split("/")[0]?.replace(/^stitch_/, "").replace(/[_-]+/g, " ").trim() || "Imported website";
    const taken = new Set(existing.map((s) => s.name));
    const suggested = [...(taken.has(base) ? `${base} (imported)` : base)].slice(0, 120).join("");
    try {
      const controller = await StagedCandidateController.create({ content: backup.content, inspect, convert: v }, suggested, holochainProjectRepository, holochainAssetRepository);
      if (current.current !== attempt) return;
      current.current = null;
      setPhase({ p: "stage", files, inspect, choice, stage: controller });
    } catch {
      if (current.current !== attempt) return;
      current.current = null;
      setPhase({ p: "rejected", message: "A website could not be generated from the converted page, or an image did not open in this browser. Nothing was saved." });
    }
  };

  const imageActions = (files: Files, choice: string, controller: StagedCandidateController): ImageActions => {
    const call: OptimiseCall = async ({ resourceId, originalSha256, mode, maxSide, quality, signal }) => {
      const attempt = newAttempt();
      optimising.current = attempt;
      const onAbort = () => void cancelImport(attempt); // kills the isolated scope, WASM included
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        const r = await optimiseImport(attempt, choice, files, { resourceId, originalSha256, mode, maxSide, quality });
        if (!r.ok || r.value.state !== "ready" || r.value.original === null || r.value.candidate === null) return { ok: false, reason: r.ok ? r.value.reason ?? "failed" : r.error.code };
        return { ok: true, resourceId: r.value.resourceId, originalSha256: r.value.originalSha256!, report: r.value.proposal!, original: r.value.original, candidate: r.value.candidate };
      } finally {
        signal.removeEventListener("abort", onAbort);
        if (optimising.current === attempt) optimising.current = null;
      }
    };
    return {
      replaceLocal: (target: ReplacementTarget, file: File) => controller.replaceLocal(target, file).catch(() => false),
      propose: async (target: ReplacementTarget, modes: readonly Mode[], options) => {
        let any = false;
        // Sequential, independent attempts (one proposal each); stops if the person cancels.
        for (const mode of modes) {
          if (controller.view().phase !== "review") break;
          any = (await controller.propose(target, mode, options, call).catch(() => false)) || any;
        }
        return any;
      },
      approve: (proposal: StagedProposal, target: ReplacementTarget) => controller.approve(proposal.proposalId, target, proposal.sha256).catch(() => false),
      cancel: () => {
        if (optimising.current !== null) void cancelImport(optimising.current);
        controller.cancel();
      },
    };
  };

  const saveStatus = (): AttemptStatus | null => {
    if (view === null) return null;
    switch (view.phase) {
      case "checking":
        return { kind: "checking" };
      case "retry-ready":
        return { kind: "absent-after-check" };
      case "uncertain":
      case "not-created":
        return view.saveFailure === null ? { kind: "unknown", message: "" } : attemptStatus(view.saveFailure, view.everUnknown);
      default:
        return null;
    }
  };

  const body = (): ReactNode => {
    if (unavailable && phase.p === "pick") {
      return (
        <div data-testid="iw-unavailable">
          <Notice tone="warning" title="Website import is not available on this computer.">
            {appError("IMPORT_UNAVAILABLE").message} ({unavailableReason(status?.reason ?? null)})
          </Notice>
        </div>
      );
    }
    switch (phase.p) {
      case "pick":
        return (
          <>
            <p>Choose the files of a website made elsewhere: HTML and CSS files, a website ZIP archive, or an export from Google Stitch (with its DESIGN.md). A new private website is created from one page. Nothing is saved until you confirm, and your existing websites are not changed.</p>
            {phase.notice !== undefined ? <Notice tone="info">{phase.notice}</Notice> : null}
            <Field label="Website files" hint={`HTML, CSS, ZIP, DESIGN.md, PNG, JPEG, GIF or WebP. Up to ${MB(IMPORT_LIMITS.expandedBytes)} in total. The files are checked in a protected area with no network access; nothing is downloaded.`}>
              {({ id, describedBy }) => <input id={id} type="file" multiple accept={ACCEPT.join(",")} aria-describedby={describedBy} data-testid="iw-files" onChange={(e) => void choose(e.target.files)} />}
            </Field>
          </>
        );
      case "rejected":
        return (
          <div data-testid="iw-rejected">
            <Notice tone="danger" title="These files cannot be imported.">
              {phase.message}
            </Notice>
            <p className="ow-muted">Nothing was saved. Your websites are unchanged.</p>
          </div>
        );
      case "inspecting":
      case "converting":
        return (
          <p role="status" data-testid={phase.p === "inspecting" ? "iw-inspecting" : "iw-converting"}>
            {phase.p === "inspecting" ? "Checking the files in a protected area…" : "Converting the page into an editable website…"}
          </p>
        );
      case "choose": {
        const docs = phase.inspect.documents;
        return (
          <div data-testid="iw-choose">
            <fieldset className="ow-import__group">
              <legend>Which page do you want to import?</legend>
              <p className="ow-muted">Only one page is imported. Different screen versions are not combined: choose the one that should become your website. Identical copies are shown together.</p>
              {docs.filter((d) => d.duplicateOf === null).map((d, i) => {
                const copies = docs.filter((x) => x.duplicateOf === d.id);
                return (
                  <label key={d.id} className="ow-import__choice">
                    <input type="radio" name="iw-source" checked={phase.choice === d.id} onChange={() => setPhase({ ...phase, choice: d.id })} data-testid={`iw-source-${i}`} />
                    <span>
                      <strong>{shortName(d.id)}</strong> · {widthLabel(d.widthHint)} · {d.headings} headings, {d.links} links, {d.images} images
                      {copies.length > 0 ? <span className="ow-muted"> · identical to {copies.map((x) => shortName(x.id)).join(", ")}</span> : null}
                    </span>
                  </label>
                );
              })}
            </fieldset>
            <Findings title="Also found" items={reviewImport(phase.inspect, { state: "rejected", review: null, diagnostics: [], unresolvedImages: [] }, null).information} testid="iw-inspect-info" />
          </div>
        );
      }
      case "stage": {
        const v = view!;
        const c = v.candidate;
        const w = PREVIEW.find((x) => x.id === previewWidth)!;
        const frozen = v.phase !== "review";
        const st = saveStatus();
        return (
          <div data-testid="iw-review" data-revision={c.revision} data-phase={v.phase}>
            {c.review.refusals.length > 0 ? (
              <div data-testid="iw-refused">
                <Notice tone="danger" title="This page cannot be imported faithfully enough.">
                  {c.review.refusals.join(" ")}
                </Notice>
              </div>
            ) : null}
            <section aria-labelledby="iw-preview-h">
              <h3 id="iw-preview-h">Preview of the generated website</h3>
              <p className="ow-muted">This is exactly what OpenWeb Studio will export, not the original page. Missing pictures are left out here and in exports until you choose them. Website files: {c.exportBytes < 100 * 1024 ? `${Math.max(1, Math.ceil(c.exportBytes / 1024))} KB` : MB(c.exportBytes)}.</p>
              <div className="ow-segmented" role="group" aria-label="Preview width">
                {PREVIEW.map((p) => (
                  <button key={p.id} type="button" className="ow-btn ow-btn--ghost ow-btn--sm" aria-pressed={previewWidth === p.id} data-testid={`iw-preview-${p.id}`} onClick={() => setPreviewWidth(p.id)}>
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="ow-import-preview">
                <iframe title="Generated website preview" sandbox="" srcDoc={c.preview} className="ow-import-preview__frame" style={{ width: w.width }} data-testid="iw-preview" />
              </div>
            </section>
            <ImageResolutionPanel view={v} actions={imageActions(phase.files, phase.choice, phase.stage)} />
            {c.review.acknowledge.length > 0 ? (
              <fieldset className="ow-import__group" data-testid="iw-acks">
                <legend>Check what will be different ({c.review.acknowledge.length})</legend>
                <p className="ow-muted">Tick each item to confirm you have read it. You can fix most of them in the editor afterwards. This is not permission to publish. Changing a picture above clears these ticks.</p>
                {c.review.acknowledge.map((f) => (
                  <label key={`${c.revision}:${f.id}`} className="ow-import__choice">
                    <input type="checkbox" checked={v.acknowledged.includes(f.id)} disabled={frozen} onChange={(e) => phase.stage.acknowledge(c.revision, f.id, e.target.checked)} data-testid={`iw-ack-${f.id}`} />
                    <span>
                      <strong>{f.title}.</strong> {f.detail}
                    </span>
                  </label>
                ))}
              </fieldset>
            ) : null}
            <Findings title="Good to know" items={c.review.information} testid="iw-info" />
            <Field label="Name of the new website" hint="You can change it later." error={validName(v.name) ? null : "Give the website a name (up to 120 characters)."}>
              {({ id, describedBy, invalid }) => <input id={id} className="ow-input" value={v.operation?.name ?? v.name} maxLength={120} aria-describedby={describedBy} aria-invalid={invalid} disabled={frozen} onChange={(e) => phase.stage.setName(e.target.value)} data-testid="iw-name" />}
            </Field>
            <p className="ow-muted">The website is saved privately on this computer. It is not published.</p>
            {v.phase === "saving" && v.progress !== null ? (
              <p role="status" data-testid="iw-saving">
                {v.progress.step === "images" ? `Storing image ${Math.min(v.progress.done + 1, v.progress.total)} of ${v.progress.total}…` : "Saving the new website…"}
              </p>
            ) : null}
            {st !== null ? <ImportOutcome status={st} onCheck={() => void phase.stage.reconcile()} onReconnect={() => setReconnecting(true)} /> : null}
          </div>
        );
      }
    }
  };

  const footer = (): ReactNode => {
    if (phase.p === "inspecting" || phase.p === "converting")
      return (
        <Button variant="secondary" onClick={cancel} data-testid="iw-cancel">
          Cancel
        </Button>
      );
    if (phase.p === "choose")
      return (
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" aria-disabled={phase.choice === null ? "true" : undefined} onClick={() => phase.choice !== null && void convert(phase.files, phase.inspect, phase.choice)} data-testid="iw-continue">
            Continue with this page
          </Button>
        </>
      );
    if (phase.p === "stage" && view !== null) {
      const c = view.candidate;
      const ctl = phase.stage;
      if (view.phase === "saving" || view.phase === "checking")
        return (
          <Button variant="secondary" aria-disabled="true">
            Cancel
          </Button>
        );
      // An unknown outcome is checked first; only a confirmed absence (or rejection) allows replaying
      // the SAME frozen operation. Never a new website id.
      const retry = view.phase === "retry-ready" || view.phase === "not-created";
      const ready = view.phase === "review" ? view.canCreate : retry;
      return (
        <>
          <Button variant="secondary" aria-disabled={locked ? "true" : undefined} onClick={close}>
            Cancel
          </Button>
          {view.phase === "uncertain" ? (
            <Button variant="primary" onClick={() => void ctl.reconcile()} data-testid="iw-check">
              Check my websites
            </Button>
          ) : c.review.refusals.length === 0 ? (
            <Button variant="primary" aria-disabled={ready ? undefined : "true"} onClick={() => ready && void (retry ? ctl.retry() : ctl.createWebsite(c.revision)).catch(() => undefined)} data-testid="iw-confirm">
              {retry ? "Try again" : "Create private website"}
            </Button>
          ) : null}
        </>
      );
    }
    return (
      <>
        <Button variant="secondary" onClick={close}>
          Close
        </Button>
        {phase.p === "rejected" ? (
          <Button variant="primary" onClick={() => reset()} data-testid="iw-choose-again">
            Choose other files
          </Button>
        ) : null}
      </>
    );
  };

  return (
    <>
      <Dialog open={open} full lockClose={locked} title="Import website" onClose={close} footer={footer()}>
        {body()}
      </Dialog>
      <ReconnectDialog
        open={reconnecting}
        connection={connection}
        onClose={() => setReconnecting(false)}
        // Reconnected: an attempt whose outcome is unknown is checked before anything else.
        onReconnected={() => {
          if (stage !== null && stage.view().phase === "uncertain") void stage.reconcile();
        }}
      />
    </>
  );
}

function Findings({ title, items, testid }: { title: string; items: ReviewOutcome["information"]; testid: string }): ReactNode {
  if (items.length === 0) return null;
  return (
    <section data-testid={testid}>
      <h3>{title}</h3>
      <ul>
        {items.map((f) => (
          <li key={f.id}>
            <strong>{f.title}.</strong> {f.detail}
          </li>
        ))}
      </ul>
    </section>
  );
}

function rejectionText(codes: readonly string[]): string {
  if (codes.some((c) => c.startsWith("BUDGET_") || c === "DIAGNOSTICS_LIMIT")) return "The files are larger or more complex than an import can handle. Try a single page or fewer files.";
  if (codes.includes("SOURCE_REQUIRED") || codes.includes("NO_DOCUMENT")) return "No web page (HTML) was found in the files.";
  if (codes.includes("NO_NATIVE_CONTENT")) return "The page has no content that can become editable.";
  return "The files are not a website that can be imported (for example a damaged archive or an unsupported file).";
}

function unavailableReason(reason: string | null): string {
  switch (reason) {
    case "disabled":
      return "it is switched off in this launcher";
    case "not-linux":
      return "it currently needs Linux";
    default:
      return "a required protection is missing on this computer";
  }
}
