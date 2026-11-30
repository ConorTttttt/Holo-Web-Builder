/**
 * Right panel: properties and styling of the selected element. Every value is
 * checked against the project schema before it reaches GrapesJS.
 */
import type { Component, Editor } from "grapesjs";
import { useEffect, useState, type ReactNode } from "react";
import { FONT_STACKS, LIMITS, TAGS } from "../project/schema";
import { checkLinkUrl, checkPlainText, checkStyleProperty } from "../project/values";
import { Button, Field, IconButton, Notice } from "../ui/primitives";
import { deleteSelected, getPlainText, hasInlineFormatting, labelOf, moveSelected, selectParent, setColumnCount, setHeadingLevel, setPlainText, typeOf, type OpResult } from "./operations";

type Say = (r: OpResult) => void;

/** Image actions supplied by the editor screen (storage stays outside the Inspector). */
export interface ImageControls {
  /** False when not connected to the local Holochain. */
  enabled: boolean;
  reason: string;
  choose: (c: Component, file: File) => Promise<void>;
  remove: (c: Component) => void;
  /** True when the image's bytes are available in this editor. */
  available: (sha: string) => boolean;
}

export function Inspector({ editor, selected, onResult, images }: { editor: Editor | null; selected: Component | undefined; version: number; onResult: Say; images?: ImageControls }): ReactNode {
  if (editor === null) return null;
  if (selected === undefined || selected === editor.getWrapper()) {
    return (
      <div className="ow-inspector">
        <p className="ow-panel__hint">Select an element on the page or in the Layers list to edit its content and style.</p>
      </div>
    );
  }
  const t = typeOf(selected);
  return (
    <div className="ow-inspector" data-testid="inspector">
      <div className="ow-inspector__head">
        <h3 data-testid="selected-label">{labelOf(selected)}</h3>
        <div className="ow-inspector__actions">
          <IconButton icon="up" label="Move up (Alt+Up)" onClick={() => onResult(moveSelected(editor, -1))} />
          <IconButton icon="down" label="Move down (Alt+Down)" onClick={() => onResult(moveSelected(editor, 1))} />
          <IconButton icon="layers" label="Select parent element" onClick={() => onResult(selectParent(editor))} />
          <IconButton icon="trash" label="Delete (Delete key)" onClick={() => onResult(deleteSelected(editor))} disabled={t === "ow-column"} />
        </div>
      </div>
      <ContentSection key={`c-${selected.cid}`} c={selected} onResult={onResult} images={images} />
      <StyleSection key={`s-${selected.cid}`} c={selected} onResult={onResult} />
    </div>
  );
}

function ContentSection({ c, onResult, images }: { c: Component; onResult: Say; images: ImageControls | undefined }): ReactNode {
  const t = typeOf(c);
  const [text, setText] = useState(() => getPlainText(c));
  const [href, setHref] = useState(() => String(c.getAttributes()["href"] ?? "#"));
  const [hrefError, setHrefError] = useState<string | null>(null);
  const [alt, setAlt] = useState(() => String(c.getAttributes()["aria-label"] ?? ""));
  // Keep the field in sync with in-canvas editing.
  useEffect(() => {
    const sync = (): void => setText(getPlainText(c));
    c.on("change:components", sync);
    return () => {
      c.off("change:components", sync);
    };
  }, [c]);

  const isText = t === "ow-heading" || t === "ow-paragraph" || t === "ow-button";
  if (!isText && t !== "ow-image" && t !== "ow-columns") return null;
  return (
    <section className="ow-inspector__section" aria-label="Content">
      <h4>Content</h4>
      {isText ? (
        <Field label={t === "ow-button" ? "Button text" : "Text"} hint={hasInlineFormatting(c) ? "Applying replaces bold/italic formatting. Or double-click the text on the page to edit it in place." : "Or double-click the text on the page to edit it in place."}>
          {({ id, describedBy }) => (
            <textarea
              id={id}
              className="ow-textarea"
              aria-describedby={describedBy}
              data-testid="text-input"
              value={text}
              maxLength={LIMITS.maxTextLength}
              rows={t === "ow-paragraph" ? 4 : 2}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => {
                if (text !== getPlainText(c) && checkPlainText(text, LIMITS.maxTextLength)) {
                  setPlainText(c, text);
                  onResult({ ok: true, message: "Text updated." });
                }
              }}
            />
          )}
        </Field>
      ) : null}
      {t === "ow-heading" ? (
        <Field label="Heading level" hint="Use one level 1 heading per page.">
          {({ id, describedBy }) => (
            <select id={id} className="ow-select" aria-describedby={describedBy} value={String(c.get("tagName"))} onChange={(e) => {
              setHeadingLevel(c, e.target.value);
              onResult({ ok: true, message: `Heading level ${e.target.value.slice(1)}.` });
            }}>
              {TAGS["ow-heading"].map((h) => (
                <option key={h} value={h}>
                  Level {h.slice(1)}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : null}
      {t === "ow-button" ? (
        <Field label="Link destination" hint="https://…, http://…, mailto:…, tel:… or #section-id" error={hrefError}>
          {({ id, describedBy, invalid }) => (
            <div className="ow-inline">
              <input id={id} className="ow-input" aria-describedby={describedBy} aria-invalid={invalid} data-testid="href-input" value={href} maxLength={LIMITS.maxUrlLength} onChange={(e) => setHref(e.target.value)} onKeyDown={(e) => e.key === "Enter" && applyHref()} />
              <Button size="sm" onClick={applyHref} data-testid="href-apply">
                Apply
              </Button>
            </div>
          )}
        </Field>
      ) : null}
      {t === "ow-image" ? (
        <>
          <ImageFile c={c} images={images} />
          <Field label="Image description" hint="Describes the image for people using screen readers.">
            {({ id, describedBy }) => (
              <input id={id} className="ow-input" aria-describedby={describedBy} value={alt} maxLength={300} onChange={(e) => setAlt(e.target.value)} onBlur={() => {
                if (checkPlainText(alt, 300)) {
                  c.addAttributes({ "aria-label": alt.trim() || "Image placeholder" });
                  onResult({ ok: true, message: "Image description updated." });
                }
              }} />
            )}
          </Field>
        </>
      ) : null}
      {t === "ow-columns" ? (
        <Field label="Number of columns">
          {({ id }) => (
            <select id={id} className="ow-select" value={c.components().length} onChange={(e) => onResult(setColumnCount(c, Number(e.target.value)))}>
              {[2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n} columns
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : null}
    </section>
  );

  function applyHref(): void {
    const v = href.trim();
    const verdict = checkLinkUrl(v);
    if (!verdict.ok) {
      setHrefError("This address is not allowed. Use https://, http://, mailto:, tel: or #section-id.");
      onResult({ ok: false, message: "Link not changed: that address is not allowed." });
      return;
    }
    setHrefError(null);
    c.addAttributes({ href: v });
    onResult({ ok: true, message: "Link destination updated." });
  }
}

function StyleSection({ c, onResult }: { c: Component; onResult: Say }): ReactNode {
  const t = typeOf(c);
  const [style, setStyle] = useState<Record<string, string>>(() => ({ ...(c.getStyle() as Record<string, string>) }));
  const apply = (prop: string, value: string): boolean => {
    if (value === "") {
      const next = { ...(c.getStyle() as Record<string, string>) };
      delete next[prop];
      c.setStyle(next);
      setStyle(next);
      onResult({ ok: true, message: `${prop} cleared.` });
      return true;
    }
    if (!checkStyleProperty(prop, value)) {
      onResult({ ok: false, message: `That ${prop} value is not allowed.` });
      return false;
    }
    c.addStyle({ [prop]: value });
    setStyle({ ...(c.getStyle() as Record<string, string>) });
    onResult({ ok: true, message: `${prop} set to ${value}.` });
    return true;
  };
  const isText = t === "ow-heading" || t === "ow-paragraph" || t === "ow-button";
  const isBox = t === "ow-section" || t === "ow-container" || t === "ow-column" || t === "ow-columns";
  return (
    <>
      {isText ? (
        <section className="ow-inspector__section" aria-label="Typography">
          <h4>Typography</h4>
          <Field label="Font">
            {({ id }) => (
              <select id={id} className="ow-select" value={style["font-family"] ?? ""} onChange={(e) => apply("font-family", e.target.value)}>
                <option value="">Default</option>
                {Object.entries(FONT_STACKS).map(([name, v]) => (
                  <option key={name} value={v}>
                    {name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <div className="ow-grid-2">
            <TextStyle label="Size" prop="font-size" placeholder="16px" style={style} apply={apply} />
            <Field label="Weight">
              {({ id }) => (
                <select id={id} className="ow-select" value={style["font-weight"] ?? ""} onChange={(e) => apply("font-weight", e.target.value)}>
                  <option value="">Default</option>
                  <option value="400">Regular</option>
                  <option value="600">Semibold</option>
                  <option value="700">Bold</option>
                </select>
              )}
            </Field>
            <TextStyle label="Line height" prop="line-height" placeholder="1.5" style={style} apply={apply} />
            <TextStyle label="Letter spacing" prop="letter-spacing" placeholder="0px" style={style} apply={apply} />
          </div>
          <div className="ow-field">
            <span className="ow-field__label" id={`align-${c.cid}`}>
              Alignment
            </span>
            <div className="ow-segmented" role="group" aria-labelledby={`align-${c.cid}`}>
              {(["left", "center", "right", "justify"] as const).map((a) => (
                <button key={a} type="button" className="ow-btn ow-btn--ghost ow-btn--sm" aria-pressed={style["text-align"] === a} onClick={() => apply("text-align", style["text-align"] === a ? "" : a)}>
                  {a[0]?.toUpperCase() + a.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </section>
      ) : null}
      <section className="ow-inspector__section" aria-label="Colours">
        <h4>Colours</h4>
        {isText || t === "ow-image" ? <ColorStyle label="Text colour" prop="color" style={style} apply={apply} /> : null}
        {t !== "ow-divider" && t !== "ow-spacer" ? <ColorStyle label="Background colour" prop="background-color" style={style} apply={apply} /> : null}
        {t === "ow-divider" ? <ColorStyle label="Line colour" prop="border-top-color" style={style} apply={apply} /> : null}
      </section>
      <section className="ow-inspector__section" aria-label="Spacing and layout">
        <h4>Spacing and layout</h4>
        {t !== "ow-divider" ? (
          <fieldset className="ow-fieldset">
            <legend className="ow-field__label">Padding</legend>
            <div className="ow-grid-4">
              {(["top", "right", "bottom", "left"] as const).map((side) => (
                <TextStyle key={side} label={side[0]!.toUpperCase() + side.slice(1)} prop={`padding-${side}`} placeholder="0px" style={style} apply={apply} />
              ))}
            </div>
          </fieldset>
        ) : null}
        <div className="ow-grid-2">
          <TextStyle label="Space above" prop="margin-top" placeholder="0px" style={style} apply={apply} />
          <TextStyle label="Space below" prop="margin-bottom" placeholder="16px" style={style} apply={apply} />
          {isBox || t === "ow-image" || t === "ow-button" ? <TextStyle label="Width" prop="width" placeholder="auto" style={style} apply={apply} /> : null}
          {isBox ? <TextStyle label="Max width" prop="max-width" placeholder="960px" style={style} apply={apply} /> : null}
          {isBox || t === "ow-image" || t === "ow-spacer" ? <TextStyle label={t === "ow-spacer" ? "Height" : "Min height"} prop={t === "ow-spacer" ? "height" : "min-height"} placeholder="auto" style={style} apply={apply} /> : null}
          {t === "ow-columns" ? <TextStyle label="Gap" prop="gap" placeholder="24px" style={style} apply={apply} /> : null}
          {t !== "ow-divider" && t !== "ow-spacer" ? <TextStyle label="Corner radius" prop="border-radius" placeholder="0px" style={style} apply={apply} /> : null}
          {t === "ow-divider" ? <TextStyle label="Line thickness" prop="border-top-width" placeholder="1px" style={style} apply={apply} /> : null}
        </div>
        {t === "ow-columns" ? (
          <Field label="Vertical alignment">
            {({ id }) => (
              <select id={id} className="ow-select" value={style["align-items"] ?? ""} onChange={(e) => apply("align-items", e.target.value)}>
                <option value="">Stretch (default)</option>
                <option value="flex-start">Top</option>
                <option value="center">Middle</option>
                <option value="flex-end">Bottom</option>
              </select>
            )}
          </Field>
        ) : null}
      </section>
    </>
  );
}

function TextStyle({ label, prop, placeholder, style, apply }: { label: string; prop: string; placeholder: string; style: Record<string, string>; apply: (p: string, v: string) => boolean }): ReactNode {
  const [value, setValue] = useState(style[prop] ?? "");
  const [error, setError] = useState<string | null>(null);
  const commit = (): void => {
    const v = value.trim();
    if (v === (style[prop] ?? "")) return;
    if (apply(prop, v)) setError(null);
    else setError("Not allowed. Use a number with px, rem, em or %.");
  };
  return (
    <Field label={label} error={error}>
      {({ id, describedBy, invalid }) => (
        <input id={id} className="ow-input" data-testid={`style-${prop}`} aria-describedby={describedBy} aria-invalid={invalid} value={value} placeholder={placeholder} maxLength={LIMITS.maxStyleValueLength} onChange={(e) => setValue(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
      )}
    </Field>
  );
}

/** Colour field. When unset, the swatch shows the canvas default (not black). */
const DEFAULT_SWATCH: Record<string, string> = { color: "#1f2328", "background-color": "#ffffff", "border-top-color": "#d0d7de" };

function ColorStyle({ label, prop, style, apply }: { label: string; prop: string; style: Record<string, string>; apply: (p: string, v: string) => boolean }): ReactNode {
  const current = style[prop] ?? "";
  const hex = /^#[0-9a-fA-F]{6}$/.test(current) ? current : (DEFAULT_SWATCH[prop] ?? "#ffffff");
  return (
    <Field label={label}>
      {({ id }) => (
        <div className="ow-inline">
          <input id={id} type="color" className="ow-input ow-input--color" data-testid={`color-${prop}`} value={hex} onChange={(e) => apply(prop, e.target.value)} />
          <span className="ow-mono ow-muted">{current || "Default"}</span>
          {current ? (
            <Button size="sm" variant="ghost" onClick={() => apply(prop, "")} aria-label={`Clear ${label.toLowerCase()}`}>
              Clear
            </Button>
          ) : null}
        </div>
      )}
    </Field>
  );
}

/** Choose, replace or remove the image file of an ow-image. */
function ImageFile({ c, images }: { c: Component; images: ImageControls | undefined }): ReactNode {
  const [busy, setBusy] = useState(false);
  const sha = String(c.getAttributes()["data-asset"] ?? "");
  const enabled = images?.enabled === true && !busy;
  return (
    <>
      <Field label={sha === "" ? "Choose an image" : "Replace the image"} hint="PNG, JPEG, WebP or GIF, up to 1 MiB. Stored privately in your local Holochain; never fetched from the internet.">
        {({ id, describedBy }) => (
          <input
            id={id}
            type="file"
            className="ow-input"
            accept="image/png,image/jpeg,image/webp,image/gif"
            aria-describedby={describedBy}
            data-testid="image-file"
            disabled={!enabled}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file === undefined || images === undefined) return;
              setBusy(true);
              void images.choose(c, file).finally(() => setBusy(false));
            }}
          />
        )}
      </Field>
      {images?.enabled === true ? null : <p className="ow-panel__hint" data-testid="image-unavailable">{images?.reason ?? "Images are not available here."}</p>}
      {busy ? <p className="ow-panel__hint" role="status">Checking and storing the image…</p> : null}
      {sha !== "" ? (
        <div className="ow-inline">
          <span className="ow-muted" data-testid="image-state">
            {images?.available(sha) === true ? "Image stored in your local Holochain." : "Image not loaded in this window."}
          </span>
          <Button size="sm" variant="ghost" icon="trash" data-testid="image-remove" onClick={() => images?.remove(c)}>
            Remove image
          </Button>
        </div>
      ) : (
        <Notice tone="info">No image chosen yet. The box shows its description until you choose one.</Notice>
      )}
    </>
  );
}
