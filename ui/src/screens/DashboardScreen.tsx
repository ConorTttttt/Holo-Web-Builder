import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { AppError } from "../../../shared/app-errors";
import type { Route } from "../App";
import { holochainProjectRepository } from "../domain/holochain";
import type { ProjectSummary } from "../domain/types";
import { AVAILABILITY } from "../domain/unavailable";
import type { Connection } from "../launcher/useConnection";
import { Button, Dialog, Field, Icon, Notice } from "../ui/primitives";
import { createTemporaryWorkspace, discardWorkspace, useTemporaryWorkspaces } from "../workspace/temporaryWorkspaces";
import { AppHeader } from "./AppHeader";
import { ImportDialog } from "./ImportDialog";
import { ImportWebsiteDialog } from "./ImportWebsiteDialog";
import { VerifyDialog } from "../publishing/VerifyDialog";
import { ReconnectDialog } from "./ReconnectDialog";

type SavedState = { state: "not-connected" } | { state: "loading" } | { state: "error"; error: AppError } | { state: "ready"; sites: ProjectSummary[] };

const when = (ms: number): string => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Saved websites, discovered from the owner's own source chain (never fabricated). */
function useSavedWebsites(connected: boolean): { saved: SavedState; reload: () => void } {
  const [saved, setSaved] = useState<SavedState>({ state: connected ? "loading" : "not-connected" });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!connected) {
      setSaved({ state: "not-connected" });
      return;
    }
    let live = true;
    setSaved({ state: "loading" });
    void holochainProjectRepository.list().then((r) => {
      if (live) setSaved(r.ok ? { state: "ready", sites: r.value } : { state: "error", error: r.error });
    });
    return () => {
      live = false;
    };
  }, [connected, n]);
  return { saved, reload: useCallback(() => setN((x) => x + 1), []) };
}

export function DashboardScreen({ connection, navigate }: { connection: Connection; navigate: (r: Route) => void }): ReactNode {
  const workspaces = useTemporaryWorkspaces();
  const connected = connection.phase === "connected";
  const { saved, reload } = useSavedWebsites(connected);
  const [creating, setCreating] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importingSite, setImportingSite] = useState(false);
  // Website import (IMP-1A) is offered only when the launcher enables it; when it is enabled but a
  // required protection is missing, the dialog explains that (fail closed, no fallback).
  const siteImport = connection.status?.siteImport;
  const offerSiteImport = siteImport !== undefined && siteImport.reason !== "disabled";
  const [name, setName] = useState("");
  const [template, setTemplate] = useState<"blank" | "example">("example");

  const create = (): void => {
    const ws = createTemporaryWorkspace(name, template);
    setCreating(false);
    setName("");
    navigate({ name: "editor", target: { kind: "workspace", id: ws.id } });
  };

  return (
    <div className="ow-page">
      <AppHeader current="websites" connection={connection} navigate={navigate} />
      <main id="main" className="ow-page__main">
        <div className="ow-page__heading">
          <div>
            <h1>Your websites</h1>
            <p className="ow-muted">Create a website, edit it visually, and save it privately on this computer.</p>
          </div>
          <div className="ow-inline ow-inline--wrap">
            <Button
              variant="secondary"
              icon="upload"
              data-testid="import-open"
              aria-disabled={connected && saved.state === "ready" ? undefined : "true"}
              title="Add a website from an editable project file (.openweb)"
              onClick={() => (connected && saved.state === "ready" ? setImporting(true) : setReconnecting(connected ? false : true))}
            >
              Import project
            </Button>
            {offerSiteImport ? (
              <Button
                variant="secondary"
                icon="upload"
                data-testid="import-website-open"
                aria-disabled={connected && saved.state === "ready" ? undefined : "true"}
                title="Create a website from HTML, CSS, a ZIP archive or a Google Stitch export"
                onClick={() => (connected && saved.state === "ready" ? setImportingSite(true) : setReconnecting(connected ? false : true))}
              >
                Import website
              </Button>
            ) : null}
            <Button
              variant="secondary"
              icon="check"
              data-testid="verify-open"
              aria-disabled={connected ? undefined : "true"}
              title="Check website files against a recorded release"
              onClick={() => (connected ? setVerifying(true) : setReconnecting(true))}
            >
              Verify website files
            </Button>
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              Create website
            </Button>
          </div>
        </div>

        <section aria-labelledby="saved-heading" className="ow-section-block" aria-busy={saved.state === "loading"}>
          <h2 id="saved-heading" className="ow-section-block__title">
            Saved websites <span className="ow-badge ow-badge--saved">Private · in your local Holochain</span>
          </h2>
          {saved.state === "not-connected" ? (
            <div className="ow-empty" data-testid="saved-websites-unavailable">
              <Icon name="info" />
              <div>
                <p>
                  <strong>Not connected to your local Holochain.</strong>
                </p>
                <p className="ow-muted">Your saved websites are stored there, so they cannot be listed right now. Nothing is shown rather than guessing.</p>
                {connection.phase === "ended" || connection.phase === "no-session" ? (
                  <Button size="sm" variant="secondary" onClick={() => setReconnecting(true)}>
                    Reconnect
                  </Button>
                ) : null}
              </div>
            </div>
          ) : saved.state === "loading" ? (
            <p className="ow-muted" role="status" data-testid="saved-websites-loading">
              Loading your saved websites…
            </p>
          ) : saved.state === "error" ? (
            <div data-testid="saved-websites-error">
              <Notice tone="danger" title="Your saved websites could not be listed.">
                {saved.error.message}{" "}
                <Button size="sm" variant="secondary" onClick={reload}>
                  Try again
                </Button>
              </Notice>
            </div>
          ) : saved.sites.length === 0 ? (
            <div className="ow-empty" data-testid="saved-websites-empty">
              <Icon name="save" />
              <div>
                <p>
                  <strong>No saved websites yet.</strong>
                </p>
                <p className="ow-muted">Use Create website, then choose Save in the editor. Your website is stored privately in your local Holochain and listed here.</p>
              </div>
            </div>
          ) : (
            <>
              <ul className="ow-site-list" aria-label="Saved websites">
                {saved.sites.map((s) => (
                  <li key={s.id} className="ow-site-card" data-testid="site-card">
                    <div className="ow-site-card__thumb" aria-hidden="true">
                      <Icon name="grid" />
                    </div>
                    <div className="ow-site-card__body">
                      <h3 className="ow-site-card__name">{s.name}</h3>
                      <p className="ow-muted" data-testid="site-card-saved">
                        {s.lastSavedAt !== null ? `Last saved ${when(s.lastSavedAt)}` : `Created ${when(s.createdAt)}; no content saved yet`} · {s.revisionCount === 1 ? "1 saved version" : `${s.revisionCount} saved versions`}
                      </p>
                    </div>
                    <div className="ow-site-card__actions">
                      <Button variant="primary" size="sm" onClick={() => navigate({ name: "editor", target: { kind: "site", id: s.id } })} aria-label={`Open ${s.name}`} data-testid="site-open">
                        Open
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="ow-muted ow-section-block__intro">{AVAILABILITY.deleteWebsite.reason}</p>
            </>
          )}
        </section>

        <section aria-labelledby="temp-heading" className="ow-section-block">
          <h2 id="temp-heading" className="ow-section-block__title">
            Not saved yet <span className="ow-badge ow-badge--temporary">Temporary</span>
          </h2>
          <p className="ow-muted ow-section-block__intro">New websites stay only in this browser tab until you save them. They are lost if you reload or close the tab before saving.</p>
          {workspaces.length === 0 ? (
            <p className="ow-muted" data-testid="no-temporary-workspaces">
              Nothing unsaved. Use <strong>Create website</strong> to start a new one.
            </p>
          ) : (
            <ul className="ow-site-list" aria-label="Websites not saved yet">
              {workspaces.map((w) => (
                <li key={w.id} className="ow-site-card" data-testid="workspace-card">
                  <div className="ow-site-card__thumb" aria-hidden="true">
                    <Icon name="grid" />
                  </div>
                  <div className="ow-site-card__body">
                    <h3 className="ow-site-card__name">{w.name}</h3>
                    <p className="ow-muted">
                      <span className="ow-badge ow-badge--temporary">Temporary</span> {w.hasChanges ? "Unsaved changes" : "No changes yet"} · created {new Date(w.createdAt).toLocaleTimeString()}
                    </p>
                  </div>
                  <div className="ow-site-card__actions">
                    <Button variant="primary" size="sm" onClick={() => navigate({ name: "editor", target: { kind: "workspace", id: w.id } })} aria-label={`Open ${w.name} in the editor`}>
                      Open editor
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => discardWorkspace(w.id)} aria-label={`Discard temporary workspace ${w.name}`}>
                      Discard
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <Dialog
        open={creating}
        title="Create a website"
        onClose={() => setCreating(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={create} data-testid="create-confirm">
              Create website
            </Button>
          </>
        }
      >
        {connected ? (
          <Notice tone="info" title="Saved when you choose Save.">
            The website opens in the editor. Choose Save (or press Ctrl+S) to store it privately in your local Holochain. Until then it exists only in this tab.
          </Notice>
        ) : (
          <Notice tone="warning" title="Not connected to your local Holochain.">
            You can try the editor, but this website cannot be saved until you connect. It exists only in this tab and is lost when you reload or close it.
          </Notice>
        )}
        <Field label="Website name" hint="You can change this later.">
          {({ id, describedBy }) => <input id={id} className="ow-input" value={name} maxLength={120} placeholder="My website" aria-describedby={describedBy} onChange={(e) => setName(e.target.value)} autoFocus />}
        </Field>
        <fieldset className="ow-choice">
          <legend className="ow-field__label">Start from</legend>
          <label>
            <input type="radio" name="template" checked={template === "example"} onChange={() => setTemplate("example")} /> Example layout (heading, text, button and columns)
          </label>
          <label>
            <input type="radio" name="template" checked={template === "blank"} onChange={() => setTemplate("blank")} /> Blank page
          </label>
        </fieldset>
      </Dialog>
      <ImportDialog
        connection={connection}
        open={importing}
        onClose={() => setImporting(false)}
        existing={saved.state === "ready" ? saved.sites : []}
        onImported={(id) => {
          setImporting(false);
          navigate({ name: "editor", target: { kind: "site", id } });
        }}
      />
      <ImportWebsiteDialog
        connection={connection}
        open={importingSite}
        onClose={() => setImportingSite(false)}
        existing={saved.state === "ready" ? saved.sites : []}
        onImported={(id) => {
          setImportingSite(false);
          navigate({ name: "editor", target: { kind: "site", id } });
        }}
      />
      <VerifyDialog open={verifying} onClose={() => setVerifying(false)} />
      <ReconnectDialog open={reconnecting} connection={connection} onClose={() => setReconnecting(false)} />
    </div>
  );
}
