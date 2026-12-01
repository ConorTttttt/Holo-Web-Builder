import type { Component } from "grapesjs";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { appError, type AppError } from "../../../shared/app-errors";
import type { EditorTarget, Route } from "../App";
import { contentKey, newOperationId } from "../domain/content";
import { holochainAssetRepository, holochainProjectRepository } from "../domain/holochain";
import type { AssetData, AssetRef, ProjectContent, ProjectId, RevisionId } from "../domain/types";
import { AVAILABILITY, IMAGES_NEED_CONNECTION, NEEDS_CONNECTION } from "../domain/unavailable";
import { connectionLabel, type Connection } from "../launcher/useConnection";
import { checkPlainText } from "../project/values";
import { assetRefsOf, validateProject, type ValidatedProject } from "../project/validate";
import { ReconnectDialog } from "../screens/ReconnectDialog";
import { Button, Dialog, Icon, IconButton, Notice, StatusPill, type IconName } from "../ui/primitives";
import { discardWorkspace, getWorkspace, updateWorkspace } from "../workspace/temporaryWorkspaces";
import { AssetRegistry, prepareImage } from "./assets";
import { DEVICES, type DeviceId } from "./createEditor";
import { ExportDialog, type ExportDone } from "./ExportDialog";
import { PublishDialog, type Published } from "../publishing/PublishDialog";
import { PreviewDialog } from "./PreviewDialog";
import { staticSite } from "../portable/workflows";
import type { BackupAsset } from "../portable/backup";
import { HistoryDialog } from "./HistoryDialog";
import { Inspector, type ImageControls } from "./Inspector";
import { Layers } from "./Layers";
import { Palette } from "./Palette";
import { ProjectJsonDialog } from "./ProjectJsonDialog";
import { labelOf, type OpResult } from "./operations";
import { SaveController, type Baseline, type SaveProblem } from "./saveController";
import { useGrapesEditor } from "./useGrapesEditor";

const DEVICE_ICON: Record<DeviceId, IconName> = { desktop: "desktop", tablet: "tablet", mobile: "mobile" };
const repo = holochainProjectRepository;
const assetRepo = holochainAssetRepository;
const time = (ms: number): string => new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

interface Initial {
  name: string;
  project: ValidatedProject;
  baseline: Baseline;
  assets: { ref: AssetRef; data: AssetData }[];
  /** Images referenced by the saved project that could not be loaded. */
  missingAssets: number;
  workspaceId: string | null;
}

/**
 * Load a saved revision plus its images (shared by open, reload and restore).
 * The latest revision is read directly (fast: ADR 0013). The website summary,
 * whose revision count costs a read of the whole history, is only needed when
 * nothing has been saved yet. (`siteId` matters only before the first save.)
 */
async function loadSaved(id: ProjectId): Promise<{ ok: true; initial: Initial } | { ok: false; error: AppError }> {
  const rev = await repo.loadRevision(id, null);
  if (!rev.ok) {
    if (rev.error.code !== "NOT_FOUND") return rev;
    const summary = await repo.get(id);
    if (!summary.ok) return summary;
    const s = summary.value;
    if (s.latestRevision !== null) return { ok: false, error: appError("INTERNAL") };
    const empty = validateProject({ assets: [], styles: [], pages: [{ frames: [{ component: { type: "wrapper", components: [] } }], type: "main" }], symbols: [], dataSources: [] });
    if (!empty.ok) return { ok: false, error: appError("INTERNAL") };
    return { ok: true, initial: { name: s.name, project: empty.project, baseline: { projectId: id, siteId: s.siteId, revision: null, key: "", savedAt: null }, assets: [], missingAssets: 0, workspaceId: null } };
  }
  const assets: Initial["assets"] = [];
  let missing = 0;
  for (const ref of rev.value.assets) {
    const a = await assetRepo.get(ref);
    if (a.ok) assets.push({ ref, data: a.value });
    else missing++;
  }
  const { meta, project } = rev.value;
  return {
    ok: true,
    initial: {
      name: meta.name,
      project,
      // siteId is used only before a website's first save; this one is saved.
      baseline: { projectId: id, siteId: "", revision: meta.id, key: contentKey(meta.name, project, rev.value.assets), savedAt: meta.savedAt },
      assets,
      missingAssets: missing,
      workspaceId: null,
    },
  };
}

export function EditorScreen({ target: routeTarget, connection, navigate, onConverted }: { target: EditorTarget; connection: Connection; navigate: (r: Route) => void; onConverted: (id: ProjectId) => void }): ReactNode {
  // The first target decides the subtree: when a new website is saved for the
  // first time the route changes to the saved site, but the open editor (and its
  // undo history) must stay mounted.
  const [target] = useState(routeTarget);
  if (target.kind === "workspace") return <WorkspaceEditor id={target.id} connection={connection} navigate={navigate} onConverted={onConverted} />;
  return <SavedSiteEditor id={target.id} connection={connection} navigate={navigate} onConverted={onConverted} />;
}

function WorkspaceEditor({ id, connection, navigate, onConverted }: { id: string; connection: Connection; navigate: (r: Route) => void; onConverted: (id: ProjectId) => void }): ReactNode {
  const [initial] = useState<Initial | null>(() => {
    const ws = getWorkspace(id);
    if (ws === undefined) return null;
    return { name: ws.name, project: ws.project, baseline: { projectId: null, siteId: ws.siteId, revision: null, key: "", savedAt: null }, assets: [], missingAssets: 0, workspaceId: id };
  });
  if (initial === null) {
    return (
      <main id="main" className="ow-page__main ow-missing">
        <h1>This temporary workspace no longer exists</h1>
        <p className="ow-muted">Websites that have never been saved live only in the browser tab that created them, and are lost when the page is reloaded or closed.</p>
        <Button variant="primary" onClick={() => navigate({ name: "websites" })}>
          Back to your websites
        </Button>
      </main>
    );
  }
  return <EditorLoaded initial={initial} connection={connection} navigate={navigate} onConverted={onConverted} />;
}

function SavedSiteEditor({ id, connection, navigate, onConverted }: { id: ProjectId; connection: Connection; navigate: (r: Route) => void; onConverted: (id: ProjectId) => void }): ReactNode {
  const [state, setState] = useState<{ phase: "loading" } | { phase: "error"; error: AppError } | { phase: "ready"; initial: Initial }>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [reconnecting, setReconnecting] = useState(false);
  const connected = connection.phase === "connected";
  const ready = state.phase === "ready";
  useEffect(() => {
    if (!connected || ready) return; // never reload over an open editor
    let live = true;
    setState({ phase: "loading" });
    void loadSaved(id).then((r) => {
      if (live) setState(r.ok ? { phase: "ready", initial: r.initial } : { phase: "error", error: r.error });
    });
    return () => {
      live = false;
    };
  }, [id, connected, ready, attempt]);

  if (state.phase === "ready") return <EditorLoaded initial={state.initial} connection={connection} navigate={navigate} onConverted={onConverted} />;
  return (
    <main id="main" className="ow-page__main ow-missing" aria-busy={state.phase === "loading" && connected}>
      {!connected ? (
        <>
          <h1>Connect to open this website</h1>
          <p className="ow-muted">Saved websites are stored privately in your local Holochain. OpenWeb Studio is not connected to it right now.</p>
          <div className="ow-inline">
            <Button variant="primary" onClick={() => setReconnecting(true)}>
              Reconnect
            </Button>
            <Button variant="secondary" onClick={() => navigate({ name: "websites" })}>
              Back to your websites
            </Button>
          </div>
        </>
      ) : state.phase === "loading" ? (
        <>
          <h1>Opening your website…</h1>
          <p className="ow-muted" role="status">
            Loading the latest saved version from your local Holochain.
          </p>
        </>
      ) : (
        <>
          <h1>This website could not be opened</h1>
          <Notice tone="danger">{state.error.message}</Notice>
          <div className="ow-inline">
            <Button variant="primary" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
            <Button variant="secondary" onClick={() => navigate({ name: "websites" })}>
              Back to your websites
            </Button>
          </div>
        </>
      )}
      <ReconnectDialog open={reconnecting} connection={connection} onClose={() => setReconnecting(false)} />
    </main>
  );
}

const validName = (n: string): boolean => n.trim() !== "" && [...n].length <= 120 && checkPlainText(n, 480);

function EditorLoaded({ initial, connection, navigate, onConverted }: { initial: Initial; connection: Connection; navigate: (r: Route) => void; onConverted: (id: ProjectId) => void }): ReactNode {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [registry] = useState(() => {
    const r = new AssetRegistry();
    for (const a of initial.assets) r.add(a.ref, a.data.data, a.data.mime, a.data.width, a.data.height);
    return r;
  });
  useEffect(() => () => registry.dispose(), [registry]);
  const controller = useMemo(() => new SaveController(repo, initial.baseline, newOperationId), [initial]);
  const saveRef = useRef<() => void>(() => {});
  const { view, say, snapshot, replaceProject } = useGrapesEditor(canvasRef, initial.project, { registry, onSaveShortcut: () => saveRef.current() });
  const [name, setName] = useState(initial.name);
  const [leftTab, setLeftTab] = useState<"components" | "layers">("components");
  const [jsonOpen, setJsonOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [lastExport, setLastExport] = useState<{ kind: ExportDone["kind"]; at: number } | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [lastRelease, setLastRelease] = useState<Published | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [projectId, setProjectId] = useState<ProjectId | null>(initial.baseline.projectId);
  const [savedAt, setSavedAt] = useState<number | null>(initial.baseline.savedAt);
  const [assetVersion, setAssetVersion] = useState(0);
  const [unsaved, setUnsaved] = useState(false);
  const { editor } = view;
  const connected = connection.phase === "connected";
  const workspace = initial.workspaceId !== null ? getWorkspace(initial.workspaceId) : undefined;
  // Never saved: "unsaved" means edits since opening (as in Milestone 2).
  const editedSinceOpen = view.canUndo || view.changes > 0 || (workspace?.hasChanges ?? false);

  useEffect(() => {
    if (initial.missingAssets > 0) say("danger", `${initial.missingAssets === 1 ? "One image" : `${initial.missingAssets} images`} could not be loaded from your local Holochain. The rest of the website opened normally.`);
  }, [initial, say]);

  /** The editor's current content, validated, with every image bound to its stored copy. */
  const current = useCallback((): { ok: true; content: ProjectContent; key: string } | { ok: false; message: string } => {
    const project = snapshot();
    if (project === null) return { ok: false, message: "The page contains content that OpenWeb Studio does not allow, so it was not saved." };
    if (!validName(name)) return { ok: false, message: "Give the website a name (up to 120 characters) before saving." };
    const refs = registry.refsFor(assetRefsOf(project));
    if (!refs.ok) return { ok: false, message: "An image on this page is not in your image library in this window. Choose the image again or remove it, then save." };
    const content: ProjectContent = { name: name.trim(), project, assets: refs.refs };
    return { ok: true, content, key: contentKey(content.name, content.project, content.assets) };
  }, [snapshot, name, registry]);

  // Compare with the last confirmed save (debounced; the editor stays responsive).
  useEffect(() => {
    if (projectId === null) {
      setUnsaved(editedSinceOpen);
      return;
    }
    const t = window.setTimeout(() => {
      const c = current();
      setUnsaved(c.ok ? controller.isDirty(c.key) : true);
    }, 150);
    return () => window.clearTimeout(t);
  }, [view.version, name, assetVersion, projectId, savedAt, editedSinceOpen, current, controller]);

  const onResult = (r: OpResult): void => say(r.ok ? "success" : "info", r.message);

  /** Generate the website from the CURRENT editor content (for the preview only). */
  const buildPreview = useCallback(async () => {
    const project = snapshot();
    if (project === null) return { ok: false as const, message: "The page contains content that OpenWeb Studio does not allow, so it cannot be previewed." };
    const images: BackupAsset[] = [];
    for (const sha of assetRefsOf(project)) {
      const img = registry.image(sha);
      if (img === undefined) return { ok: false as const, message: "An image on this page is not loaded in this window. Choose the image again or remove it." };
      images.push(img);
    }
    return staticSite({ name: validName(name) ? name.trim() : "Untitled website", lang: "en", project, assets: images });
  }, [snapshot, registry, name]);
  const unavailable = (reason: string): void => say("info", reason);

  const save = useCallback(async (): Promise<boolean> => {
    if (!connected) {
      say("info", NEEDS_CONNECTION);
      return false;
    }
    const c = current();
    if (!c.ok) {
      say("danger", c.message);
      return false;
    }
    setSaving(true);
    const r = await controller.save(c.content, c.key);
    setSaving(false);
    switch (r.kind) {
      case "busy":
        return false;
      case "nothing-to-save":
        setProblem(null);
        say("info", "No changes to save. Everything is already saved in your local Holochain.");
        return true;
      case "saved": {
        setProblem(null);
        setSavedAt(r.revision.savedAt);
        const first = projectId === null;
        setProjectId(r.projectId);
        const now = current();
        setUnsaved(now.ok ? controller.isDirty(now.key) : true);
        say("success", `Saved to your local Holochain at ${time(r.revision.savedAt)}.${r.status === "replayed" ? " (An earlier save that could not be confirmed had already completed.)" : ""}`);
        if (first && initial.workspaceId !== null) {
          discardWorkspace(initial.workspaceId);
          onConverted(r.projectId);
        }
        return true;
      }
      case "problem":
        setProblem(r.problem);
        say("danger", r.problem.kind === "stale" ? "Not saved: this website was changed somewhere else since you opened it. Your changes are still here." : `Not saved. ${r.problem.error.message} Your changes are still here.`);
        return false;
    }
  }, [connected, current, controller, projectId, initial.workspaceId, onConverted, say]);
  saveRef.current = () => void save();

  // Ctrl+S / Cmd+S anywhere in the editor interface (the canvas has its own keymap).
  useEffect(() => {
    const h = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  /** Replace the editor content with the latest saved version (after restore or on request). */
  const reloadLatest = useCallback(async (): Promise<AppError | null> => {
    if (projectId === null) return appError("NOT_FOUND");
    const r = await loadSaved(projectId);
    if (!r.ok) return r.error;
    for (const a of r.initial.assets) registry.add(a.ref, a.data.data, a.data.mime, a.data.width, a.data.height);
    replaceProject(r.initial.project);
    setName(r.initial.name);
    controller.accept(r.initial.baseline);
    setSavedAt(r.initial.baseline.savedAt);
    setProblem(null);
    setUnsaved(false);
    setAssetVersion((n) => n + 1);
    return null;
  }, [projectId, registry, replaceProject, controller]);

  const restore = useCallback(
    async (revision: RevisionId): Promise<AppError | null> => {
      if (projectId === null) return appError("NOT_FOUND");
      if (!connected) {
        say("info", NEEDS_CONNECTION);
        return appError("CONDUCTOR_UNAVAILABLE");
      }
      const r = await repo.restoreRevision({ projectId, revision, expectedParent: controller.baseline.revision, opId: newOperationId() });
      if (!r.ok) {
        say("danger", r.error.code === "STALE_REVISION" ? "Not restored: this website was changed somewhere else. Open the history again to see the latest versions." : `Not restored. ${r.error.message}`);
        return r.error;
      }
      const e = await reloadLatest();
      if (e !== null) {
        say("danger", `The version was restored, but it could not be shown here. ${e.message}`);
        return e;
      }
      say("success", r.value.status === "unchanged" ? "That version is already the current one; nothing new was saved." : `Restored. It was saved as the newest version at ${time(r.value.revision.savedAt)}; every earlier version is still in the history.`);
      return null;
    },
    [projectId, connected, controller, reloadLatest, say],
  );

  const keepMine = async (): Promise<void> => {
    const r = await controller.rebaseOntoLatest();
    if (!r.ok) {
      say("danger", `Not saved. ${r.error.message}`);
      return;
    }
    await save();
  };
  const discardMine = async (): Promise<void> => {
    const e = await reloadLatest();
    say(e === null ? "success" : "danger", e === null ? "Loaded the latest saved version. Your unsaved changes were discarded." : e.message);
  };

  const images: ImageControls = {
    enabled: connected,
    reason: IMAGES_NEED_CONNECTION,
    available: (sha) => registry.has(sha),
    remove: (c: Component) => {
      c.removeAttributes(["data-asset"]);
      setAssetVersion((n) => n + 1);
      say("success", "Image removed from this element. The stored copy stays in your local Holochain.");
    },
    choose: async (c: Component, file: File) => {
      const p = await prepareImage(file);
      if (!p.ok) {
        say("danger", `Image not added. ${p.error.message}`);
        return;
      }
      const s = await assetRepo.put({ data: p.value.data, mime: p.value.mime, sha256: p.value.sha256 });
      if (!s.ok) {
        say("danger", `Image not added. ${s.error.message}`);
        return;
      }
      registry.add({ sha256: s.value.sha256, locator: s.value.locator }, p.value.data, p.value.mime, p.value.width, p.value.height);
      c.addAttributes({ "data-asset": p.value.sha256 });
      setAssetVersion((n) => n + 1);
      say("success", `Image added (${p.value.width} × ${p.value.height}). ${s.value.deduplicated ? "It was already stored, so no new copy was made." : "Stored privately in your local Holochain."} Save the website to keep this change.`);
    },
  };

  const needsWarning = (projectId === null ? editedSinceOpen : unsaved) || controller.hasUnconfirmedSave;
  // Warn before a reload/close would lose unsaved changes.
  useEffect(() => {
    if (!needsWarning) return;
    const h = (e: BeforeUnloadEvent): void => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [needsWarning]);

  const leave = (): void => {
    if (projectId === null && initial.workspaceId !== null) {
      // Never saved: keep the edits in the tab's temporary workspace (Milestone 2 behaviour).
      const snap = snapshot();
      if (snap !== null) updateWorkspace(initial.workspaceId, { project: snap, hasChanges: editedSinceOpen, name });
      navigate({ name: "websites" });
      return;
    }
    if (needsWarning) setLeaveOpen(true);
    else navigate({ name: "websites" });
  };

  const conn = connectionLabel(connection.phase);
  const saved = projectId !== null;
  const changesText = saving ? "Saving…" : !saved ? (editedSinceOpen ? "Unsaved changes" : "Not saved yet") : unsaved ? "Unsaved changes" : "All changes saved";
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
          <input
            id="project-name"
            className="ow-input ow-toolbar__name"
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => {
              if (initial.workspaceId !== null && !saved) updateWorkspace(initial.workspaceId, { name: name.trim() || "Untitled website" });
            }}
          />
          {saved ? (
            <span className="ow-badge ow-badge--saved" data-testid="storage-badge" title="Saved privately in your local Holochain. Only you can read it.">
              Saved in your local Holochain
            </span>
          ) : (
            <span className="ow-badge ow-badge--temporary" data-testid="storage-badge" title="This website has never been saved. It exists only in this browser tab.">
              Temporary · not saved
            </span>
          )}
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
                <span className="ow-toolbar__label">{d.name}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="ow-toolbar__group ow-toolbar__actions">
          <Button size="sm" variant="secondary" icon="code" onClick={() => setJsonOpen(true)} data-testid="open-json">
            Project JSON
          </Button>
          <Button size="sm" variant="secondary" icon="layers" aria-disabled={saved ? undefined : "true"} data-testid="open-history" onClick={() => (saved ? setHistoryOpen(true) : say("info", "Save the website first. Every save after that is kept in its history."))}>
            History
          </Button>
          <Button size="sm" variant="primary" icon="save" aria-disabled={connected && !saving ? undefined : "true"} aria-describedby="save-reason" data-testid="save-holochain" title="Save (Ctrl+S)" onClick={() => void save()}>
            {saving ? "Saving…" : "Save"}
          </Button>
          <Button size="sm" variant="secondary" icon="eye" data-testid="open-preview" title="Preview the website generated from your current edits" onClick={() => setPreviewOpen(true)}>
            Preview
          </Button>
          <Button size="sm" variant="secondary" icon="export" data-testid="open-export" aria-disabled={connected ? undefined : "true"} title="Export an editable project or website files" onClick={() => (connected ? setExportOpen(true) : say("info", "Connect to your local Holochain to export. Exports are made from saved versions."))}>
            Export
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon="publish"
            aria-disabled={connected && saved ? undefined : "true"}
            data-testid="publish"
            title="Record a signed public release of a saved version (does not host the website)"
            onClick={() => (connected && saved ? setPublishOpen(true) : unavailable(saved ? AVAILABILITY.publish.reason : "Save the website first. Only saved versions can be released."))}
          >
            Publish
          </Button>
          <span id="save-reason" className="ow-visually-hidden">
            {connected ? "Saves privately to your local Holochain. Shortcut: Ctrl+S." : NEEDS_CONNECTION}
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
              Editing at {DEVICES.find((d) => d.id === view.device)?.width} wide. Columns stack on narrow screens. Use Preview to see the generated website at this size.
            </p>
          ) : null}
          <div ref={canvasRef} className="ow-canvas" data-testid="canvas" />
        </main>

        <aside className="ow-propspanel" id="ow-inspector" aria-label="Properties and style" tabIndex={-1}>
          <Inspector editor={editor} selected={view.selected} version={view.version + assetVersion} onResult={onResult} images={images} />
        </aside>
      </div>

      <footer className="ow-statusbar" aria-label="Status">
        <StatusPill tone={conn.tone}>{conn.text}</StatusPill>
        <span data-testid="persistence-status" className="ow-statusbar__item">
          {saved ? `Storage: private, in your local Holochain${savedAt !== null ? ` · last saved ${time(savedAt)}` : ""}` : "Storage: not saved yet (only in this window)"}
        </span>
        <span data-testid="changes-status" className="ow-statusbar__item">
          {changesText}
        </span>
        {lastExport !== null ? (
          <span data-testid="export-status" className="ow-statusbar__item">
            {lastExport.kind === "project" ? "Exported as an editable project" : "Exported as website files"} at {time(lastExport.at)} · not published
          </span>
        ) : null}
        {lastRelease !== null ? (
          <span data-testid="release-status" className="ow-statusbar__item">
            Release recorded at {time(lastRelease.at)} · not hosted
          </span>
        ) : null}
        <span className="ow-statusbar__item">{view.selected !== undefined && view.selected !== editor?.getWrapper() ? `Selected: ${labelOf(view.selected)}` : "Nothing selected"}</span>
        <span className="ow-statusbar__message" role="status" aria-live="polite" data-testid="status-message" data-tone={view.message?.tone ?? "info"}>
          {view.message?.text ?? ""}
        </span>
      </footer>

      <div className="ow-floating-notice">
        {view.blocked > 0 ? (
          <Notice tone="danger" title="Blocked.">
            Content that is not allowed was removed ({view.blocked}).
          </Notice>
        ) : null}
        {!connected && (needsWarning || saved) ? (
          <div data-testid="connection-problem">
            <Notice tone="warning" title="Not connected to your local Holochain.">
              {connection.phase === "conductor-not-ready" ? "The local Holochain service is not running. " : "The connection ended. "}
              Your changes are kept in this window. Nothing is saved anywhere else.{" "}
              <Button size="sm" variant="secondary" onClick={() => setReconnecting(true)} data-testid="open-reconnect">
                Reconnect
              </Button>
            </Notice>
          </div>
        ) : null}
        {problem !== null ? (
          <div data-testid="save-problem" data-kind={problem.kind}>
            {problem.kind === "stale" ? (
              <Notice tone="warning" title="This website was changed somewhere else.">
                Someone saved a newer version (for example in another window) after you opened it. Your changes are still here and nothing was overwritten.
                <div className="ow-inline">
                  <Button size="sm" variant="primary" onClick={() => void keepMine()} data-testid="stale-keep-mine">
                    Save mine as the newest version
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => void discardMine()} data-testid="stale-load-latest">
                    Discard mine and load the latest
                  </Button>
                </div>
              </Notice>
            ) : (
              <Notice tone="danger" title={problem.kind === "unknown" ? "Save not confirmed." : "Not saved."}>
                {problem.error.message} Your changes are still here.{" "}
                {problem.error.code === "SESSION_EXPIRED" || problem.error.code === "SESSION_REQUIRED" || !connected ? (
                  <Button size="sm" variant="secondary" onClick={() => setReconnecting(true)}>
                    Reconnect
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => void save()} data-testid="save-retry">
                    {problem.kind === "unknown" ? "Check and save again" : "Try again"}
                  </Button>
                )}
              </Notice>
            )}
          </div>
        ) : null}
      </div>

      <ProjectJsonDialog open={jsonOpen} editor={editor} onClose={() => setJsonOpen(false)} onApplied={(n) => say("success", `Project JSON applied (${n} elements).`)} />
      <PublishDialog
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        projectId={projectId}
        unsaved={unsaved || controller.hasUnconfirmedSave}
        repo={repo}
        assets={assetRepo}
        onReconnect={() => setReconnecting(true)}
        onPublished={(p) => {
          setLastRelease(p);
          say("success", "Release recorded on this computer. Your website is not hosted yet.");
        }}
      />
      <ExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        projectId={projectId}
        unsaved={unsaved || controller.hasUnconfirmedSave}
        savedAt={savedAt}
        currentRevision={() => controller.baseline.revision}
        repo={repo}
        assets={assetRepo}
        save={save}
        onExported={(d) => {
          setLastExport({ kind: d.kind, at: Date.now() });
          say("success", `${d.kind === "project" ? "Exported as an editable project" : "Exported as website files"}: ${d.filename}. Nothing was published.`);
        }}
      />
      <PreviewDialog open={previewOpen} onClose={() => setPreviewOpen(false)} build={buildPreview} />
      <HistoryDialog open={historyOpen} projectId={projectId} repo={repo} current={controller.baseline.revision} dirty={unsaved} onClose={() => setHistoryOpen(false)} onRestore={restore} />
      <ReconnectDialog open={reconnecting} connection={connection} onClose={() => setReconnecting(false)} />
      <Dialog
        open={leaveOpen}
        title="Leave without saving?"
        onClose={() => setLeaveOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setLeaveOpen(false)}>
              Stay
            </Button>
            <Button variant="ghost" data-testid="leave-discard" onClick={() => navigate({ name: "websites" })}>
              Leave without saving
            </Button>
            <Button
              variant="primary"
              data-testid="leave-save"
              onClick={() =>
                void save().then((ok) => {
                  setLeaveOpen(false);
                  if (ok) navigate({ name: "websites" });
                })
              }
            >
              Save and leave
            </Button>
          </>
        }
      >
        <p>This website has changes that are not saved in your local Holochain. If you leave now, they are lost.</p>
      </Dialog>
    </div>
  );
}
