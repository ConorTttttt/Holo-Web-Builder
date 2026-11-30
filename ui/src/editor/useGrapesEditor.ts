/**
 * Owns one GrapesJS instance for the editor screen and exposes React state.
 * Project data enters ONLY as a ValidatedProject (validation boundary).
 */
import type { Component, Editor } from "grapesjs";
import { useCallback, useEffect, useRef, useState } from "react";
import { BLOCK_TYPES, LABELS } from "../project/schema";
import { validateProject, type ValidatedProject } from "../project/validate";
import type { AssetRegistry } from "./assets";
import { blockDefinition } from "./components";
import { createEditor, type DeviceId } from "./createEditor";
import { moveSelected } from "./operations";

export interface EditorView {
  editor: Editor | null;
  selected: Component | undefined;
  canUndo: boolean;
  canRedo: boolean;
  changes: number;
  device: DeviceId;
  /** Increments on every editor change; panels re-read the editor when it changes. */
  version: number;
  blocked: number;
  message: { tone: "info" | "success" | "danger"; text: string } | null;
}

export function useGrapesEditor(container: React.RefObject<HTMLDivElement | null>, initial: ValidatedProject, opts: { registry?: AssetRegistry; onSaveShortcut?: () => void } = {}) {
  const saveRef = useRef(opts.onSaveShortcut);
  saveRef.current = opts.onSaveShortcut;
  const [view, setView] = useState<EditorView>({ editor: null, selected: undefined, canUndo: false, canRedo: false, changes: 0, device: "desktop", version: 0, blocked: 0, message: null });
  const editorRef = useRef<Editor | null>(null);

  const say = useCallback((tone: "info" | "success" | "danger", text: string) => setView((v) => ({ ...v, message: { tone, text } })), []);

  useEffect(() => {
    const el = container.current;
    if (el === null) return;
    const editor = createEditor(el, () => {
      setView((v) => ({ ...v, blocked: v.blocked + 1, message: { tone: "danger", text: "Something that is not allowed was removed from the page." } }));
    });
    editorRef.current = editor;
    for (const t of BLOCK_TYPES) editor.Blocks.add(t, { label: LABELS[t], content: blockDefinition(t) });
    // Copy/paste of components is disabled: new elements come from the component list.
    editor.Keymaps.remove("core:copy");
    editor.Keymaps.remove("core:paste");
    editor.Keymaps.add("ow:move-up", "alt+up", () => setView((v) => ({ ...v, message: toMsg(moveSelected(editor, -1)) })));
    editor.Keymaps.add("ow:move-down", "alt+down", () => setView((v) => ({ ...v, message: toMsg(moveSelected(editor, 1)) })));
    // Ctrl+S / Cmd+S while the canvas has focus (the window listener in the editor
    // screen covers the rest of the interface).
    editor.Keymaps.add("ow:save", "⌘+s, ctrl+s", () => saveRef.current?.(), { prevent: true, force: true });

    // Images: canvas-only style element mapping digests to verified blob: URLs.
    const registry = opts.registry;
    const injectAssetCss = (): void => {
      const doc = editor.Canvas.getDocument();
      if (doc === undefined || doc === null || registry === undefined) return;
      let el = doc.getElementById("ow-asset-css");
      if (el === null) {
        el = doc.createElement("style");
        el.id = "ow-asset-css";
        doc.head.appendChild(el);
      }
      el.textContent = registry.css();
    };
    editor.on("canvas:frame:load", injectAssetCss);
    const offRegistry = registry?.onChange(injectAssetCss);

    editor.loadProjectData(structuredClone(initial.data) as never);
    editor.UndoManager.clear();
    editor.clearDirtyCount();

    const sync = (): void => {
      // A project load can rebuild the canvas frame; restore the image styles if so.
      if (registry !== undefined && editor.Canvas.getDocument()?.getElementById("ow-asset-css") === null) injectAssetCss();
      const um = editor.UndoManager;
      setView((v) => ({
        ...v,
        editor,
        selected: editor.getSelected(),
        canUndo: um.hasUndo(),
        canRedo: um.hasRedo(),
        changes: editor.getDirtyCount(),
        device: (editor.Devices.getSelected()?.id as DeviceId | undefined) ?? "desktop",
        version: v.version + 1,
      }));
    };
    editor.on("update component:toggled component:update component:add component:remove component:styleUpdate undo redo device:select", sync);
    editor.on("load", sync);
    sync();
    injectAssetCss();
    return () => {
      offRegistry?.();
      editor.destroy();
      editorRef.current = null;
    };
    // `initial` is consumed once on mount; later edits live in the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Current editor content, re-validated (used when leaving or exporting JSON). */
  const snapshot = useCallback((): ValidatedProject | null => {
    const ed = editorRef.current;
    if (ed === null) return null;
    const r = validateProject(ed.getProjectData());
    return r.ok ? r.project : null;
  }, []);

  /**
   * Replace the whole page with another validated project (restore, reload the
   * latest saved version). Undo history starts again from the new content.
   */
  const replaceProject = useCallback((project: ValidatedProject): void => {
    const ed = editorRef.current;
    if (ed === null) return;
    ed.loadProjectData(structuredClone(project.data) as never);
    ed.UndoManager.clear();
    ed.clearDirtyCount();
    ed.trigger("update");
    setView((v) => ({ ...v, selected: undefined, canUndo: false, canRedo: false, changes: 0, version: v.version + 1 }));
  }, []);

  return { view, say, snapshot, replaceProject };
}

function toMsg(r: { ok: boolean; message: string }): EditorView["message"] {
  return { tone: r.ok ? "success" : "info", text: r.message };
}
