/**
 * Milestone 6: hosting options for a recorded release, stated honestly. Nothing here
 * deploys: the only implemented hosting path is the command-line development preview
 * (docs/hosting/deployment-protocol.md). Holo options show their real status only.
 */
import type { ReactNode } from "react";
import { PROVIDER_CATALOGUE, type ProviderAvailability } from "../../../shared/hosting-providers";
import { StatusPill } from "../ui/primitives";

const TONE: Record<ProviderAvailability, "success" | "warning" | "neutral"> = {
  available: "success",
  "available-development-preview": "warning",
  "not-available": "neutral",
  unverified: "neutral",
};

export function HostingOptions(): ReactNode {
  return (
    <section className="ow-hosting" aria-labelledby="ow-hosting-title" data-testid="hosting-options">
      <h3 id="ow-hosting-title" className="ow-hosting__title">
        Hosting this release
      </h3>
      <ul className="ow-hosting__list">
        {PROVIDER_CATALOGUE.map((p) => (
          <li key={p.id} className="ow-hosting__item" data-testid={`hosting-option-${p.id}`} data-availability={p.availability}>
            <div className="ow-hosting__head">
              <strong>{p.name}</strong> <StatusPill tone={TONE[p.availability]}>{p.label}</StatusPill>
            </div>
            <p className="ow-muted">{p.summary}</p>
            {p.id === "self-hosted" ? (
              <details className="ow-hosting__details" data-testid="hosting-cli">
                <summary>How a host deploys it (developers)</summary>
                <p className="ow-muted">The host uses the release, public website, network and publisher values above, and its own publishing peer:</p>
                <pre className="ow-mono ow-hosting__cmd">
                  {"node scripts/openweb-host.ts observe …\nnode scripts/openweb-host.ts deploy …\nnode scripts/openweb-host.ts verify-served …"}
                </pre>
                <p className="ow-muted">A website counts as hosted only after the served files have been checked over HTTP, and only for that address and time.</p>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
