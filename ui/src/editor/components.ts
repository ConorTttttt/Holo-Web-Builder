/**
 * OpenWeb Studio component types for GrapesJS, derived from project/schema.ts.
 *
 * Every type: fixed tag, `data-ow` marker, no scripts, no traits UI (the React
 * properties panel edits only allowlisted fields), drag/drop permitted only
 * where ALLOWED_CHILDREN allows it.
 */
import type { Component, Editor } from "grapesjs";
import { ALLOWED_CHILDREN, INLINE_TAGS, LABELS, TAGS, TEXT_TYPES, isContainerType, type OwType } from "../project/schema";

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

/** Base appearance of each type in the canvas (not part of project data). */
export const CANVAS_CSS = `
html, body { background: #ffffff; }
body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2328; line-height: 1.5; margin: 0; min-height: 100%; }
[data-ow="section"] { display: block; padding: 48px 24px; min-height: 80px; }
[data-ow="container"] { max-width: 960px; margin: 0 auto; padding: 16px; min-height: 48px; }
[data-ow="heading"] { margin: 0 0 16px; line-height: 1.2; }
[data-ow="paragraph"] { margin: 0 0 16px; }
[data-ow="image"] { display: flex; align-items: center; justify-content: center; min-height: 160px; background: #e8ecef; border-radius: 8px; color: #5b636b; font-size: 14px; margin: 0 0 16px; }
[data-ow="image"]::after { content: attr(aria-label); }
[data-ow="image"][data-asset] { background-color: #e8ecef; }
[data-ow="button"] { display: inline-block; padding: 10px 20px; border-radius: 6px; background: #0f5f63; color: #ffffff; text-decoration: none; font-weight: 600; margin: 0 0 16px; }
[data-ow="columns"] { display: flex; gap: 24px; min-height: 48px; }
[data-ow="column"] { flex: 1 1 0; min-width: 0; min-height: 48px; }
[data-ow="spacer"] { height: 32px; }
[data-ow="divider"] { border: 0; border-top: 1px solid #d0d7de; margin: 24px 0; }
`;
