/**
 * Publish (Milestone 5): record a signed public RELEASE of one SAVED version.
 *
 * Honest states, never conflated (M5 §14): saved privately / exported / release recorded
 * locally / received by another peer (signed validation receipts) / hosted (never: no
 * hosting exists yet). Nothing is saved silently: unsaved edits are not included and the
 * person is told so. Previewing or exporting never creates public records; only the
 * explicit "Record release" after review does, and only for the exact saved version and
 * fingerprint shown (the launcher binds the confirmation to them).
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { AppError } from "../../../shared/app-errors";
import { HostingOptions } from "./HostingOptions";
import type { PreparedPublicationDto, PublicationStateDto, PublishResultDto } from "../../../shared/launcher-api";
import { newOperationId } from "../domain/content";
import type { AssetRepository, ProjectId, ProjectRepository, RevisionId, RevisionMeta } from "../domain/types";
import { loadSaved, staticSite, startDownload, websiteDownload } from "../portable/workflows";
import { measureOverflow } from "../export/overflow";
import { Button, Dialog, Field, Notice, StatusPill } from "../ui/primitives";
import { confirmPublication, preparePublication, publicationState, publishingStatus, short } from "./api";

const when = (ms: number): string => new Date(ms).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const size = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const LANG = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;
const RETRY_REVIEW = new Set(["STALE_RELEASE", "SITE_MISMATCH", "OP_ID_CONFLICT", "CONFIRMATION_EXPIRED"]);

export interface Published {
  release: string;
  at: number;
}

type Phase =
  | { p: "loading" }
  | { p: "unavailable"; error: AppError | null }
  | { p: "select" }
  | { p: "preparing" }
  | { p: "review"; prepared: PreparedPublicationDto; opId: string }
  | { p: "recording"; prepared: PreparedPublicationDto; opId: string }
  | { p: "done"; prepared: PreparedPublicationDto; result: PublishResultDto }
  | { p: "error"; error: AppError; prepared: PreparedPublicationDto | null; opId: string | null };

export function PublishDialog({
  open,
  onClose,
  projectId,
  unsaved,
  repo,
  assets,
  onPublished,
  onReconnect,
}: {
  open: boolean;
  onClose: () => void;
  projectId: ProjectId | null;
  unsaved: boolean;
  repo: ProjectRepository;
  assets: AssetRepository;
  onPublished: (p: Published) => void;
  /** Opens the app's reconnect dialog (this window's launcher session ended). */
  onReconnect: () => void;
}): ReactNode {
  const [phase, setPhase] = useState<Phase>({ p: "loading" });
  const [revisions, setRevisions] = useState<RevisionMeta[]>([]);
  const [selected, setSelected] = useState<RevisionId | null>(null);
  const [lang, setLang] = useState("en");
  const [state, setState] = useState<PublicationStateDto | null>(null);
  const [understood, setUnderstood] = useState(false);
  const [historyNote, setHistoryNote] = useState<string | null>(null);
  /** Preflight of exactly the files that would be released (same revision, language and fingerprint). */
  const [preflight, setPreflight] = useState<{ placeholders: number; overflowAt: number[] } | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    if (projectId === null) return;
    const st = await publishingStatus();
    if (!st.ok || st.value.state !== "running") {
      setPhase({ p: "unavailable", error: st.ok ? null : st.error });
      return;
    }
    const [revs, pub] = await Promise.all([repo.listRevisions(projectId), publicationState(projectId)]);
    if (!revs.ok) return setPhase({ p: "unavailable", error: revs.error });
    if (!pub.ok) return setPhase({ p: "unavailable", error: pub.error });
    const newestFirst = [...revs.value].sort((a, b) => b.savedAt - a.savedAt);
    setRevisions(newestFirst);
    setState(pub.value);
    setSelected((cur) => (cur !== null && newestFirst.some((r) => r.id === cur) ? cur : (newestFirst[0]?.id ?? null)));
    setPhase((ph) => (ph.p === "loading" ? { p: "select" } : ph));
  }, [projectId, repo]);

  useEffect(() => {
    if (!open) return;
    setPhase({ p: "loading" });
    setUnderstood(false);
    setHistoryNote(null);
    void refresh();
  }, [open, refresh]);

  // Peer receipts arrive later: refresh the release history while the dialog is open.
  useEffect(() => {
    if (!open || (phase.p !== "done" && phase.p !== "select")) return;
    const t = setInterval(() => void refresh(), 4000);
    return () => clearInterval(t);
  }, [open, phase.p, refresh]);

  const review = async (): Promise<void> => {
    if (projectId === null || selected === null || !LANG.test(lang)) return;
    setPhase({ p: "preparing" });
    setUnderstood(false);
    const r = await preparePublication(projectId, selected, lang);
    if (!r.ok) return setPhase({ p: "error", error: r.error, prepared: null, opId: null });
    setPreflight(null);
    const s = await loadSaved(repo, assets, projectId, selected);
    const w = s.ok ? await staticSite({ name: s.snapshot.name, lang, project: s.snapshot.project, assets: s.snapshot.assets }) : null;
    if (w !== null && w.ok && w.site.manifestDigest === r.value.manifestDigest) setPreflight({ placeholders: w.site.omittedPlaceholders, overflowAt: await measureOverflow(w.site) });
    // A fresh op id per review: the same id is reused only to retry THIS confirmation.
    setPhase({ p: "review", prepared: r.value, opId: newOperationId() });
  };

  const record = async (prepared: PreparedPublicationDto, opId: string): Promise<void> => {
    setPhase({ p: "recording", prepared, opId });
    const r = await confirmPublication(prepared.confirmation, opId);
    if (!r.ok) return setPhase({ p: "error", error: r.error, prepared, opId });
    setPhase({ p: "done", prepared, result: r.value });
    onPublished({ release: r.value.release, at: r.value.committedAt });
    void refresh();
  };

  const exportRelease = async (revision: string, digest: string): Promise<void> => {
    if (projectId === null) return;
    setHistoryNote("Generating the files of this release…");
    const s = await loadSaved(repo, assets, projectId, revision as RevisionId);
    if (!s.ok) return setHistoryNote(`The files could not be generated: ${s.message}`);
    const w = await staticSite({ name: s.snapshot.name, lang, project: s.snapshot.project, assets: s.snapshot.assets });
    if (!w.ok) return setHistoryNote(`The files could not be generated: ${w.message}`);
    if (w.site.manifestDigest !== digest) {
      return setHistoryNote(`The regenerated files do not match this release's fingerprint with language "${lang}". Choose the language used when the release was recorded and try again. Nothing was downloaded.`);
    }
    startDownload(websiteDownload(s.snapshot.name, w.site));
    setHistoryNote("Downloaded the files of this release. Their fingerprint matches the release.");
  };

  const busy = phase.p === "loading" || phase.p === "preparing" || phase.p === "recording";
  const footer = (() => {
    switch (phase.p) {
      case "review":
        return (
          <>
            <Button variant="secondary" onClick={() => setPhase({ p: "select" })} data-testid="publish-back">
              Back
            </Button>
            <Button variant="secondary" onClick={onClose} data-testid="publish-cancel">
              Cancel
            </Button>
            <Button variant="primary" data-testid="publish-confirm" aria-disabled={understood ? undefined : "true"} onClick={() => understood && void record(phase.prepared, phase.opId)}>
              Record release
            </Button>
          </>
        );
      case "error": {
        const session = phase.error.code === "SESSION_EXPIRED" || phase.error.code === "SESSION_REQUIRED";
        // Retrying the SAME reviewed confirmation and op id is safe: the launcher binds it to
        // the reviewed values and the zome replays or refuses (never records twice).
        const retrySame = (phase.error.code === "PUBLISH_OUTCOME_UNKNOWN" || session) && phase.prepared !== null && phase.opId !== null;
        return (
          <>
            <Button variant="secondary" onClick={onClose} data-testid="publish-close">
              Close
            </Button>
            {session ? (
              <Button variant="secondary" onClick={onReconnect} data-testid="publish-reconnect">
                Reconnect
              </Button>
            ) : null}
            {retrySame ? (
              <Button variant="primary" data-testid="publish-retry" onClick={() => void record(phase.prepared as PreparedPublicationDto, phase.opId as string)}>
                {session ? "Try again" : "Check and try again"}
              </Button>
            ) : (
              <Button variant="primary" data-testid="publish-review-again" onClick={() => void review()}>
                {RETRY_REVIEW.has(phase.error.code) ? "Review again" : "Try again"}
              </Button>
            )}
          </>
        );
      }
      case "done":
        return (
          <Button variant="primary" onClick={onClose} data-testid="publish-close">
            Close
          </Button>
        );
      default:
        return (
          <>
            <Button variant="secondary" onClick={() => !busy && onClose()} aria-disabled={busy ? "true" : undefined} data-testid="publish-cancel">
              Cancel
            </Button>
            {phase.p === "select" || phase.p === "preparing" ? (
              <Button variant="primary" data-testid="publish-review" aria-disabled={busy || selected === null || !LANG.test(lang) ? "true" : undefined} onClick={() => !busy && void review()}>
                Review release
              </Button>
            ) : null}
          </>
        );
    }
  })();

  return (
    <Dialog open={open} wide title="Publish a release" onClose={() => !busy && onClose()} footer={footer}>
      <div data-testid="publish-dialog" data-phase={phase.p}>
        {projectId === null ? (
          <Notice tone="info">Save the website first. Only saved versions can be released.</Notice>
        ) : phase.p === "loading" ? (
          <p className="ow-muted">Reading your saved versions and earlier releases…</p>
        ) : phase.p === "unavailable" ? (
          <Notice tone="warning" title="Publishing is not available right now.">
            {phase.error?.message ?? "The publishing part of OpenWeb Studio is turned off or could not start."} Your websites are not affected: you can keep editing, saving and exporting.
          </Notice>
        ) : phase.p === "select" || phase.p === "preparing" ? (
          <SelectStep
            revisions={revisions}
            selected={selected}
            setSelected={setSelected}
            lang={lang}
            setLang={setLang}
            unsaved={unsaved}
            state={state}
            preparing={phase.p === "preparing"}
            historyNote={historyNote}
            onExportRelease={(rev, digest) => void exportRelease(rev, digest)}
          />
        ) : phase.p === "review" || phase.p === "recording" ? (
          <ReviewStep prepared={phase.prepared} understood={understood} setUnderstood={setUnderstood} recording={phase.p === "recording"} preflight={preflight} />
        ) : phase.p === "done" ? (
          <DoneStep result={phase.result} prepared={phase.prepared} receipts={state?.releases.find((r) => r.release === phase.result.release)?.peerReceipts ?? null} />
        ) : (
          <div data-testid="publish-error" data-code={phase.error.code}>
            <Notice tone="danger" title="Nothing new was published.">
              {phase.error.message}
            </Notice>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function SelectStep(props: {
  revisions: RevisionMeta[];
  selected: RevisionId | null;
  setSelected: (r: RevisionId) => void;
  lang: string;
  setLang: (l: string) => void;
  unsaved: boolean;
  state: PublicationStateDto | null;
  preparing: boolean;
  historyNote: string | null;
  onExportRelease: (revision: string, digest: string) => void;
}): ReactNode {
  const releases = [...(props.state?.releases ?? [])].reverse();
  return (
    <>
      <p>
        A release is a signed public record that says: <em>these exact website files are the ones I, the owner of this public website, released</em>. Choose which <strong>saved version</strong> to release.
      </p>
      {props.unsaved ? (
        <Notice tone="warning" title="Your unsaved changes are not included.">
          Only saved versions can be released. Close this window and save first if you want to release your latest edits. Nothing is saved automatically.
        </Notice>
      ) : null}
      <fieldset className="ow-publish__versions" data-testid="publish-versions">
        <legend>Saved version to release</legend>
        {props.revisions.length === 0 ? <p className="ow-muted">This website has no saved versions yet.</p> : null}
        {props.revisions.slice(0, 20).map((r, i) => (
          <label key={r.id} className="ow-publish__version">
            <input type="radio" name="publish-version" value={r.id} checked={props.selected === r.id} onChange={() => props.setSelected(r.id)} data-testid={`publish-version-${i}`} />
            <span>
              Saved {when(r.savedAt)}
              {i === 0 ? " (latest saved version)" : ""}
              {r.restoredFrom !== null ? " (restored from an earlier version)" : ""}
            </span>
          </label>
        ))}
      </fieldset>
      <Field label="Website language" hint="Written into the website files (for example en, fr or pt-BR). It changes the files, and therefore the fingerprint.">
        {({ id, describedBy, invalid }) => <input id={id} className="ow-input" value={props.lang} aria-describedby={describedBy} aria-invalid={invalid} onChange={(e) => props.setLang(e.target.value.trim())} data-testid="publish-lang" />}
      </Field>
      {props.preparing ? <p className="ow-muted" role="status">Generating the website files from the saved version and computing their fingerprint…</p> : null}
      <section aria-labelledby="release-history-title" data-testid="release-history">
        <h3 id="release-history-title" className="ow-publish__h3">
          Release history
        </h3>
        <p className="ow-muted">Releases are public. They are separate from your private saved versions (History), which stay private.</p>
        {releases.length === 0 ? (
          <p className="ow-muted" data-testid="release-history-empty">
            No releases yet. Nothing about this website is public.
          </p>
        ) : (
          <ol className="ow-publish__releases">
            {releases.map((r, i) => (
              <li key={r.release} data-testid="release-item" data-release={r.release} data-receipts={r.peerReceipts ?? ""}>
                <div>
                  <strong>{i === 0 ? "Latest release known to this computer" : "Earlier release"}</strong> · recorded {when(r.committedAt)}
                </div>
                <div className="ow-muted">
                  Fingerprint <span className="ow-mono">{r.manifestDigest.slice(0, 16)}…</span> · release <span className="ow-mono" title={r.release}>{short(r.release)}</span>
                </div>
                <div>
                  <PeerStatus receipts={r.peerReceipts} /> <StatusPill tone="neutral">Not hosted</StatusPill>{" "}
                  <Button size="sm" variant="ghost" onClick={() => props.onExportRelease(r.revision, r.manifestDigest)} data-testid="release-export">
                    Export these files
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        )}
        {props.historyNote !== null ? (
          <p role="status" data-testid="release-history-note">
            {props.historyNote}
          </p>
        ) : null}
      </section>
    </>
  );
}

export function PeerStatus({ receipts }: { receipts: number | null }): ReactNode {
  if (receipts === null) return <StatusPill tone="neutral">Peer status not checked</StatusPill>;
  if (receipts === 0) return <StatusPill tone="warning">Waiting for another peer to receive this release</StatusPill>;
  return <StatusPill tone="success">{`Received by ${receipts} other peer${receipts === 1 ? "" : "s"}`}</StatusPill>;
}

function ReviewStep({ prepared, understood, setUnderstood, recording, preflight }: { prepared: PreparedPublicationDto; understood: boolean; setUnderstood: (b: boolean) => void; recording: boolean; preflight: { placeholders: number; overflowAt: number[] } | null }): ReactNode {
  return (
    <div data-testid="publish-review-step">
      <h3 className="ow-publish__h3">Review this release</h3>
      {preflight !== null && (preflight.placeholders > 0 || preflight.overflowAt.length > 0) ? (
        <div data-testid="publish-preflight">
          <Notice tone="warning" title="Before you publish, check these.">
            {preflight.placeholders > 0 ? `${preflight.placeholders} image ${preflight.placeholders === 1 ? "placeholder has" : "placeholders have"} no picture and ${preflight.placeholders === 1 ? "is" : "are"} left out of the released files. ` : ""}
            {preflight.overflowAt.length > 0 ? `The website is wider than the screen at ${preflight.overflowAt.map((x) => `${x} px`).join(" and ")} (phones and tablets), so visitors would scroll sideways. ` : ""}
            You can still record the release, or close this and fix it in the editor first.
          </Notice>
        </div>
      ) : null}
      <dl className="ow-publish__summary">
        <dt>Saved version</dt>
        <dd data-testid="review-revision">Saved {when(prepared.revisionSavedAt)}</dd>
        <dt>Website files</dt>
        <dd>
          {prepared.files.length} files, {size(prepared.totalBytes)} (language {prepared.lang})
        </dd>
        <dt>Release fingerprint</dt>
        <dd>
          <span className="ow-mono" data-testid="review-digest">
            {prepared.manifestDigest}
          </span>
          <div className="ow-muted">SHA-256 of the website's file list. Anyone with the files can check them against it.</div>
        </dd>
        <dt>Public website</dt>
        <dd data-testid="review-public-site">{prepared.publicSite === null ? "A new public website identity will be created." : <>Existing public website <span className="ow-mono">{short(prepared.publicSite)}</span></>}</dd>
        <dt>Replaces</dt>
        <dd data-testid="review-replaces">{prepared.previousRelease === null ? "Nothing: this is the first release." : <>Release <span className="ow-mono">{short(prepared.previousRelease)}</span> (it stays in the history and is never changed)</>}</dd>
        <dt>Signed by</dt>
        <dd>
          Your publishing key <span className="ow-mono">{short(prepared.publisher)}</span>
        </dd>
        <dt>Publishing network</dt>
        <dd data-testid="review-network">{prepared.network === "local-only" ? "Local only: no other computer can see releases yet." : "Synthetic test network (isolated, for development)."}</dd>
      </dl>
      <Notice tone="info" title="What becomes public.">
        The release record: the fingerprint, the public website identity, the time and your publishing key. Peers on the publishing network can keep copies, and they may remain available even if you later remove the website files from any host. Your private saved versions, your website's private id, its name, its images and your project data are <strong>not</strong> included. The same key also signs your private saves, so the release can be linked to it by anyone who sees both. Separate networks do not make your identity unlinkable.
      </Notice>
      <Notice tone="warning" title="Recording a release is not hosting.">
        Your website is not hosted yet: this records which files are the authorised release. It does not put the website online.
      </Notice>
      <label className="ow-publish__confirm">
        <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} data-testid="publish-understand" />
        <span>I want to record this release publicly, signed with my publishing key, for exactly this saved version and fingerprint.</span>
      </label>
      {recording ? (
        <p role="status" className="ow-muted">
          Recording the release…
        </p>
      ) : null}
    </div>
  );
}

function DoneStep({ result, prepared, receipts }: { result: PublishResultDto; prepared: PreparedPublicationDto; receipts: number | null }): ReactNode {
  return (
    <div data-testid="publish-done">
      <Notice tone="success" title="Release recorded.">
        Recorded {when(result.committedAt)} on this computer{result.replayed ? " (an earlier attempt had already recorded it; nothing was recorded twice)" : ""}.
      </Notice>
      <p>
        <PeerStatus receipts={receipts ?? 0} />
      </p>
      <ul className="ow-publish__facts">
        <li>Your website is not hosted yet.</li>
        <li>Publisher identity has not been independently verified.</li>
        <li>{prepared.network === "local-only" ? "Publishing is local only: no other computer can receive this release." : "Other peers on the test network receive the release when they are connected."}</li>
      </ul>
      <dl className="ow-publish__summary">
        <dt>Release</dt>
        <dd className="ow-mono" data-testid="done-release">
          {result.release}
        </dd>
        <dt>Public website</dt>
        <dd className="ow-mono" data-testid="done-public-site">
          {result.publicSite}
        </dd>
        <dt>Fingerprint</dt>
        <dd className="ow-mono" data-testid="done-digest">
          {result.manifestDigest}
        </dd>
        <dt>Publishing network</dt>
        <dd className="ow-mono">{prepared.publishingDna}</dd>
        <dt>Publisher key</dt>
        <dd className="ow-mono" data-testid="done-publisher">
          {prepared.publisher}
        </dd>
      </dl>
      <p className="ow-muted">Share the release, public website and network values with anyone who wants to check website files independently.</p>
      <HostingOptions />
    </div>
  );
}
