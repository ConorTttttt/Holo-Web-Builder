import { describe, expect, it } from "vitest";
import { admit, bearerToken, resolveStatic, type RequestFacts } from "./http-guard.ts";
import { LAUNCH_TTL_MS, MAX_BAD_LAUNCH_ATTEMPTS, SESSION_IDLE_MS, SESSION_MAX_MS, SessionStore } from "./sessions.ts";

const PORT = 41234;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const api = (over: Partial<RequestFacts> = {}): RequestFacts => ({
  method: "POST",
  path: "/api/status",
  host: `127.0.0.1:${PORT}`,
  origin: ORIGIN,
  contentType: "application/json",
  secFetchSite: "same-origin",
  ...over,
});

describe("http-guard: admission", () => {
  it("admits a same-origin JSON POST", () => {
    expect(admit(api(), PORT)).toEqual({ allow: true, kind: "api" });
  });

  it.each([
    ["DNS rebinding host", { host: `evil.example:${PORT}` }, 421],
    ["localhost alias host", { host: `localhost:${PORT}` }, 421],
    ["wrong port host", { host: "127.0.0.1:1" }, 421],
    ["missing host", { host: undefined }, 421],
    ["foreign origin", { origin: "http://evil.example" }, 403],
    ["null origin (sandboxed iframe / file:)", { origin: "null" }, 403],
    ["missing origin", { origin: undefined }, 403],
    ["origin on a different port", { origin: "http://127.0.0.1:1" }, 403],
    ["cross-site fetch metadata", { secFetchSite: "cross-site" }, 403],
    ["same-site (other port) fetch metadata", { secFetchSite: "same-site" }, 403],
    ["form-encoded body (simple CSRF request)", { contentType: "application/x-www-form-urlencoded" }, 415],
    ["text/plain body (simple CSRF request)", { contentType: "text/plain" }, 415],
    ["GET on API", { method: "GET" }, 405],
    ["OPTIONS preflight", { method: "OPTIONS" }, 405],
  ] as const)("refuses %s", (_n, over, status) => {
    const r = admit(api(over), PORT);
    expect(r.allow).toBe(false);
    if (!r.allow) expect(r.status).toBe(status);
  });

  it("static GET still requires the exact Host (rebinding cannot read the app)", () => {
    expect(admit({ method: "GET", path: "/", host: `127.0.0.1:${PORT}`, origin: undefined, contentType: undefined, secFetchSite: undefined }, PORT).allow).toBe(true);
    expect(admit({ method: "GET", path: "/", host: `rebind.evil:${PORT}`, origin: undefined, contentType: undefined, secFetchSite: undefined }, PORT).allow).toBe(false);
    expect(admit({ method: "POST", path: "/", host: `127.0.0.1:${PORT}`, origin: ORIGIN, contentType: undefined, secFetchSite: undefined }, PORT).allow).toBe(false);
  });

  it("bearerToken only accepts the exact token shape", () => {
    const t = "A".repeat(43);
    expect(bearerToken(`Bearer ${t}`)).toBe(t);
    for (const h of [undefined, "", t, `bearer ${t}`, `Bearer ${t}x`, `Bearer ${t} `, `Basic ${t}`, `Bearer ${"A".repeat(42)}`]) {
      expect(bearerToken(h)).toBeUndefined();
    }
  });
});

describe("http-guard: static path resolution", () => {
  const files = new Set(["index.html", "assets/index-abc.js", "assets/index-abc.css"]);
  it.each([
    ["/", "index.html"],
    ["/assets/index-abc.js", "assets/index-abc.js"],
    ["/editor", "index.html"],
    ["/dashboard/settings", "index.html"],
  ])("%s → %s", (p, f) => expect(resolveStatic(p, files)).toBe(f));
  it.each(["/../package.json", "/assets/../../.dev/launcher/keystore-passphrase", "/%2e%2e/secret", "/.env", "/assets/.hidden", "/a\\b", "/x%00.js", "/missing.js", "/%E0%A4%A"])("refuses %s", (p) => {
    expect(resolveStatic(p, files)).toBeUndefined();
  });
});

describe("sessions", () => {
  const clock = (): { now: () => number; advance: (ms: number) => void } => {
    let t = 1_000_000;
    return { now: () => t, advance: (ms) => (t += ms) };
  };

  it("launch secret is single-use", () => {
    const s = new SessionStore();
    const secret = s.issueLaunchSecret();
    const token = s.exchange(secret);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(s.exchange(secret)).toBeNull();
    expect(s.check(token ?? undefined)).toBe("valid");
  });

  it("launch secret expires", () => {
    const c = clock();
    const s = new SessionStore(c.now);
    const secret = s.issueLaunchSecret();
    c.advance(LAUNCH_TTL_MS + 1);
    expect(s.exchange(secret)).toBeNull();
  });

  it("repeated wrong secrets burn the launch link", () => {
    const s = new SessionStore();
    const secret = s.issueLaunchSecret();
    for (let i = 0; i < MAX_BAD_LAUNCH_ATTEMPTS; i++) expect(s.exchange("B".repeat(43))).toBeNull();
    expect(s.exchange(secret)).toBeNull();
  });

  it("a new session ends the previous one", () => {
    const s = new SessionStore();
    const a = s.exchange(s.issueLaunchSecret()) ?? undefined;
    const b = s.exchange(s.issueLaunchSecret()) ?? undefined;
    expect(s.check(a)).toBe("missing");
    expect(s.check(b)).toBe("valid");
  });

  it("idle and absolute timeouts end the session", () => {
    const c = clock();
    const s = new SessionStore(c.now);
    const a = s.exchange(s.issueLaunchSecret()) ?? undefined;
    c.advance(SESSION_IDLE_MS + 1);
    expect(s.check(a)).toBe("expired");
    expect(s.check(a)).toBe("missing");

    const s2 = new SessionStore(c.now);
    const b = s2.exchange(s2.issueLaunchSecret()) ?? undefined;
    for (let used = 0; used <= SESSION_MAX_MS; used += SESSION_IDLE_MS / 2) {
      c.advance(SESSION_IDLE_MS / 2);
      if (s2.check(b) !== "valid") break;
    }
    expect(s2.check(b)).not.toBe("valid");
  });

  it("endAll invalidates the session and the pending launch link", () => {
    const s = new SessionStore();
    const t = s.exchange(s.issueLaunchSecret()) ?? undefined;
    const pending = s.issueLaunchSecret();
    s.endAll();
    expect(s.check(t)).toBe("missing");
    expect(s.exchange(pending)).toBeNull();
  });
});
