/**
 * GrapesJS 0.23.9 editor factory with OpenWeb Studio's security configuration.
 * GrapesJS is the editing engine only; all panels are OpenWeb Studio React UI.
 *
 * Security-relevant settings (see docs/editor-integration.md):
 * - telemetry: false. GrapesJS 0.23.9 posts telemetry to app.grapesjs.com by
 *   default unless the hostname contains "localhost" (we serve on 127.0.0.1).
 * - cssIcons: "". The default loads Font Awesome from cdnjs.
 * - storageManager: false. The default autosaves to localStorage.
 * - assetManager uploads off; parser forbids scripts and unsafe attributes.
 * - Rich text: bold and italic only; paste is forced to plain text.
 * - Any component outside the allowlist is removed as soon as it is added.
 */
import grapesjs, { type Component, type Editor, type EditorConfig } from "grapesjs";
import { canContain, CANVAS_CSS, OW_TYPES, registerComponentTypes } from "./components";
import { ALLOWED_ATTRS, INLINE_TAGS, TAGS, type OwType } from "../project/schema";

export const DEVICES = [
  { id: "desktop", name: "Desktop", width: "" },
  { id: "tablet", name: "Tablet", width: "768px" },
  { id: "mobile", name: "Mobile", width: "375px" },
] as const;
export type DeviceId = (typeof DEVICES)[number]["id"];

const ALLOWED_RUNTIME_TYPES = new Set<string>(["wrapper", "textnode", ...OW_TYPES]);

function isAllowedComponent(c: Component): boolean {
  const type = String(c.get("type"));
  if (ALLOWED_RUNTIME_TYPES.has(type)) return true;
  // Inline formatting produced by the rich text editor inside text components.
  const tag = String(c.get("tagName") ?? "").toLowerCase();
  const parent = c.parent();
  const parentType = parent === undefined ? "" : String(parent.get("type"));
  return (type === "" || type === "default" || type === "text") && INLINE_TAGS.has(tag) && (canContain(parentType, tag) || INLINE_TAGS.has(String(parent?.get("tagName"))));
}

export function editorConfig(container: HTMLElement | undefined): EditorConfig {
  const base: EditorConfig = {
    headless: container === undefined,
    telemetry: false,
    cssIcons: "",
    height: "100%",
    width: "auto",
    storageManager: false,
    undoManager: { trackSelection: false },
    noticeOnUnload: false,
    avoidInlineStyle: true,
    forceClass: false,
    showDevices: false,
    panels: { defaults: [] },
    blockManager: { appendOnClick: false },
    assetManager: { upload: false, embedAsBase64: false, assets: [] },
    parser: { optionsHtml: { allowScripts: false, allowUnsafeAttr: false, allowUnsafeAttrValue: false } },
    richTextEditor: { actions: ["bold", "italic"] },
    deviceManager: { devices: DEVICES.map((d) => ({ id: d.id, name: d.name, width: d.width })) },
    // External drops (other web pages, files, the desktop) would be parsed as HTML,
    // links, images or even JSON component definitions. Only our palette may drop.
    canvas: { scripts: [], styles: [], frameStyle: CANVAS_CSS, allowExternalDrop: false },
    // The canvas lays out exactly like the v1 static export, which sets no box-sizing (browser
    // default content-box). A border-box reset here made padded elements with a width or
    // max-width narrower in the canvas than in every exported and published website (IMP-0L,
    // docs/adr/renderer-profile-proposal.md, Option A). Export bytes are unchanged.
    // IMP-1B: GrapesJS's own frame style gives the wrapper `padding-top: 0.001em` (to stop the
    // first child's margin collapsing out of it). The export's <body> has no such padding, so
    // every element sat 1/64 CSS px lower in the canvas. Removing it makes margins collapse
    // exactly as in the exported website (measured: 0 px over the IMP-1B parity matrix).
    protectedCss: 'body { margin: 0; } [data-gjs-type="wrapper"] { padding-top: 0; }',
    canvasCss: "",
    plugins: [registerComponentTypes],
  };
  return container === undefined ? base : { ...base, container };
}

/** Remove anything outside the allowlist the moment it enters the editor. */
function installRuntimeGuards(editor: Editor, onBlocked: () => void): void {
  let alive = true;
  editor.on("destroy", () => {
    alive = false;
  });
  /** Remove attributes outside the per-type allowlist, whatever code path added them. */
  const enforceAttributes = (c: Component): void => {
    const type = String(c.get("type"));
    const allowed: readonly string[] = Object.prototype.hasOwnProperty.call(TAGS, type)
      ? ["id", "data-ow", ...Object.keys(ALLOWED_ATTRS[type as OwType])]
      : [];
    if (!Object.prototype.hasOwnProperty.call(TAGS, type)) {
      // Inline formatting (b/i/strong/em/br) carries no attributes at all.
      if (type === "textnode" || type === "wrapper") return;
    }
    const attrs = c.getAttributes();
    const bad = Object.keys(attrs).filter((k) => !allowed.includes(k));
    if (bad.length > 0) {
      c.removeAttributes(bad);
      onBlocked();
    }
  };
  editor.on("component:update:attributes", (c: Component) => {
    if (alive) enforceAttributes(c);
  });
  editor.on("component:add", (c: Component) => {
    // Checked after the current operation completes: at "add" time a component
    // is not yet attached to its parent, and inline formatting is only valid
    // inside text components.
    queueMicrotask(() => {
      if (!alive || c.parent() === undefined) return;
      if (!isAllowedComponent(c)) {
        c.remove();
        onBlocked();
        return;
      }
      enforceAttributes(c);
    });
  });
  // Plain-text paste only, inside any rich-text editing session in the canvas.
  editor.on("canvas:frame:load", ({ window: win }: { window: Window }) => {
    win.document.addEventListener(
      "paste",
      (ev: ClipboardEvent) => {
        ev.preventDefault();
        const text = ev.clipboardData?.getData("text/plain") ?? "";
        win.document.execCommand("insertText", false, text.slice(0, 10_000));
      },
      true,
    );
    // Links inside the canvas never navigate while editing.
    win.document.addEventListener("click", (ev) => {
      if ((ev.target as Element | null)?.closest?.("a")) ev.preventDefault();
    }, true);
  });
}

export function createEditor(container: HTMLElement | undefined, onBlocked: () => void = () => {}): Editor {
  const editor = grapesjs.init(editorConfig(container));
  installRuntimeGuards(editor, onBlocked);
  return editor;
}
