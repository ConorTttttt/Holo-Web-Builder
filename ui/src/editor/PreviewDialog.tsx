/**
 * Website preview (Milestone 4). Shows the GENERATED website (the same
 * index.html and styles.css the export produces; only the stylesheet link and
 * image paths are inlined, see previewDocument) in an isolated frame:
 * - `sandbox=""`: an opaque origin with no scripts, no forms, no popups, no
 *   top-level navigation and no access to this application, its storage or
 *   its session;
 * - the frame inherits the app's Content Security Policy, so the website cannot
 *   load anything from the network either.
 * Widths are applied to the frame itself, so the website's own responsive CSS
 * reacts to the real width (not a simulated one).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { previewDocument, type StaticSite } from "../export/static-site";
import { Button, Dialog, Icon, Notice } from "../ui/primitives";

export const PREVIEW_WIDTHS = [
  { id: "desktop", name: "Desktop", width: 1280, icon: "desktop" },
  { id: "tablet", name: "Tablet", width: 768, icon: "tablet" },
  { id: "mobile", name: "Mobile", width: 375, icon: "mobile" },
] as const;
type WidthId = (typeof PREVIEW_WIDTHS)[number]["id"];

export function PreviewDialog({ open, onClose, build }: { open: boolean; onClose: () => void; build: () => Promise<{ ok: true; site: StaticSite } | { ok: false; message: string }> }): ReactNode {
  const [state, setState] = useState<{ phase: "working" } | { phase: "error"; message: string } | { phase: "ready"; doc: string; site: StaticSite }>({ phase: "working" });
  const [width, setWidth] = useState<WidthId>("desktop");
  // Generated once per opening, from the content at that moment.
  const buildRef = useRef(build);
  buildRef.current = build;
  useEffect(() => {
    if (!open) return;
    let live = true;
    setState({ phase: "working" });
    void buildRef.current().then((r) => {
      if (live) setState(r.ok ? { phase: "ready", doc: previewDocument(r.site), site: r.site } : { phase: "error", message: r.message });
    });
    return () => {
      live = false;
    };
  }, [open]);
  const w = PREVIEW_WIDTHS.find((x) => x.id === width)!;
  return (
    <Dialog
      open={open}
      full
      title="Preview website"
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose} data-testid="preview-close">
          Close preview
        </Button>
      }
    >
      <p className="ow-muted" data-testid="preview-status">
        This is the website generated from your current edits, exactly as it would be exported. Previewing does not save, export or publish anything.
      </p>
      <div className="ow-segmented" role="group" aria-label="Preview width">
        {PREVIEW_WIDTHS.map((d) => (
          <button key={d.id} type="button" className="ow-btn ow-btn--ghost ow-btn--sm" aria-pressed={width === d.id} data-testid={`preview-width-${d.id}`} onClick={() => setWidth(d.id)}>
            <Icon name={d.icon} />
            {d.name} ({d.width} px)
          </button>
        ))}
      </div>
      {state.phase === "working" ? (
        <p role="status" className="ow-muted">
          Generating the website…
        </p>
      ) : state.phase === "error" ? (
        <Notice tone="danger" title="The preview could not be generated.">
          {state.message}
        </Notice>
      ) : (
        <>
          {state.site.omittedPlaceholders > 0 || state.site.imagesWithoutDescription > 0 ? (
            <Notice tone="info">
              {state.site.omittedPlaceholders > 0 ? `${state.site.omittedPlaceholders === 1 ? "One image element has" : `${state.site.omittedPlaceholders} image elements have`} no picture yet and ${state.site.omittedPlaceholders === 1 ? "is" : "are"} left out of the website. ` : ""}
              {state.site.imagesWithoutDescription > 0 ? `${state.site.imagesWithoutDescription === 1 ? "One image has" : `${state.site.imagesWithoutDescription} images have`} no description for people who cannot see ${state.site.imagesWithoutDescription === 1 ? "it" : "them"}. Add one in the image's properties.` : ""}
            </Notice>
          ) : null}
          <div className="ow-preview" data-testid="preview-stage">
            <iframe
              title={`Website preview, ${w.name} width`}
              className="ow-preview__frame"
              data-testid="preview-frame"
              sandbox=""
              referrerPolicy="no-referrer"
              srcDoc={state.doc}
              style={{ width: `${w.width}px` }}
            />
          </div>
          <p className="ow-muted ow-preview__note">Links to other websites do not open inside the preview.</p>
        </>
      )}
    </Dialog>
  );
}
