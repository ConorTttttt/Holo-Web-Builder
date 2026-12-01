/**
 * OpenWeb Studio component types for GrapesJS, derived from project/schema.ts.
 *
 * Every type: fixed tag, `data-ow` marker, no scripts, no traits UI (the React
 * properties panel edits only allowlisted fields), drag/drop permitted only
 * where ALLOWED_CHILDREN allows it.
 */
import type { Component, Editor } from "grapesjs";
import { ALLOWED_CHILDREN, INLINE_TAGS, LABELS, TAGS, TEXT_TYPES, isContainerType, type OwType } from "../project/schema";
import { siteBaseCss } from "../project/site-styles";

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
    });
  }
  // The page body (wrapper) accepts only top-level types.
  editor.getWrapper()?.set({ droppable: dropRule, stylable: false });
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
  '[data-ow="image"] { display: flex; align-items: center; justify-content: center; min-height: 160px; background: #e8ecef; border-radius: 8px; color: #5b636b; font-size: 14px; margin: 0 0 16px; }',
  '[data-ow="image"]::after { content: attr(aria-label); }',
  '[data-ow="image"][data-asset] { background-color: #e8ecef; }',
]);
