/**
 * Contract between the browser UI and the development launcher's JSON API.
 * Development only (see docs/security/dev-launcher.md). All endpoints are POST,
 * same-origin, JSON, and (except /api/session) require a Bearer session token.
 */
import type { AppError } from "./app-errors.ts";

export const API_PATHS = {
  session: "/api/session",
  sessionEnd: "/api/session/end",
  status: "/api/status",
  ping: "/api/holochain/ping",
} as const;

export interface SessionRequest {
  launchSecret: string;
}
export interface SessionResponse {
  sessionToken: string;
  idleTimeoutSeconds: number;
}

export type ConductorState = "starting" | "running" | "stopped" | "failed";

export interface LauncherStatus {
  /** Always "development": this launcher is not the production architecture. */
  launcher: "development";
  conductor: ConductorState;
  /** Isolated, project-owned loopback bootstrap/relay; never public services. */
  network: "loopback-isolated";
  appInstalled: boolean;
  /** Zome functions the session's signing capability allows (minimum set). */
  allowedFunctions: string[];
  /** Project persistence in Holochain arrives in Milestone 3. */
  projectPersistence: "not-available";
}

export interface PingResult {
  roundTripMs: number;
  /** Shortened public agent key (public information). */
  agentShort: string;
  dnaName: string;
}

export type ApiResponse<T> = { ok: true; value: T } | { ok: false; error: AppError };

/** Upper bound for any API request body. */
export const MAX_API_BODY_BYTES = 4096;
/** Launch secret and session token: 32 random bytes, base64url (43 chars). */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
