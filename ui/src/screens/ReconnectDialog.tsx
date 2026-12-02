/**
 * Reconnect without reloading: paste a new launch link from the launcher
 * terminal. Unsaved editor changes stay in this window. The link is used once
 * and never stored.
 */
import { useState, type ReactNode } from "react";
import type { Connection } from "../launcher/useConnection";
import { Button, Dialog, Field, Notice } from "../ui/primitives";

export function ReconnectDialog({ open, connection, onClose, onReconnected }: { open: boolean; connection: Connection; onClose: () => void; /** Called once after a SUCCESSFUL reconnect. */ onReconnected?: () => void }): ReactNode {
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (): Promise<void> => {
    setBusy(true);
    const e = await connection.reconnect(link);
    setBusy(false);
    setLink("");
    if (e === null) {
      setError(null);
      onClose();
      onReconnected?.();
    } else setError(e.message);
  };
  return (
    <Dialog
      open={open}
      title="Reconnect to your local Holochain"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || link.trim() === ""} onClick={() => void submit()} data-testid="reconnect-confirm">
            Reconnect
          </Button>
        </>
      }
    >
      <Notice tone="info">Your unsaved changes stay in this window while you reconnect.</Notice>
      <Field label="Launch link" hint="Press Enter in the launcher terminal for a new link, then paste it here. Each link works once." error={error}>
        {({ id, describedBy, invalid }) => (
          <input
            id={id}
            className="ow-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            value={link}
            data-testid="reconnect-link"
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && link.trim() !== "" && void submit()}
          />
        )}
      </Field>
    </Dialog>
  );
}
