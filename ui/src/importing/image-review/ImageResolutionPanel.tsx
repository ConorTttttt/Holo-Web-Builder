/**
 * IMP-1B: resolve images in an import review. A PROJECTION of the staged-candidate controller's
 * view: every action calls the controller, which validates and commits (or refuses) on its own.
 *
 * - Editable placeholders (one card per resource): reason, sections, original size and ratio,
 *   state and how many components share it; choose a local PNG/JPEG/WebP/GIF for ONE component
 *   (default) or, after an explicit confirmation naming the count, for every placeholder of the
 *   same resource. Oversized pictures: ask the protected area for smaller LOSSLESS versions first;
 *   resizing or lossy quality are separate explicit requests. Nothing is chosen automatically.
 * - Other image limitations and decorative notices (SVG, CSS backgrounds, icon fonts) are listed
 *   separately and have no replacement action.
 * Text only (React interpolation); no source URL, path, markup or CSS is ever rendered.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button, Field } from "../../ui/primitives";
import { partitionImageDiagnostics, type UnresolvedImage } from "../../../../shared/unresolved-images";
import { OPT, type Mode } from "../../../../shared/optimise-protocol";
import { targetSet, type ReplacementTarget, type StagedProposal, type StageView } from "../staged-candidate";
import { ImageComparison } from "./ImageComparison";
import { dimensionText, orderProposals, placeholderRefs, ratioText, REASON_TEXT, STATE_TEXT } from "./labels";
import "./image-review.css";

export interface ImageActions {
  replaceLocal: (target: ReplacementTarget, file: File) => Promise<boolean>;
  propose: (target: ReplacementTarget, modes: readonly Mode[], options: { maxSide: number | null; quality: number | null }) => Promise<boolean>;
  approve: (proposal: StagedProposal, target: ReplacementTarget) => Promise<boolean>;
  cancel: () => void;
}
const ERROR_TEXT: Record<string, string> = {
  IMAGE_REJECTED: "That file is not a usable picture (PNG, JPEG, WebP or GIF up to 1 MiB that opens correctly). Nothing was changed.",
  INVALID_PROPOSAL: "No usable smaller version could be made. Nothing was changed.",
  STALE_PROPOSAL: "This proposal belongs to an earlier version of the review. Ask for it again.",
  TARGET_SET_CHANGED: "The pictures to replace changed. Check the choice and try again.",
  STALE_OR_CANCELLED: "Cancelled. Nothing was changed.",
};
const errorText = (code: string | null) => (code === null ? "" : ERROR_TEXT[code] ?? "The change could not be made. Nothing was changed.");

function Details({ item }: { item: UnresolvedImage }): ReactNode {
  return (
    <dl className="ow-ir-metrics">
      <dt>Why</dt>
      <dd>{REASON_TEXT[item.reason]}</dd>
      <dt>Original size</dt>
      <dd>{dimensionText(item.originalDimensions)}</dd>
      <dt>Intended shape</dt>
      <dd>{ratioText(item.intendedAspectRatio)}</dd>
      <dt>State</dt>
      <dd>{STATE_TEXT[item.placeholderState]}</dd>
      <dt>Used in</dt>
      <dd>
        <ul>
          {item.componentRefs.map((r) => (
            <li key={r.sourceRef}>
              {r.sectionLabel} · {STATE_TEXT[r.state]}
            </li>
          ))}
        </ul>
      </dd>
      {item.sharedReferenceCount > 1 ? (
        <>
          <dt>Shared</dt>
          <dd>The same picture is used by {item.sharedReferenceCount} parts of the page</dd>
        </>
      ) : null}
    </dl>
  );
}

function EditableCard({ item, view, busy, actions, index }: { item: UnresolvedImage; view: StageView; busy: boolean; actions: ImageActions; index: number }): ReactNode {
  const id = useId();
  const refs = placeholderRefs(item);
  const [selected, setSelected] = useState(refs[0]?.componentId ?? "");
  const [all, setAll] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [maxSide, setMaxSide] = useState("");
  const [quality, setQuality] = useState("");
  const revision = view.candidate.revision;
  const current = targetSet(view.candidate, item.resourceId);
  const target: ReplacementTarget = { revision, resourceId: item.resourceId, componentId: selected, ...(all ? { group: current } : {}) };
  const proposals = orderProposals(view.proposals.filter((p) => p.resourceId === item.resourceId && p.revision === revision && p.targetIds.join() === (all ? current : [selected]).join()));
  const proposal = proposals.find((p) => p.proposalId === chosen) ?? null;
  const oversized = (item.supportedActions as readonly string[]).includes("optimise_oversized");
  const side = maxSide === "" ? null : Number(maxSide);
  const q = quality === "" ? null : Number(quality);
  const modifiedValid = (side !== null || q !== null) && (side === null || (Number.isInteger(side) && side >= 1 && side <= OPT.maxSide)) && (q === null || (Number.isInteger(q) && q >= 1 && q <= OPT.qualityMax));
  if (refs.length === 0) return null;
  return (
    <article className="ow-ir-card" aria-labelledby={`${id}-t`} data-testid={`iw-ir-card-${index}`} data-resource={item.resourceId}>
      <h5 id={`${id}-t`}>{item.altOrLabel}</h5>
      <Details item={item} />
      <fieldset className="ow-import__group" disabled={busy}>
        <legend>Which placeholder?</legend>
        {refs.length > 1 ? (
          <Field label="Placeholder">
            {({ id: f }) => (
              <select id={f} className="ow-input" value={selected} data-testid={`iw-ir-target-${index}`} onChange={(e) => { setSelected(e.target.value); setAll(false); setChosen(null); }}>
                {refs.map((r, i) => (
                  <option key={r.componentId!} value={r.componentId!}>
                    {r.sectionLabel} (placeholder {i + 1})
                  </option>
                ))}
              </select>
            )}
          </Field>
        ) : null}
        {current.length > 1 ? (
          <label className="ow-import__choice">
            <input type="checkbox" checked={all} data-testid={`iw-ir-all-${index}`} onChange={(e) => { setAll(e.target.checked); setChosen(null); }} />
            <span>Use the new picture for all {current.length} placeholders of this picture (otherwise only the selected one changes)</span>
          </label>
        ) : null}
        <p className="ow-muted">{all ? `All ${current.length} placeholders will change.` : "Only one placeholder will change."}</p>
      </fieldset>
      <div className="ow-ir-actions">
        <Field label="Choose a picture from this computer" hint="PNG, JPEG, WebP or GIF, up to 1 MiB. It is checked before it is used. Its description and layout stay the same.">
          {({ id: f, describedBy }) => (
            <input
              id={f}
              type="file"
              aria-describedby={describedBy}
              accept="image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif"
              disabled={busy}
              data-testid={`iw-ir-file-${index}`}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (file) void actions.replaceLocal(target, file);
              }}
            />
          )}
        </Field>
      </div>
      {oversized ? (
        <section aria-label="Smaller versions" className="ow-ir-actions">
          <p>This picture is too large for a website image. You can ask for a smaller copy made on this computer, in the protected area. The original file is not changed.</p>
          <Button variant="secondary" disabled={busy} onClick={() => void actions.propose(target, ["png-lossless", "webp-lossless"], { maxSide: null, quality: null })} data-testid={`iw-ir-lossless-${index}`}>
            Find smaller lossless versions
          </Button>
          <details className="ow-ir-modified">
            <summary>Other options that change the picture</summary>
            <p>Resizing makes the picture smaller in pixels. Lossy quality removes detail. Use them only if no lossless version fits.</p>
            <Field label="Longest side in pixels" hint="Leave empty to keep the size.">
              {({ id: f, describedBy }) => <input id={f} aria-describedby={describedBy} className="ow-input" type="number" min={1} max={OPT.maxSide} step={1} value={maxSide} disabled={busy} onChange={(e) => setMaxSide(e.target.value)} data-testid={`iw-ir-maxside-${index}`} />}
            </Field>
            <Field label={`Lossy WebP quality (1–${OPT.qualityMax})`} hint="Leave empty for lossless.">
              {({ id: f, describedBy }) => <input id={f} aria-describedby={describedBy} className="ow-input" type="number" min={1} max={OPT.qualityMax} step={1} value={quality} disabled={busy} onChange={(e) => setQuality(e.target.value)} data-testid={`iw-ir-quality-${index}`} />}
            </Field>
            <Button variant="secondary" disabled={busy || !modifiedValid} onClick={() => void actions.propose(target, q === null ? ["png-lossless", "webp-lossless"] : ["webp-lossy"], { maxSide: side, quality: q })} data-testid={`iw-ir-modified-${index}`}>
              Find changed versions
            </Button>
          </details>
          {proposals.length > 0 ? (
            <fieldset className="ow-import__group" disabled={busy}>
              <legend>Choose a version to compare</legend>
              {proposals.map((p, i) => (
                <label key={p.proposalId} className="ow-import__choice">
                  <input type="radio" name={`${id}-p`} checked={chosen === p.proposalId} onChange={() => setChosen(p.proposalId)} data-testid={`iw-ir-proposal-${index}-${i}`} />
                  <span>
                    {p.report.mode === "png-lossless" ? "PNG" : "WebP"}
                    {p.report.mode === "webp-lossy" ? ", lossy" : ", lossless"}
                    {p.report.resized ? `, resized to ${p.report.proposed.width} × ${p.report.proposed.height}` : ""} — {p.report.proposed.bytes.toLocaleString("en-GB")} bytes ({p.report.reductionPercent.toFixed(2)} % smaller)
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {proposal !== null ? (
            <ImageComparison
              key={proposal.proposalId}
              proposal={proposal}
              disabled={busy}
              approveLabel={all ? `Use this version for all ${current.length} placeholders` : "Use this version for the selected placeholder"}
              onApprove={() => void actions.approve(proposal, target)}
            />
          ) : null}
        </section>
      ) : null}
    </article>
  );
}

export function ImageResolutionPanel({ view, actions }: { view: StageView; actions: ImageActions }): ReactNode {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const last = useRef(view.candidate.revision);
  const busy = view.phase !== "review";
  useEffect(() => {
    if (last.current !== view.candidate.revision) {
      last.current = view.candidate.revision;
      heading.current?.focus(); // after a committed change, focus returns to the section heading
    }
  }, [view.candidate.revision]);
  const { editableMissing, otherImageLimitations, decorative } = partitionImageDiagnostics(view.candidate.unresolved);
  const placeholders = editableMissing.reduce((n, r) => n + placeholderRefs(r).length, 0);
  const status = view.phase === "rebuilding" ? "Checking the picture and updating the preview…" : view.lastError !== null ? errorText(view.lastError) : `${placeholders} image placeholder${placeholders === 1 ? "" : "s"} to fill; ${decorative.length} decorative notice${decorative.length === 1 ? "" : "s"}.`;
  if (editableMissing.length + otherImageLimitations.length + decorative.length === 0) return null;
  return (
    <section className="ow-ir" aria-labelledby={`${id}-h`} data-testid="iw-image-review" data-revision={view.candidate.revision}>
      <h3 ref={heading} tabIndex={-1} id={`${id}-h`}>
        Images
      </h3>
      <p role="status" aria-live="polite" data-testid="iw-ir-status">
        {status}
      </p>
      {view.phase === "rebuilding" ? (
        <Button variant="secondary" onClick={actions.cancel} data-testid="iw-ir-cancel">
          Cancel
        </Button>
      ) : null}
      {editableMissing.length > 0 ? (
        <section aria-labelledby={`${id}-e`} data-testid="iw-ir-editable">
          <h4 id={`${id}-e`}>Pictures you can choose now</h4>
          <p className="ow-muted">Choosing a picture here changes only this review. Nothing is saved until you create the website. You can also leave placeholders and fill them in the editor later.</p>
          {editableMissing.map((item, i) => (
            <EditableCard key={`${view.candidate.revision}:${item.resourceId}`} item={item} view={view} busy={busy} actions={actions} index={i} />
          ))}
        </section>
      ) : null}
      {otherImageLimitations.length > 0 ? (
        <section aria-labelledby={`${id}-o`} data-testid="iw-ir-other">
          <h4 id={`${id}-o`}>Other picture limitations</h4>
          {otherImageLimitations.map((item) => (
            <article key={item.resourceId} className="ow-ir-card">
              <h5>{item.altOrLabel}</h5>
              <Details item={item} />
            </article>
          ))}
        </section>
      ) : null}
      {decorative.length > 0 ? (
        <section aria-labelledby={`${id}-d`} data-testid="iw-ir-decorative">
          <h4 id={`${id}-d`}>Decoration that is not included</h4>
          <p className="ow-muted">Vector graphics, background pictures, gradients and icon-font icons cannot be part of the editable page. They are not missing photos and have no placeholder.</p>
          <ul>
            {decorative.map((item) => (
              <li key={item.resourceId} data-testid="iw-ir-decorative-item" data-reason={item.reason}>
                {REASON_TEXT[item.reason]} — {item.componentRefs.length === 1 ? item.componentRefs[0]!.sectionLabel : `${item.componentRefs.length} places`}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}
