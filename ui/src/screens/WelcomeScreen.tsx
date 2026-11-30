import type { ReactNode } from "react";
import type { Route } from "../App";
import type { Connection } from "../launcher/useConnection";
import { Button } from "../ui/primitives";
import { Brand, ConnectionPill } from "./AppHeader";

export function WelcomeScreen({ connection, navigate }: { connection: Connection; navigate: (r: Route) => void }): ReactNode {
  return (
    <div className="ow-welcome">
      <header className="ow-welcome__top">
        <Brand />
        <ConnectionPill connection={connection} />
      </header>
      <main id="main" className="ow-welcome__main">
        <h1 className="ow-welcome__title">Build something that&apos;s yours.</h1>
        <p className="ow-welcome__lead">Create websites that you own, control and can publish anywhere.</p>
        <div className="ow-welcome__actions">
          <Button variant="primary" size="lg" onClick={() => navigate({ name: "websites" })}>
            Get started
          </Button>
        </div>
        <ul className="ow-welcome__points" aria-label="What OpenWeb Studio is for">
          <li>
            <strong>Visual editing.</strong> Arrange headings, text, buttons and columns without writing code.
          </li>
          <li>
            <strong>Local first.</strong> Your work stays on your computer, in your own Holochain. No account needed.
          </li>
          <li>
            <strong>Yours to take anywhere.</strong> Export and host your website wherever you choose (coming in a later version).
          </li>
        </ul>
        <p className="ow-welcome__note ow-muted">This is an early development preview. Saving, exporting and publishing are not available yet.</p>
      </main>
    </div>
  );
}
