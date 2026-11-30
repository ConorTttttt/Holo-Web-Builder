/**
 * Editing operations used by the panels and keyboard shortcuts. These are the
 * accessible alternatives to drag and drop. They obey the same structure rules
 * (canContain) as the canvas, and are unit-tested headless.
 */
import type { Component, Editor } from "grapesjs";
import { LABELS, LIMITS, TAGS, type BlockType, type OwType } from "../project/schema";
import { blockDefinition, canContain } from "./components";

export type OpResult = { ok: true; message: string } | { ok: false; message: string };

export function typeOf(c: Component | undefined): string {
  if (c === undefined) return "";
  const t = String(c.get("type") ?? "");
  return t === "" || t === "default" ? String(c.get("tagName") ?? "") : t;
}

export function labelOf(c: Component | undefined): string {
  const t = typeOf(c);
  return (LABELS as Record<string, string>)[t] ?? "Element";
}

/** Insert a new component near the selection (or at the end of the page). */
export function insertBlock(editor: Editor, type: BlockType): OpResult {
  const wrapper = editor.getWrapper();
  if (wrapper === undefined) return { ok: false, message: "The page is not ready yet." };
  const selected = editor.getSelected();
  let target: Component | undefined;
  let at: number | undefined;
  if (selected !== undefined && canContain(typeOf(selected), type)) {
    target = selected;
  } else {
    let node: Component | undefined = selected;
    while (node !== undefined && node !== wrapper) {
      const parent: Component | undefined = node.parent();
      if (parent !== undefined && canContain(typeOf(parent), type)) {
        target = parent;
        at = node.index() + 1;
        break;
      }
      node = parent;
    }
  }
  if (target === undefined && canContain("wrapper", type)) target = wrapper;
  if (target === undefined) return { ok: false, message: `A ${LABELS[type]} cannot be placed here.` };
  const added = target.append(blockDefinition(type), at === undefined ? {} : { at })[0];
  if (added === undefined) return { ok: false, message: "The element could not be added." };
  editor.select(added);
  const where = target === wrapper ? "the page" : labelOf(target);
  return { ok: true, message: `${LABELS[type]} added to ${where}.` };
}

/** Move the selected component one position up (-1) or down (+1) among its siblings. */
export function moveSelected(editor: Editor, dir: -1 | 1): OpResult {
  const c = editor.getSelected();
  const parent = c?.parent();
  if (c === undefined || parent === undefined) return { ok: false, message: "Select an element to move." };
  const idx = c.index();
  const count = parent.components().length;
  const next = idx + dir;
  if (next < 0 || next >= count) return { ok: false, message: dir < 0 ? "Already the first item." : "Already the last item." };
  // Component.move adjusts `at` by -1 when moving later within the same parent.
  c.move(parent, { at: dir < 0 ? next : next + 1 });
  editor.select(c);
  return { ok: true, message: `${labelOf(c)} moved ${dir < 0 ? "up" : "down"} (position ${next + 1} of ${count}).` };
}

export function deleteSelected(editor: Editor): OpResult {
  const c = editor.getSelected();
  if (c === undefined || c === editor.getWrapper()) return { ok: false, message: "Select an element to delete." };
  if (typeOf(c) === "ow-column") return { ok: false, message: "Change the number of columns on the Columns element instead." };
  const parent = c.parent();
  const label = labelOf(c);
  c.remove();
  if (parent !== undefined && parent !== editor.getWrapper()) editor.select(parent);
  else editor.select(undefined as unknown as Component);
  return { ok: true, message: `${label} deleted. Use Undo to restore it.` };
}

export function selectParent(editor: Editor): OpResult {
  const p = editor.getSelected()?.parent();
  if (p === undefined || p === editor.getWrapper()) return { ok: false, message: "No parent element to select." };
  editor.select(p);
  return { ok: true, message: `${labelOf(p)} selected.` };
}

/** Visible text of a text component (inline formatting flattened). */
export function getPlainText(c: Component): string {
  let out = "";
  c.components().forEach((child: Component) => {
    const t = typeOf(child);
    if (t === "textnode") out += String(child.get("content") ?? "");
    else if (t === "br") out += "\n";
    else out += getPlainText(child);
  });
  return out;
}

export function hasInlineFormatting(c: Component): boolean {
  let found = false;
  c.components().forEach((child: Component) => {
    if (typeOf(child) !== "textnode") found = true;
  });
  return found;
}

/** Replace a text component's content with plain text (never parsed as HTML). */
export function setPlainText(c: Component, text: string): void {
  c.components([{ type: "textnode", content: text.slice(0, LIMITS.maxTextLength) }]);
}

export function setHeadingLevel(c: Component, tag: string): void {
  if (TAGS["ow-heading"].includes(tag)) c.set("tagName", tag);
}

export function setColumnCount(c: Component, n: number): OpResult {
  if (typeOf(c) !== "ow-columns") return { ok: false, message: "Select a Columns element." };
  const want = Math.max(LIMITS.minColumns, Math.min(LIMITS.maxColumns, Math.round(n)));
  const cols = c.components();
  while (cols.length < want) c.append({ type: "ow-column" });
  while (cols.length > want) cols.at(cols.length - 1).remove();
  return { ok: true, message: `Columns set to ${want}.` };
}

export function isTextType(t: string): t is "ow-heading" | "ow-paragraph" | "ow-button" {
  return t === "ow-heading" || t === "ow-paragraph" || t === "ow-button";
}

export function isOwType(t: string): t is OwType {
  return Object.prototype.hasOwnProperty.call(TAGS, t);
}
