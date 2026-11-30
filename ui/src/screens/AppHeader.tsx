import type { ReactNode } from "react";
import type { Route } from "../App";
import { connectionLabel, type Connection } from "../launcher/useConnection";
import { Icon, StatusPill } from "../ui/primitives";

export function Brand(): ReactNode {
  return (
    <span className="ow-brand">
      <span className="ow-brand__mark" aria-hidden="true">
        <Icon name="logo" />
      </span>
      <span className="ow-brand__name">OpenWeb Studio</span>
      <span className="ow-badge ow-badge--dev" title="Development build: not for production use">
        Dev preview
      </span>
    </span>
  );
}

export function ConnectionPill({ connection }: { connection: Connection }): ReactNode {
  const { tone, text } = connectionLabel(connection.phase);
  return (
    <span role="status" aria-live="polite" data-testid="connection-status">
      <StatusPill tone={tone}>{text}</StatusPill>
    </span>
  );
}

export function AppHeader({ current, connection, navigate }: { current: "websites" | "settings"; connection: Connection; navigate: (r: Route) => void }): ReactNode {
  return (
    <header className="ow-appbar">
      <a className="ow-skip-link" href="#main">
        Skip to main content
      </a>
      <Brand />
      <nav aria-label="Main" className="ow-appbar__nav">
        {(["websites", "settings"] as const).map((n) => (
          <a
            key={n}
            href={n === "websites" ? "/websites" : "/settings"}
            className="ow-appbar__link"
            aria-current={current === n ? "page" : undefined}
            onClick={(e) => {
              e.preventDefault();
              navigate({ name: n });
            }}
          >
            {n === "websites" ? "Websites" : "Settings"}
          </a>
        ))}
      </nav>
      <ConnectionPill connection={connection} />
    </header>
  );
}
