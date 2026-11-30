import { useState, type ReactNode } from "react";
import type { Route } from "../App";
import { AVAILABILITY } from "../domain/unavailable";
import type { Connection } from "../launcher/useConnection";
import { Button, Dialog, Field, Icon, Notice } from "../ui/primitives";
import { createTemporaryWorkspace, discardWorkspace, useTemporaryWorkspaces } from "../workspace/temporaryWorkspaces";
import { AppHeader } from "./AppHeader";

export function DashboardScreen({ connection, navigate }: { connection: Connection; navigate: (r: Route) => void }): ReactNode {
  const workspaces = useTemporaryWorkspaces();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [template, setTemplate] = useState<"blank" | "example">("example");

  const create = (): void => {
    const ws = createTemporaryWorkspace(name, template);
    setCreating(false);
    setName("");
    navigate({ name: "editor", workspaceId: ws.id });
  };

  return (
    <div className="ow-page">
      <AppHeader current="websites" connection={connection} navigate={navigate} />
      <main id="main" className="ow-page__main">
        <div className="ow-page__heading">
          <div>
            <h1>Your websites</h1>
            <p className="ow-muted">Create a website and edit it visually.</p>
          </div>
          <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
            Create website
          </Button>
        </div>

        <section aria-labelledby="saved-heading" className="ow-section-block">
          <h2 id="saved-heading" className="ow-section-block__title">
            Saved websites
          </h2>
          <div className="ow-empty" data-testid="saved-websites-empty">
            <Icon name="save" />
            <div>
              <p>
                <strong>No saved websites yet.</strong>
              </p>
              <p className="ow-muted">{AVAILABILITY.saveToHolochain.reason} Until then, nothing you create here is saved.</p>
            </div>
          </div>
        </section>

        <section aria-labelledby="temp-heading" className="ow-section-block">
          <h2 id="temp-heading" className="ow-section-block__title">
            Temporary workspaces <span className="ow-badge ow-badge--temporary">Not saved</span>
          </h2>
          <p className="ow-muted ow-section-block__intro">Temporary workspaces live only in this browser tab. They are lost when you reload or close it.</p>
          {workspaces.length === 0 ? (
            <p className="ow-muted" data-testid="no-temporary-workspaces">
              No temporary workspaces. Use <strong>Create website</strong> to try the editor.
            </p>
          ) : (
            <ul className="ow-site-list" aria-label="Temporary workspaces">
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
                    <Button variant="primary" size="sm" onClick={() => navigate({ name: "editor", workspaceId: w.id })} aria-label={`Open ${w.name} in the editor`}>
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
              Create temporary workspace
            </Button>
          </>
        }
      >
        <Notice tone="warning" title="This website will not be saved.">
          {AVAILABILITY.saveToHolochain.reason} For now it opens in a temporary workspace in this browser tab and is lost when you reload or close the tab.
        </Notice>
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
    </div>
  );
}
