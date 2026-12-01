/**
 * Verify website files (Milestone 5): `openweb-release-verification/1` in the browser.
 *
 * The website files never leave this browser: they are read and checked here. Only the
 * release evidence comes from the launcher, which retrieves it through this
 * installation's publishing cell (records Holochain has validated). Each property is
 * reported separately; there is no badge and no trust or safety score. Properties OpenWeb
 * Studio cannot check yet are shown as "Not checked", never as verified.
 */
import { useState, type ReactNode } from "react";
import {
  ACTION_HASH_B64,
  AGENT_KEY_B64,
  CONCLUSION_TEXT,
  LIMITS_TEXT,
  PROPERTY_TEXT,
  REASON_TEXT,
  evaluate,
  readWebsiteZip,
  verifyWebsiteFiles,
  type PropertyStatus,
  type ReleaseEvidence,
  type VerificationReport,
} from "../../../shared/release-verify";
import { Button, Dialog, Field, Notice, StatusPill } from "../ui/primitives";
import { publishingStatus, releaseEvidence } from "./api";

const STATUS: Readonly<Record<PropertyStatus, { label: string; tone: "success" | "warning" | "danger" | "neutral" }>> = {
  verified: { label: "Confirmed", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  "not-established": { label: "Not established", tone: "warning" },
  "not-checked": { label: "Not checked", tone: "neutral" },
  "not-implemented": { label: "Not checked", tone: "neutral" },
};

const MAX_ZIP = 9 * 1024 * 1024;

export function VerifyDialog({ open, onClose }: { open: boolean; onClose: () => void }): ReactNode {
  const [release, setRelease] = useState("");
  const [site, setSite] = useState("");
  const [publisher, setPublisher] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<{ report: VerificationReport; evidence: ReleaseEvidence } | null>(null);

  const releaseOk = ACTION_HASH_B64.test(release);
  const siteOk = site === "" || ACTION_HASH_B64.test(site);
  const publisherOk = publisher === "" || AGENT_KEY_B64.test(publisher);
  const ready = releaseOk && siteOk && publisherOk && file !== null && !busy;

  const run = async (): Promise<void> => {
    if (!ready || file === null) return;
    setBusy(true);
    setProblem(null);
    setResult(null);
    try {
      if (file.size > MAX_ZIP) return setProblem("This file is larger than the verifier accepts.");
      const z = await readWebsiteZip(new Uint8Array(await file.arrayBuffer()));
      if (!z.ok) return setProblem("This is not a valid website files ZIP (a -website.zip exported by OpenWeb Studio).");
      const files = await verifyWebsiteFiles(z.files);
      const st = await publishingStatus();
      if (!st.ok || st.value.publishingDna === null) return setProblem(st.ok ? "Publishing is not available, so the release cannot be retrieved. The files were not checked against any release." : st.error.message);
      const ev = await releaseEvidence(release);
      if (!ev.ok) {
        return setProblem(ev.error.code === "NOT_FOUND" ? "This release could not be found on the publishing network from this computer. It may not have reached this computer yet, or it does not exist." : ev.error.message);
      }
      const report = evaluate({ publishingDna: st.value.publishingDna, release, ...(site !== "" ? { site } : {}), ...(publisher !== "" ? { publisher } : {}) }, files, ev.value);
      setResult({ report, evidence: ev.value });
    } finally {
      setBusy(false);
    }
  };

  const downloadEvidence = (): void => {
    if (result === null) return;
    const blob = new Blob([JSON.stringify(result.evidence, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "openweb-release-evidence.json";
    a.rel = "noopener";
    document.body.append(a);
    a.click();
    a.remove();
  };

  const footer = (
    <>
      <Button variant="secondary" onClick={onClose} data-testid="verify-close">
        Close
      </Button>
      {result !== null ? (
        <Button variant="secondary" onClick={downloadEvidence} data-testid="verify-download-evidence">
          Download evidence
        </Button>
      ) : null}
      <Button variant="primary" aria-disabled={ready ? undefined : "true"} onClick={() => void run()} data-testid="verify-run">
        {busy ? "Checking…" : "Check files"}
      </Button>
    </>
  );

  return (
    <Dialog open={open} wide title="Verify website files" onClose={onClose} footer={footer}>
      <div data-testid="verify-dialog">
        <p>Check whether website files you received match a release recorded on the publishing network. The files stay on this computer.</p>
        <Field label="Release" hint="The release identifier you were given (starts with uhCkk)." error={release !== "" && !releaseOk ? "This is not a release identifier." : null}>
          {({ id, describedBy, invalid }) => <input id={id} className="ow-input ow-mono" value={release} aria-describedby={describedBy} aria-invalid={invalid} onChange={(e) => setRelease(e.target.value.trim())} data-testid="verify-release" />}
        </Field>
        <Field label="Expected public website (optional)" hint="If you know which public website these files should belong to." error={!siteOk ? "This is not a public website identifier." : null}>
          {({ id, describedBy, invalid }) => <input id={id} className="ow-input ow-mono" value={site} aria-describedby={describedBy} aria-invalid={invalid} onChange={(e) => setSite(e.target.value.trim())} data-testid="verify-site" />}
        </Field>
        <Field label="Expected publisher key (optional)" hint="If you know the publisher's key (starts with uhCAk). It identifies a key, not a person or organisation." error={!publisherOk ? "This is not a publisher key." : null}>
          {({ id, describedBy, invalid }) => <input id={id} className="ow-input ow-mono" value={publisher} aria-describedby={describedBy} aria-invalid={invalid} onChange={(e) => setPublisher(e.target.value.trim())} data-testid="verify-publisher" />}
        </Field>
        <Field label="Website files (-website.zip)">
          {({ id, describedBy }) => <input id={id} type="file" accept=".zip,application/zip" aria-describedby={describedBy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="verify-file" />}
        </Field>
        {problem !== null ? (
          <Notice tone="warning" title="Not verified.">
            {problem}
          </Notice>
        ) : null}
        {result !== null ? <Report report={result.report} /> : null}
      </div>
    </Dialog>
  );
}

/** Pill text that cannot be misread (e.g. "Confirmed" next to "Conflicting histories"). */
function pill(p: VerificationReport["properties"][number]): { label: string; tone: "success" | "warning" | "danger" | "neutral" } {
  if (p.id === "conflicting-histories") {
    if (p.status === "verified") return { label: "None observed", tone: "success" };
    if (p.status === "failed") return { label: "Conflict observed", tone: "danger" };
  }
  if (p.id === "release-currency" && p.status === "verified") {
    return p.reason === "HISTORICAL" ? { label: "Older release", tone: "warning" } : { label: "Latest known", tone: "success" };
  }
  return STATUS[p.status];
}

function Report({ report }: { report: VerificationReport }): ReactNode {
  // An authorised but OLDER release is a caution, not an unqualified success.
  const tone = report.conclusion === "files-match-authorised-release" ? (report.newerKnown.length > 0 ? "warning" : "success") : report.conclusion === "files-do-not-match" || report.conclusion === "release-not-authorised" ? "danger" : "warning";
  const checked = report.properties.filter((p) => p.status !== "not-implemented");
  const future = report.properties.filter((p) => p.status === "not-implemented");
  return (
    <section data-testid="verify-report" data-conclusion={report.conclusion} aria-live="polite">
      <Notice tone={tone} title={CONCLUSION_TEXT[report.conclusion]}>
        {report.newerKnown.length > 0 ? "A newer release of this website exists: these files are from an older release." : "Each check below is separate."}
      </Notice>
      <ul className="ow-verify__list">
        {checked.map((p) => (
          <li key={p.id} data-testid={`verify-prop-${p.id}`} data-status={p.status} data-reason={p.reason}>
            <StatusPill tone={pill(p).tone}>{pill(p).label}</StatusPill> <strong>{PROPERTY_TEXT[p.id]}.</strong> {REASON_TEXT[p.reason]}
          </li>
        ))}
      </ul>
      {report.fileIssues.length > 0 ? (
        <details open>
          <summary>File problems ({report.fileIssues.length})</summary>
          <ul data-testid="verify-file-issues">
            {report.fileIssues.slice(0, 50).map((i, k) => (
              <li key={k}>
                {i.code.replaceAll("_", " ").toLowerCase()}
                {i.path !== undefined ? <> — <span className="ow-mono">{i.path}</span></> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <h3 className="ow-publish__h3">Not checked by OpenWeb Studio</h3>
      <ul className="ow-verify__list">
        {future.map((p) => (
          <li key={p.id} data-testid={`verify-prop-${p.id}`} data-status={p.status}>
            <StatusPill tone="neutral">Not checked</StatusPill> {PROPERTY_TEXT[p.id]}
          </li>
        ))}
      </ul>
      {LIMITS_TEXT.map((l) => (
        <p key={l} className="ow-muted">
          {l}
        </p>
      ))}
    </section>
  );
}
