import { useState, type ReactNode } from "react";
import type { Route } from "../App";
import { AVAILABILITY } from "../domain/unavailable";
import type { Connection } from "../launcher/useConnection";
import { Button, Notice } from "../ui/primitives";
import { AppHeader } from "./AppHeader";

export function SettingsScreen({ connection, navigate }: { connection: Connection; navigate: (r: Route) => void }): ReactNode {
  const [busy, setBusy] = useState(false);
  const s = connection.status;
  const canTest = connection.phase === "connected" || connection.phase === "conductor-not-ready";

  return (
    <div className="ow-page">
      <AppHeader current="settings" connection={connection} navigate={navigate} />
      <main id="main" className="ow-page__main">
        <div className="ow-page__heading">
          <div>
            <h1>Settings</h1>
            <p className="ow-muted">Local connection and development information.</p>
          </div>
        </div>

        <section className="ow-card ow-settings" aria-labelledby="conn-heading">
          <h2 id="conn-heading">Local Holochain connection</h2>
          {connection.phase === "no-session" || connection.phase === "ended" ? (
            <Notice tone="info" title="Not connected.">
              To connect, start the development launcher (<code className="ow-mono">npm run dev:launcher</code>) and open the launch link it shows. Each link works once. The editor still works without a connection, but only in temporary workspaces.
            </Notice>
          ) : null}
          {connection.phase === "unreachable" ? (
            <Notice tone="danger" title="Local Holochain unavailable.">
              {connection.error?.message ?? "The launcher could not be reached."}
            </Notice>
          ) : null}
          <dl className="ow-deflist" data-testid="connection-details">
            <dt>Launcher</dt>
            <dd>{s ? "Development launcher (not for production use)" : "—"}</dd>
            <dt>Holochain service</dt>
            <dd data-testid="conductor-state">{s ? { starting: "Starting", running: "Running", stopped: "Stopped", failed: "Failed to start" }[s.conductor] : "—"}</dd>
            <dt>Network</dt>
            <dd>{s ? "Isolated: project-owned, this computer only (no public servers)" : "—"}</dd>
            <dt>Permitted actions</dt>
            <dd className="ow-mono">{s ? s.allowedFunctions.join(", ") : "—"}</dd>
            <dt>Saving websites</dt>
            <dd data-testid="persistence-info">{s ? "Privately on your own Holochain source chain, on this computer. Network peers cannot read your drafts or images, but can see when you save and how much. Not encrypted on this computer's disk." : "—"}</dd>
            <dt>Data format (DNA)</dt>
            <dd className="ow-mono">{s?.dnaHash ?? "—"}</dd>
          </dl>
          <div className="ow-settings__actions">
            <Button
              variant="primary"
              disabled={!canTest || busy}
              onClick={async () => {
                setBusy(true);
                await connection.ping();
                setBusy(false);
              }}
            >
              Test Holochain connection
            </Button>
            <Button variant="secondary" disabled={!canTest} onClick={() => void connection.disconnect()}>
              Disconnect this window
            </Button>
          </div>
          <div aria-live="polite" data-testid="ping-result">
            {connection.lastPing ? (
              <Notice tone="success" title="Holochain responded.">
                Round trip {connection.lastPing.roundTripMs} ms · agent <span className="ow-mono">{connection.lastPing.agentShort}</span> · DNA <span className="ow-mono">{connection.lastPing.dnaName}</span>. This was a real signed call to your local Holochain service; nothing was stored.
              </Notice>
            ) : null}
            {connection.error && connection.phase !== "unreachable" ? (
              <Notice tone="danger" title="Connection problem.">
                {connection.error.message}
              </Notice>
            ) : null}
          </div>
        </section>

        <section className="ow-card ow-settings" aria-labelledby="about-heading">
          <h2 id="about-heading">About this build</h2>
          <p>OpenWeb Studio development preview (Milestone 4: editable project backups and website files). Working name. Not for production use.</p>
          <ul className="ow-muted">
            <li>Editable project: a backup you can import into OpenWeb Studio on this or another computer and keep editing. It contains the website, not your Holochain identity or earlier versions.</li>
            <li>Website files: plain HTML, CSS and images that you can host anywhere. Exporting does not publish or host anything.</li>
            <li>{AVAILABILITY.publish.reason}</li>
          </ul>
        </section>
      </main>
    </div>
  );
}
