/**
 * Honest status after an import attempt did not finish (shared by Import project and Import
 * website). Three situations are kept apart:
 * - confirmed: the website was certainly not created (images stage, or the launcher refused the
 *   request before any write) → "No website was added";
 * - unknown: the reply was lost (launcher stopped, connection reset, timeout) → never claim
 *   either way; offer to check the person's websites for this attempt's site id;
 * - disconnected: this window's session ended (another window took it over, or the launcher
 *   restarted) → reconnect in place; the selected files and the attempt are kept, so retrying can
 *   never add a second website.
 * Once an attempt has been "unknown", it stays unknown until a check settles it.
 */
import type { ReactNode } from "react";
import type { AppError } from "../../../shared/app-errors";
import { Button, Notice } from "../ui/primitives";

export type AttemptStatus = { kind: "confirmed-not-added"; message: string } | { kind: "unknown"; message: string } | { kind: "disconnected"; everUnknown: boolean } | { kind: "absent-after-check" } | { kind: "checking" };

// Only an ended session is "disconnected". An unreachable launcher or a reset connection leaves the
// outcome unknown instead (checking the websites is the next step, not reconnecting).
const DISCONNECTED: ReadonlySet<string> = new Set(["SESSION_REQUIRED", "SESSION_EXPIRED"]);
export const isDisconnected = (e: AppError | undefined): boolean => e !== undefined && DISCONNECTED.has(e.code);

/** Derive the status of a failed attempt; `everUnknown` makes "unknown" sticky for the attempt. */
export function attemptStatus(failure: { message: string; error?: AppError; outcome: "not-created" | "unknown" }, everUnknown: boolean): AttemptStatus {
  if (isDisconnected(failure.error)) return { kind: "disconnected", everUnknown: everUnknown || failure.outcome === "unknown" };
  if (everUnknown || failure.outcome === "unknown") return { kind: "unknown", message: failure.message };
  return { kind: "confirmed-not-added", message: failure.message };
}

export function ImportOutcome({ status, onCheck, onReconnect }: { status: AttemptStatus; onCheck: () => void; onReconnect: () => void }): ReactNode {
  switch (status.kind) {
    case "checking":
      return (
        <p role="status" data-testid="import-checking-outcome">
          Checking your websites…
        </p>
      );
    case "confirmed-not-added":
      return (
        <div data-testid="import-failed" data-outcome="not-added">
          <Notice tone="danger" title="The import did not finish.">
            {status.message} No website was added. Try again: images that were already stored are reused, and the website is added only once.
          </Notice>
        </div>
      );
    case "absent-after-check":
      return (
        <div data-testid="import-failed" data-outcome="not-added">
          <Notice tone="info" title="The website was not added.">
            Your websites were checked: this import is not among them. Try again to add it.
          </Notice>
        </div>
      );
    case "unknown":
      return (
        <div data-testid="import-failed" data-outcome="unknown">
          <Notice tone="warning" title="We could not confirm whether the website was added.">
            {status.message} The reply was lost, so the website may or may not have been created. Check your websites first. Trying again is also safe: this import can never add a second copy.
          </Notice>
          <Button size="sm" variant="secondary" onClick={onCheck} data-testid="import-check">
            Check my websites
          </Button>
        </div>
      );
    case "disconnected":
      return (
        <div data-testid="import-failed" data-outcome="disconnected">
          <Notice tone="warning" title="This window is not connected to your local Holochain.">
            {status.everUnknown ? "We could not confirm whether the website was added. " : ""}Your import is kept in this window. Reconnect, then continue: the website is added at most once.
          </Notice>
          <Button size="sm" variant="secondary" onClick={onReconnect} data-testid="import-reconnect">
            Reconnect
          </Button>
        </div>
      );
  }
}
