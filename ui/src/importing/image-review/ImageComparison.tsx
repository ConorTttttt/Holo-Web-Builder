/**
 * IMP-1B: side-by-side comparison of an oversized original and ONE optimiser proposal. Both
 * pictures are shown from same-origin Blob URLs of the validated, quarantined bytes (never a
 * source URL or markup), revoked on change, close and unmount. Approval stays disabled until both
 * pictures have actually loaded in this browser at the reported size.
 */
import { useEffect, useId, useState, type ReactNode } from "react";
import { Button } from "../../ui/primitives";
import type { StagedProposal } from "../staged-candidate";
import { bytesText, dimensionText, formatText, proposalTitle } from "./labels";

type Mode = "fit" | "pixels";
const CHANGE = { unchanged: "Unchanged", changed: "Changed", resampled: "Recomputed (resized)", removed: "Removed", none: "None present" } as const;

/** One object URL per byte array; revoked when the bytes change or the component unmounts. */
export function useObjectUrl(bytes: Uint8Array | null, mime: string): string | null {
  const [entry, setEntry] = useState<{ bytes: Uint8Array; url: string } | null>(null);
  useEffect(() => {
    if (bytes === null || !/^image\/(?:png|webp)$/.test(mime)) {
      setEntry(null);
      return;
    }
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }));
    setEntry({ bytes, url });
    return () => URL.revokeObjectURL(url);
  }, [bytes, mime]);
  return entry !== null && entry.bytes === bytes ? entry.url : null;
}

function Picture({ title, bytes, mime, width, height, mode, onLoaded, testid }: { title: string; bytes: Uint8Array; mime: string; width: number; height: number; mode: Mode; onLoaded: (ok: boolean) => void; testid: string }): ReactNode {
  const url = useObjectUrl(bytes, mime);
  return (
    <figure className="ow-ir-figure">
      <figcaption>
        <strong>{title}</strong>
      </figcaption>
      {url === null ? (
        <p role="status">Preview not available.</p>
      ) : (
        <div className="ow-ir-viewport" tabIndex={0} role="region" aria-label={`${title} picture (scrollable)`}>
          <img
            src={url}
            alt={`${title} picture`}
            data-testid={testid}
            className={`ow-ir-image ow-ir-image--${mode}`}
            style={mode === "pixels" ? { width, height } : undefined}
            onLoad={(e) => onLoaded(e.currentTarget.naturalWidth === width && e.currentTarget.naturalHeight === height)}
            onError={() => onLoaded(false)}
          />
        </div>
      )}
    </figure>
  );
}

export function ImageComparison({ proposal, disabled, approveLabel, onApprove }: { proposal: StagedProposal; disabled: boolean; approveLabel: string; onApprove: () => void }): ReactNode {
  const id = useId();
  const [mode, setMode] = useState<Mode>("fit");
  const [loaded, setLoaded] = useState({ before: false, after: false });
  const p = proposal.report;
  useEffect(() => setLoaded({ before: false, after: false }), [proposal.proposalId]);
  const canApprove = !disabled && loaded.before && loaded.after && p.proposed.bytes <= 1024 * 1024;
  return (
    <section aria-labelledby={`${id}-t`} className="ow-ir-comparison" data-testid="iw-ir-comparison">
      <h5 id={`${id}-t`}>{proposalTitle(p)}</h5>
      <p>
        {p.pixelEqualityVerified
          ? "Every pixel (red, green, blue and transparency, including hidden colour under transparent areas) was decoded and checked identical in the protected area. Embedded colour profiles and other file information are removed, so colours can still look slightly different in some apps."
          : "Pixels were not checked identical: this version changes the picture."}
      </p>
      <fieldset className="ow-import__group">
        <legend>Comparison view</legend>
        {(["fit", "pixels"] as const).map((m) => (
          <label key={m} className="ow-import__choice">
            <input type="radio" name={`${id}-mode`} checked={mode === m} onChange={() => setMode(m)} data-testid={`iw-ir-view-${m}`} />
            {m === "fit" ? "Fit to the view" : "Actual size (one CSS pixel per picture pixel)"}
          </label>
        ))}
        <p className="ow-muted">The size on the finished website is not measured here: placeholders are not part of the generated website.</p>
      </fieldset>
      <div className="ow-ir-pair">
        <Picture title="Original" bytes={proposal.original} mime={`image/${p.original.format}`} width={p.original.width} height={p.original.height} mode={mode} onLoaded={(ok) => setLoaded((s) => ({ ...s, before: ok }))} testid="iw-ir-before" />
        <Picture title="Proposed" bytes={proposal.candidate} mime={`image/${p.proposed.format}`} width={p.proposed.width} height={p.proposed.height} mode={mode} onLoaded={(ok) => setLoaded((s) => ({ ...s, after: ok }))} testid="iw-ir-after" />
      </div>
      <table className="ow-ir-table" data-testid="iw-ir-metrics">
        <caption>Original and proposed picture</caption>
        <thead>
          <tr>
            <th scope="col">Property</th>
            <th scope="col">Original</th>
            <th scope="col">Proposed</th>
          </tr>
        </thead>
        <tbody>
          <tr><th scope="row">Format</th><td>{formatText(p.original.format)}</td><td>{formatText(p.proposed.format)}</td></tr>
          <tr><th scope="row">Dimensions</th><td>{dimensionText(p.original)}</td><td>{dimensionText(p.proposed)}</td></tr>
          <tr><th scope="row">Size</th><td>{bytesText(p.original.bytes)}</td><td>{bytesText(p.proposed.bytes)}</td></tr>
          <tr><th scope="row">Transparency</th><td>{p.original.transparency === "opaque" ? "None" : "Yes"}</td><td>{p.proposed.transparency === "opaque" ? "None" : "Yes"}</td></tr>
          <tr><th scope="row">Colour profile</th><td>{p.original.colourProfile ? "Present" : "None"}</td><td>{p.proposed.colourProfile ? "Present" : "None"}</td></tr>
          <tr><th scope="row">Other file information</th><td>{p.original.metadata ? "Present" : "None"}</td><td>{p.proposed.metadata ? "Present" : "None"}</td></tr>
          <tr><th scope="row">Animation</th><td>None</td><td>None</td></tr>
        </tbody>
      </table>
      <dl className="ow-ir-metrics">
        <dt>Size reduction</dt><dd>{p.reductionPercent.toFixed(2)} %</dd>
        <dt>Pixels identical</dt><dd>{p.pixelEqualityVerified ? "Yes (checked)" : "No"}</dd>
        <dt>Transparency</dt><dd>{CHANGE[p.transparencyChange]}</dd>
        <dt>Colour profile</dt><dd>{CHANGE[p.colourProfileChange]}</dd>
        <dt>Other file information</dt><dd>{CHANGE[p.metadataChange]}</dd>
        <dt>Animation</dt><dd>{CHANGE[p.animationChange]}</dd>
        <dt>Resized</dt><dd>{p.resized ? "Yes" : "No"}</dd>
      </dl>
      {!canApprove && !disabled ? <p className="ow-muted">Both pictures must open in this browser before you can use the proposed one.</p> : null}
      <Button variant="primary" aria-disabled={canApprove ? undefined : "true"} onClick={() => canApprove && onApprove()} data-testid="iw-ir-approve">
        {approveLabel}
      </Button>
    </section>
  );
}
