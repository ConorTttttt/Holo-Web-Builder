/**
 * Browser client for the development launcher API.
 *
 * - The session token lives only in this module's closure: never in
 *   localStorage/sessionStorage/cookies, never on `window`. Reloading the page
 *   ends the session (open a new launch link).
 * - `fetch` is captured when this module first loads (before any editor canvas
 *   exists), so later monkey-patching of window.fetch cannot intercept the
 *   Authorization header.
 * - Responses are untrusted: errors are rebuilt from the local catalogue.
 */
import { appError, classifyError, parseAppError, type AppError, type Result } from "../../../shared/app-errors";
import { API_PATHS, TOKEN_PATTERN, type LauncherStatus, type PingResult, type SessionResponse } from "../../../shared/launcher-api";

const nativeFetch: typeof fetch = window.fetch.bind(window);
let sessionToken: string | null = null;

export function hasSession(): boolean {
  return sessionToken !== null;
}

async function post<T>(path: string, body: unknown, auth: boolean): Promise<Result<T>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (auth) {
    if (sessionToken === null) return { ok: false, error: appError("SESSION_REQUIRED") };
    headers["Authorization"] = `Bearer ${sessionToken}`;
  }
  let res: Response;
  try {
    res = await nativeFetch(path, { method: "POST", headers, body: JSON.stringify(body), credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer" });
  } catch (e) {
    return { ok: false, error: appError("LAUNCHER_UNREACHABLE", { errorName: classifyError(e, "launcher.status").diagnostics?.errorName }) };
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    // Not our launcher (e.g. a static preview server without the API).
    return { ok: false, error: appError("LAUNCHER_UNREACHABLE", { httpStatus: res.status }) };
  }
  if (typeof json === "object" && json !== null && (json as { ok?: unknown }).ok === true && res.ok) {
    return { ok: true, value: (json as { value: T }).value };
  }
  const error: AppError = parseAppError((json as { error?: unknown } | null)?.error);
  if (error.code === "SESSION_EXPIRED" || error.code === "SESSION_REQUIRED") sessionToken = null;
  return { ok: false, error };
}

/** Read and immediately remove `#launch=<secret>` from the address bar. */
export function takeLaunchSecretFromUrl(): string | null {
  const m = /^#launch=([A-Za-z0-9_-]{43})$/.exec(window.location.hash);
  if (window.location.hash.startsWith("#launch=")) {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  return m?.[1] ?? null;
}

export async function establishSession(launchSecret: string): Promise<Result<null>> {
  const r = await post<SessionResponse>(API_PATHS.session, { launchSecret }, false);
  if (!r.ok) return r;
  if (!TOKEN_PATTERN.test(r.value.sessionToken)) return { ok: false, error: appError("INTERNAL") };
  sessionToken = r.value.sessionToken;
  return { ok: true, value: null };
}

/**
 * Is a development launcher serving this page? Without a session it answers
 * /api/status with a typed SESSION_REQUIRED error; anything else means no.
 */
export async function probeLauncher(): Promise<boolean> {
  const r = await post<unknown>(API_PATHS.status, {}, false);
  return !r.ok && (r.error.code === "SESSION_REQUIRED" || r.error.code === "SESSION_EXPIRED");
}

export const getStatus = (): Promise<Result<LauncherStatus>> => post<LauncherStatus>(API_PATHS.status, {}, true);
export const pingHolochain = (): Promise<Result<PingResult>> => post<PingResult>(API_PATHS.ping, {}, true);

type PersistencePath = Exclude<(typeof API_PATHS)[keyof typeof API_PATHS], typeof API_PATHS.session | typeof API_PATHS.sessionEnd | typeof API_PATHS.status | typeof API_PATHS.ping>;

/** Authenticated call to one of the launcher's typed persistence endpoints. */
export const persistenceCall = <T>(path: PersistencePath, body: unknown): Promise<Result<T>> => post<T>(path, body, true);

/**
 * Reconnect from a launch link pasted into the app (no page reload, so unsaved
 * editor changes are kept). Accepts the full link printed by the launcher for
 * THIS origin, or just its secret.
 */
export async function reconnectWithLaunchLink(text: string): Promise<Result<null>> {
  const t = text.trim();
  let secret: string | undefined;
  if (TOKEN_PATTERN.test(t)) secret = t;
  else {
    try {
      const u = new URL(t);
      const m = /^#launch=([A-Za-z0-9_-]{43})$/.exec(u.hash);
      if (u.origin === window.location.origin && m?.[1] !== undefined) secret = m[1];
    } catch {
      secret = undefined;
    }
  }
  if (secret === undefined) return { ok: false, error: appError("LAUNCH_LINK_INVALID") };
  sessionToken = null;
  return establishSession(secret);
}

export async function endSession(): Promise<void> {
  if (sessionToken !== null) await post<null>(API_PATHS.sessionEnd, {}, true);
  sessionToken = null;
}
