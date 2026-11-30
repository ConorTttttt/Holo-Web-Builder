/**
 * Connection state for the whole app. Never falls back to anything silently:
 * if the launcher or conductor is unavailable, that is what the UI shows.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { AppError } from "../../../shared/app-errors";
import type { LauncherStatus, PingResult } from "../../../shared/launcher-api";
import { appError } from "../../../shared/app-errors";
import { endSession, establishSession, getStatus, hasSession, pingHolochain, probeLauncher, reconnectWithLaunchLink, takeLaunchSecretFromUrl } from "./client";

export type ConnectionPhase =
  | "checking"
  | "connected" // session valid and conductor running
  | "conductor-not-ready" // session valid, conductor starting/stopped/failed
  | "no-session" // no launch link used in this tab
  | "ended" // session ended or expired
  | "unreachable"; // no launcher API (e.g. static preview), or it stopped

export interface Connection {
  phase: ConnectionPhase;
  status: LauncherStatus | null;
  error: AppError | null;
  lastPing: PingResult | null;
  ping: () => Promise<void>;
  disconnect: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Connect again from a pasted launch link without reloading (keeps unsaved edits). */
  reconnect: (launchLink: string) => Promise<AppError | null>;
}

const POLL_MS = 10_000;

export function useConnection(): Connection {
  const [phase, setPhase] = useState<ConnectionPhase>("checking");
  const [status, setStatus] = useState<LauncherStatus | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [lastPing, setLastPing] = useState<PingResult | null>(null);
  const started = useRef(false);

  const refresh = useCallback(async () => {
    if (!hasSession()) {
      setPhase((p) => (p === "connected" || p === "conductor-not-ready" ? "ended" : p === "checking" ? "no-session" : p));
      return;
    }
    const r = await getStatus();
    if (r.ok) {
      setStatus(r.value);
      setError(null);
      setPhase(r.value.conductor === "running" ? "connected" : "conductor-not-ready");
    } else {
      setError(r.error);
      setStatus(null);
      setPhase(r.error.code === "SESSION_EXPIRED" || r.error.code === "SESSION_REQUIRED" ? "ended" : "unreachable");
    }
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const secret = takeLaunchSecretFromUrl();
      if (secret !== null) {
        const r = await establishSession(secret);
        if (!r.ok) {
          setError(r.error);
          setPhase(r.error.code === "LAUNCHER_UNREACHABLE" ? "unreachable" : "no-session");
          return;
        }
        await refresh();
        return;
      }
      // No launch link: distinguish "launcher running, not connected" from "no launcher".
      if (await probeLauncher()) {
        setPhase("no-session");
      } else {
        setError(appError("LAUNCHER_UNREACHABLE"));
        setPhase("unreachable");
      }
    })();
  }, [refresh]);

  useEffect(() => {
    const t = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(t);
  }, [refresh]);

  const ping = useCallback(async () => {
    const r = await pingHolochain();
    if (r.ok) {
      setLastPing(r.value);
      setError(null);
    } else {
      setLastPing(null);
      setError(r.error);
    }
    await refresh();
  }, [refresh]);

  const disconnect = useCallback(async () => {
    await endSession();
    setStatus(null);
    setLastPing(null);
    setPhase("ended");
  }, []);

  const reconnect = useCallback(
    async (launchLink: string): Promise<AppError | null> => {
      const r = await reconnectWithLaunchLink(launchLink);
      if (!r.ok) {
        setError(r.error);
        return r.error;
      }
      setError(null);
      await refresh();
      return null;
    },
    [refresh],
  );

  return { phase, status, error, lastPing, ping, disconnect, refresh, reconnect };
}

export function connectionLabel(phase: ConnectionPhase): { tone: "success" | "warning" | "danger" | "neutral"; text: string } {
  switch (phase) {
    case "checking":
      return { tone: "neutral", text: "Checking local connection…" };
    case "connected":
      return { tone: "success", text: "Local Holochain connected" };
    case "conductor-not-ready":
      return { tone: "warning", text: "Local Holochain not ready" };
    case "no-session":
      return { tone: "neutral", text: "Not connected to Holochain" };
    case "ended":
      return { tone: "warning", text: "Connection ended" };
    case "unreachable":
      return { tone: "danger", text: "Local Holochain unavailable" };
  }
}
