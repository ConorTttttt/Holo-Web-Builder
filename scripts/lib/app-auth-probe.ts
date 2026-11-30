/**
 * Precise app-interface authentication probe (development and test use).
 *
 * Why this exists (Milestone 1 finding F7, root-caused in Milestone 2):
 * `WsClient.authenticate()` in @holochain/client 0.21.1 resolves after a fixed
 * 10 ms unless the socket closes within those 10 ms. The conductor (0.7.1)
 * rejects a bad token by *dropping the connection without an error frame*. When
 * that rejection takes longer than 10 ms (load, just after a restart), the
 * client reports success, then the next request fails with
 * `ClientClosedWithPendingRequests`. The restriction held; the client just
 * mis-labelled it.
 *
 * This probe sends the `authenticate` frame itself and classifies the outcome:
 * - `rejected`: the socket opened, the token was sent, and the conductor closed
 *   the connection (its documented rejection behaviour);
 * - `accepted`: an `app_info` request after authentication was answered;
 * - `timeout`: neither happened before the deadline. INCONCLUSIVE: never treat
 *   this as proof that a restriction holds;
 * - `connect_failed`: the WebSocket could not be opened (e.g. HTTP 400 for a
 *   foreign Origin, or the conductor is not listening).
 *
 * Callers should confirm a `rejected` result with a control probe using a fresh
 * valid token, so a conductor crash cannot be mistaken for a rejection.
 *
 * The token is never logged or returned.
 */
import { decode, encode } from "@msgpack/msgpack";
import WebSocket from "ws";
import { classifyError, type AppError } from "../../shared/app-errors.ts";

export type AuthProbeOutcome =
  | { kind: "rejected"; closeCode: number; latencyMs: number }
  | { kind: "accepted"; latencyMs: number }
  | { kind: "timeout"; latencyMs: number }
  | { kind: "connect_failed"; error: AppError; httpStatus?: number };

export async function probeAppToken(
  url: string,
  origin: string,
  token: Uint8Array | number[],
  timeoutMs: number,
): Promise<AuthProbeOutcome> {
  const socket = new WebSocket(url, { origin });
  let httpStatus: number | undefined;
  socket.once("unexpected-response", (_req, res) => {
    httpStatus = res.statusCode;
    socket.terminate();
  });

  const opened = await new Promise<boolean>((resolve) => {
    socket.once("open", () => resolve(true));
    socket.once("error", () => resolve(false));
    socket.once("close", () => resolve(false));
  });
  if (!opened) {
    socket.terminate();
    const e = { name: "ConnectionError", message: httpStatus !== undefined ? `Unexpected server response: ${httpStatus}` : "ECONNREFUSED" };
    const out: AuthProbeOutcome = { kind: "connect_failed", error: classifyError(e, "app.auth_probe") };
    return httpStatus === undefined ? out : { ...out, httpStatus };
  }

  const started = performance.now();
  return await new Promise<AuthProbeOutcome>((resolve) => {
    let settled = false;
    const finish = (o: AuthProbeOutcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeAllListeners("message");
      if (socket.readyState === WebSocket.OPEN) socket.close(1000);
      resolve(o);
    };
    const timer = setTimeout(() => finish({ kind: "timeout", latencyMs: performance.now() - started }), timeoutMs);
    socket.once("close", (code: number) => finish({ kind: "rejected", closeCode: code, latencyMs: performance.now() - started }));
    socket.on("message", (raw: Buffer) => {
      try {
        const msg = decode(raw) as { type?: string; id?: number };
        if (msg.type === "response" && msg.id === 0) finish({ kind: "accepted", latencyMs: performance.now() - started });
      } catch {
        /* ignore undecodable frames; the deadline still applies */
      }
    });
    socket.send(encode({ type: "authenticate", data: encode({ token }) }));
    // Requests sent before the conductor finishes authenticating are queued by the
    // socket; if authentication fails the conductor drops the connection instead.
    socket.send(encode({ id: 0, type: "request", data: encode({ type: "app_info", value: null }) }));
  });
}
