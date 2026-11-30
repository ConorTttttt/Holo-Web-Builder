import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Route } from "../App";
import { AVAILABILITY } from "../domain/unavailable";
import { connectionLabel, type Connection } from "../launcher/useConnection";
import { Button, Icon, IconButton, Notice, StatusPill, type IconName } from "../ui/primitives";
import { getWorkspace, updateWorkspace } from "../workspace/temporaryWorkspaces";
import { DEVICES, type DeviceId } from "./createEditor";
import { Inspector } from "./Inspector";
import { Layers } from "./Layers";
import { Palette } from "./Palette";
import { ProjectJsonDialog } from "./ProjectJsonDialog";
import { labelOf, type OpResult } from "./operations";
import { useGrapesEditor } from "./useGrapesEditor";

const DEVICE_ICON: Record<DeviceId, IconName> = { desktop: "desktop", tablet: "tablet", mobile: "mobile" };

export function EditorScreen({ workspaceId, connection, navigate }: { workspaceId: string; connection: Connection; navigate: (r: Route) => void }): ReactNode {
  const ws = getWorkspace(workspaceId);
  if (ws === undefined) {
    return (
      <main id="main" className="ow-page__main ow-missing">
        <h1>This temporary workspace no longer exists</h1>
        <p className="ow-muted">Temporary workspaces live only in the browser tab that created them, and are lost when the page is reloaded or closed.</p>
        <Button variant="primary" onClick={() => navigate({ name: "websites" })}>
          Back to your websites
        </Button>
      </main>
    );
  }
  return <EditorLoaded workspaceId={workspaceId} initialName={ws.name} connection={connection} navigate={navigate} />;
}

function EditorLoaded({ workspaceId, initialName, connection, navigate }: { workspaceId: string; initialName: string; connection: Connection; navigate: (r: Route) => void }): ReactNode {
  const canvasRef = useRef<HTMLDivElement>(null);
  const ws = getWorkspace(workspaceId);
  const { view, say, snapshot } = useGrapesEditor(canvasRef, ws!.project);
  const [name, setName] = useState(initialName);
  const [leftTab, setLeftTab] = useState<"components" | "layers">("components");
  const [jsonOpen, setJsonOpen] = useState(false);
  const { editor } = view;
  // Undo history records exactly the user's edits; GrapesJS's dirty counter is
  // tied to its autosave and ignores edits made before its load event.
  const dirty = view.canUndo || view.changes > 0 || (ws?.hasChanges ?? false);

  const onResult = (r: OpResult): void => say(r.ok ? "success" : "info", r.message);
  const unavailable = (reason: string): void => say("info", `Not available yet. ${reason}`);

  // Warn before a reload/close would lose a temporary workspace with changes.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent): void => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const leave = (): void => {
    const snap = snapshot();
    if (snap !== null) updateWorkspace(workspaceId, { project: snap, hasChanges: dirty, name });
    navigate({ name: "websites" });
  };

  const conn = connectionLabel(connection.phase);
  return (
    <div className="ow-editor">
      <a className="ow-skip-link" href="#ow-inspector">
        Skip to properties
      </a>
      <header className="ow-toolbar" aria-label="Editor toolbar">
        <div className="ow-toolbar__group">
          <IconButton icon="back" label="Back to your websites" onClick={leave} />
          <label className="ow-visually-hidden" htmlFor="project-name">
            Website name
          </label>
          <input id="project-name" className="ow-input ow-toolbar__name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} onBlur={() => updateWorkspace(workspaceId, { name: name.trim() || "Untitled website" })} />
          <span className="ow-badge ow-badge--temporary" data-testid="storage-badge" title="This website exists only in this browser tab and is not saved anywhere.">
            Temporary · not saved
          </span>
        </div>
        <div className="ow-toolbar__group" role="group" aria-label="History">
          <IconButton icon="undo" label="Undo (Ctrl+Z)" disabled={!view.canUndo} onClick={() => editor?.UndoManager.undo()} data-testid="undo" />
          <IconButton icon="redo" label="Redo (Ctrl+Shift+Z)" disabled={!view.canRedo} onClick={() => editor?.UndoManager.redo()} data-testid="redo" />
        </div>
        <div className="ow-toolbar__group">
          <div className="ow-segmented" role="group" aria-label="Preview width">
            {DEVICES.map((d) => (
              <button key={d.id} type="button" className="ow-btn ow-btn--ghost ow-btn--sm" aria-pressed={view.device === d.id} data-testid={`device-${d.id}`} title={`${d.name} preview width${d.width ? ` (${d.width})` : ""}`} onClick={() => editor?.Devices.select(d.id)}>
                <Icon name={DEVICE_ICON[d.id]} />
                {d.name}
              </button>
            ))}
          </div>
        </div>
        <div className="ow-toolbar__group ow-toolbar__actions">
          <Button size="sm" variant="secondary" icon="code" onClick={() => setJsonOpen(true)} data-testid="open-json">
            Project JSON
          </Button>
          <Button size="sm" variant="secondary" icon="save" aria-disabled="true" aria-describedby="save-reason" data-testid="save-holochain" onClick={() => unavailable(AVAILABILITY.saveToHolochain.reason)}>
            Save to Holochain
          </Button>
          <Button size="sm" variant="ghost" icon="export" aria-disabled="true" onClick={() => unavailable(AVAILABILITY.exportWebsite.reason)} title={AVAILABILITY.exportWebsite.reason}>
            Export
          </Button>
          <Button size="sm" variant="ghost" icon="publish" aria-disabled="true" onClick={() => unavailable(AVAILABILITY.publish.reason)} title={AVAILABILITY.publish.reason}>
            Publish
          </Button>
          <span id="save-reason" className="ow-visually-hidden">
            {AVAILABILITY.saveToHolochain.reason}
          </span>
        </div>
      </header>

      <div className="ow-editor__body">
        <aside className="ow-sidepanel" aria-label="Components and layers">
          <div className="ow-tabs" role="tablist" aria-label="Left panel">
            {(["components", "layers"] as const).map((t) => (
              <button key={t} type="button" role="tab" id={`tab-${t}`} aria-controls={`panel-${t}`} aria-selected={leftTab === t} tabIndex={leftTab === t ? 0 : -1} className="ow-tabs__tab" onClick={() => setLeftTab(t)} onKeyDown={(e) => (e.key === "ArrowRight" || e.key === "ArrowLeft") && setLeftTab(t === "components" ? "layers" : "components")}>
                {t === "components" ? "Components" : "Layers"}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`panel-${leftTab}`} aria-labelledby={`tab-${leftTab}`} className="ow-panel__body">
            {leftTab === "components" ? <Palette editor={editor} onResult={onResult} /> : <Layers editor={editor} selected={view.selected} version={view.version} />}
          </div>
        </aside>

        <main className="ow-canvas-area" aria-label="Page canvas">
          {view.device !== "desktop" ? (
            <p className="ow-canvas-note" data-testid="preview-note">
              Preview width only ({DEVICES.find((d) => d.id === view.device)?.width}). This does not show how a published site adapts to phones or tablets; responsive layouts have not been tested yet.
            </p>
          ) : null}
          <div ref={canvasRef} className="ow-canvas" data-testid="canvas" />
        </main>

        <aside className="ow-propspanel" id="ow-inspector" aria-label="Properties and style" tabIndex={-1}>
          <Inspector editor={editor} selected={view.selected} version={view.version} onResult={onResult} />
        </aside>
      </div>

      <footer className="ow-statusbar" aria-label="Status">
        <StatusPill tone={conn.tone}>{conn.text}</StatusPill>
        <span data-testid="persistence-status" className="ow-statusbar__item">
          Storage: temporary workspace in this tab (not saved to Holochain)
        </span>
        <span data-testid="changes-status" className="ow-statusbar__item">
          {dirty ? "Unsaved changes" : "No changes since opening"}
        </span>
        <span className="ow-statusbar__item">{view.selected !== undefined && view.selected !== editor?.getWrapper() ? `Selected: ${labelOf(view.selected)}` : "Nothing selected"}</span>
        <span className="ow-statusbar__message" role="status" aria-live="polite" data-testid="status-message" data-tone={view.message?.tone ?? "info"}>
          {view.message?.text ?? ""}
        </span>
      </footer>

      {view.blocked > 0 ? (
        <div className="ow-floating-notice">
          <Notice tone="danger" title="Blocked.">
            Content that is not allowed was removed ({view.blocked}).
          </Notice>
        </div>
      ) : null}

      <ProjectJsonDialog open={jsonOpen} editor={editor} onClose={() => setJsonOpen(false)} onApplied={(n) => say("success", `Project JSON applied (${n} elements).`)} />
    </div>
  );
}
