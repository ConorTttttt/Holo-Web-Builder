/**
 * OpenWeb Studio component types for GrapesJS, derived from project/schema.ts.
 *
 * Every type: fixed tag, `data-ow` marker, no scripts, no traits UI (the React
 * properties panel edits only allowlisted fields), drag/drop permitted only
 * where ALLOWED_CHILDREN allows it.
 */
import type { Component, Editor } from "grapesjs";
import { ALLOWED_CHILDREN, INLINE_TAGS, LABELS, TAGS, TEXT_TYPES, isContainerType, type OwType } from "../project/schema";
import { IMAGE_DECLARATIONS, siteBaseCss } from "../project/site-styles";

/**
 * IMP-1B renderer parity: a canvas-only resolver from a stored image digest to the verified
 * same-origin blob: URL and natural size held by the editor's AssetRegistry. Set by
 * bindCanvasImages(); never part of project data, never exported.
 */
export type CanvasImageResolver = (sha256: string) => { url: string; width: number; height: number } | undefined;
const resolvers = new WeakMap<Editor, CanvasImageResolver>();
const BLOB_URL = /^blob:http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]{36}$/;
const DIGEST = /^[0-9a-f]{64}$/;

function resolveImage(editor: Editor, model: Component): { url: string; width: number; height: number } | undefined {
  const sha = model.getAttributes()["data-asset"];
  if (typeof sha !== "string" || !DIGEST.test(sha)) return undefined;
  const r = resolvers.get(editor)?.(sha);
  return r !== undefined && BLOB_URL.test(r.url) && Number.isSafeInteger(r.width) && Number.isSafeInteger(r.height) && r.width > 0 && r.height > 0 ? r : undefined;
}

/**
 * Bind the canvas to an image resolver (the production AssetRegistry). A stored picture is then
 * drawn as a REAL <img> with the same class-free cascade as the v1 export (`.ow-image` rule:
 * IMAGE_DECLARATIONS, plus the natural width/height attributes v1 emits), in the same position of
 * the layout tree, with no wrapper. Placeholders (no stored picture) keep the editor-only <div>.
 * Selection and resize handles stay in GrapesJS's overlay, outside the page flow.
 */
export function bindCanvasImages(editor: Editor, resolver: CanvasImageResolver): () => void {
  resolvers.set(editor, resolver);
  refreshCanvasImages(editor);
  return () => {
    if (resolvers.get(editor) === resolver) resolvers.delete(editor);
  };
}
/** Re-render every ow-image (after the registry gained an image, a load or a replacement). */
export function refreshCanvasImages(editor: Editor): void {
  const wrapper = editor.getWrapper();
  if (wrapper === undefined) return;
  for (const c of wrapper.find('[data-ow="image"]')) (c.view as unknown as { owSyncImage?: () => void } | undefined)?.owSyncImage?.();
}

export const OW_TYPES = Object.keys(TAGS) as OwType[];

/** Can a component of type `child` live inside a component of type `parent`? */
export function canContain(parent: string, child: string): boolean {
  if (TEXT_TYPES.has(parent)) return child === "textnode" || INLINE_TAGS.has(child);
  return isContainerType(parent) && ALLOWED_CHILDREN[parent].has(child);
}

const typeOf = (c: Component | undefined): string => (c === undefined ? "" : (c.get("type") === "default" || c.get("type") === "") ? String(c.get("tagName")) : String(c.get("type")));

const dropRule = (src: Component, target: Component): boolean => canContain(typeOf(target), typeOf(src));

export function registerComponentTypes(editor: Editor): void {
  const dc = editor.Components;
  for (const type of OW_TYPES) {
    const tag = TAGS[type][type === "ow-heading" ? 1 : 0] ?? "div";
    const isText = TEXT_TYPES.has(type);
    const isContainer = isContainerType(type);
    const defaults: Record<string, unknown> = {
      tagName: tag,
      name: LABELS[type],
      attributes: { "data-ow": type.slice(3) },
      draggable: dropRule,
      droppable: isContainer ? dropRule : false,
      copyable: true,
      traits: [],
      script: "",
      resizable: false,
    };
    if (type === "ow-divider") defaults["void"] = true;
    if (type === "ow-image") defaults["attributes"] = { "data-ow": "image", role: "img", "aria-label": "Image placeholder" };
    if (type === "ow-button") defaults["attributes"] = { "data-ow": "button", href: "#" };
    dc.addType(type, {
      extend: isText ? "text" : "default",
      // Only recognise our own markers when HTML is parsed; we never import HTML.
      isComponent: (el: HTMLElement) => el?.getAttribute?.("data-ow") === type.slice(3) && TAGS[type].includes(el.tagName.toLowerCase()),
      model: { defaults },
      ...(type === "ow-image" ? { view: imageView(editor) } : {}),
    });
  }
  // The page body (wrapper) accepts only top-level types.
  editor.getWrapper()?.set({ droppable: dropRule, stylable: false });
}

/**
 * View of ow-image: the model (and so the project data) keeps tagName "div"; only the canvas
 * element becomes an <img> when a verified stored picture is available. Attributes written here
 * (src, width, height, alt) live on the canvas element only and are never read back.
 */
function imageView(editor: Editor): Record<string, unknown> {
  const base = editor.Components.getType("default")!.view.prototype as unknown as { updateAttributes: () => void };
  type View = { model: Component; el: HTMLElement; reset: () => void; listenTo: (m: Component, e: string, f: () => void) => void; owSyncImage: () => void };
  return {
    tagName(this: View): string {
      return resolveImage(editor, this.model) === undefined ? "div" : "img";
    },
    init(this: View): void {
      this.listenTo(this.model, "change:attributes", () => this.owSyncImage());
    },
    owSyncImage(this: View): void {
      const want = resolveImage(editor, this.model) === undefined ? "DIV" : "IMG";
      if (this.el.tagName !== want) this.reset(); // recreate the element with the right tag
      else (this as unknown as { updateAttributes: () => void }).updateAttributes();
    },
    updateAttributes(this: View): void {
      base.updateAttributes.call(this);
      const img = resolveImage(editor, this.model);
      if (img === undefined || this.el.tagName !== "IMG") return;
      this.el.setAttribute("src", img.url);
      this.el.setAttribute("width", String(img.width));
      this.el.setAttribute("height", String(img.height));
      this.el.setAttribute("alt", "");
    },
  };
}

/** New-component definitions used by the palette (click/Enter or drag). */
export function blockDefinition(type: OwType): Record<string, unknown> {
  switch (type) {
    case "ow-heading":
      return { type, tagName: "h2", components: [{ type: "textnode", content: "Your heading" }] };
    case "ow-paragraph":
      return { type, components: [{ type: "textnode", content: "Write something about your website here." }] };
    case "ow-button":
      return { type, components: [{ type: "textnode", content: "Button" }] };
    case "ow-columns":
      return { type, components: [{ type: "ow-column" }, { type: "ow-column" }] };
    default:
      return { type };
  }
}

/**
 * Base appearance of each type in the canvas (not part of project data). The
 * shared rules come from project/site-styles.ts, which the static exporter uses
 * too; only the image placeholder look is canvas-specific (placeholders are not
 * exported).
 */
export const CANVAS_CSS = siteBaseCss((k) => `[data-ow="${k}"]`, [
  // Placeholder (no stored picture): editor-only box, omitted from every export.
  'div[data-ow="image"] { display: flex; align-items: center; justify-content: center; min-height: 160px; background: #e8ecef; border-radius: 8px; color: #5b636b; font-size: 14px; margin: 0 0 16px; }',
  'div[data-ow="image"]::after { content: attr(aria-label); }',
  'div[data-ow="image"][data-asset] { background-color: #e8ecef; }',
  // Stored picture: a real <img>, laid out exactly like the export's `.ow-image` (IMP-1B).
  `img[data-ow="image"] { ${IMAGE_DECLARATIONS} }`,
]);
