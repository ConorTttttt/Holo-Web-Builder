/**
 * Development launcher, end to end, with a REAL Holochain conductor.
 * Runs serially; each run uses a fresh isolated state directory under .dev/t/.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { isAlive, LauncherProcess, rawRequest, ROOT } from "./launcher-process";

test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

let L: LauncherProcess;
const stateDir = LauncherProcess.newStateDir();
let agentBefore = "";

test.beforeAll(async () => {
  test.setTimeout(240_000);
  L = await LauncherProcess.start(stateDir);
});
test.afterAll(async () => {
  await L?.stop();
  for (const p of L?.pids() ?? []) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
});

const json = { "Content-Type": "application/json" };

test("listens on loopback only and serves the UI with security headers", async () => {
  const pid = L.child.pid ?? -1;
  const sockets = execFileSync("ss", ["-tlnpH"], { encoding: "utf8" }).split("\n").filter((l) => l.includes(`pid=${pid},`)).map((l) => l.trim().split(/\s+/)[3]);
  expect(sockets).toEqual([`127.0.0.1:${L.port}`]);
  const r = await rawRequest(L.port, "GET", "/", {});
  expect(r.status).toBe(200);
  expect(r.headers["content-security-policy"]).toContain("connect-src 'self'");
  expect(r.headers["content-security-policy"]).toContain("script-src 'self'");
  expect(r.headers["x-frame-options"]).toBe("DENY");
  expect(r.headers["access-control-allow-origin"]).toBeUndefined();
  expect(L.safeLog().join("\n")).toContain("DEVELOPMENT LAUNCHER (not for production use)");
});

test("single-use launch link establishes a session and a real signed Holochain call works", async ({ page }) => {
  const url = L.firstLaunchUrl();
  await page.goto(url);
  await expect(page.getByTestId("connection-status")).toHaveText("Local Holochain connected");
  expect(page.url()).not.toContain("#launch=");
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByTestId("conductor-state")).toHaveText("Running");
  await expect(page.getByTestId("connection-details")).toContainText("site_builder.ping");
  await page.getByRole("button", { name: "Test Holochain connection" }).click();
  await expect(page.getByTestId("ping-result")).toContainText("Holochain responded.");
  await expect(page.getByTestId("ping-result")).toContainText("site_builder");
  agentBefore = (await page.getByTestId("ping-result").locator(".ow-mono").first().textContent()) ?? "";
  expect(agentBefore).toMatch(/^uhCAk/);
  // Credentials are in memory only.
  const leaked = await page.evaluate(() => {
    const found: string[] = [];
    for (const k of Object.getOwnPropertyNames(window)) {
      try {
        const v = (window as unknown as Record<string, unknown>)[k];
        if (typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v)) found.push(k);
      } catch {
        /* ignore */
      }
    }
    return { found, local: localStorage.length, session: sessionStorage.length, cookie: document.cookie };
  });
  expect(leaked).toEqual({ found: [], local: 0, session: 0, cookie: "" });
});

test("a used launch link cannot be reused", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(L.firstLaunchUrl());
  await expect(page.getByTestId("connection-status")).toHaveText("Not connected to Holochain");
  await ctx.close();
  expect(L.safeLog().join("\n")).toContain("launch link rejected (invalid, expired or already used)");
});

test("API refuses foreign origins, DNS rebinding, CSRF-shaped and unauthenticated requests", async () => {
  const o = L.origin;
  const cases: [string, string, Record<string, string>, number, string][] = [
    ["foreign Origin", "POST", { ...json, Origin: "http://evil.example" }, 403, "ORIGIN_REJECTED"],
    ["null Origin", "POST", { ...json, Origin: "null" }, 403, "ORIGIN_REJECTED"],
    ["no Origin", "POST", { ...json }, 403, "ORIGIN_REJECTED"],
    ["rebinding Host", "POST", { ...json, Origin: o, Host: `rebind.evil.example:${L.port}` }, 421, "ORIGIN_REJECTED"],
    ["localhost alias", "POST", { ...json, Origin: `http://localhost:${L.port}`, Host: `localhost:${L.port}` }, 421, "ORIGIN_REJECTED"],
    ["cross-site fetch metadata", "POST", { ...json, Origin: o, "Sec-Fetch-Site": "cross-site" }, 403, "ORIGIN_REJECTED"],
    ["form-encoded (simple CSRF)", "POST", { "Content-Type": "application/x-www-form-urlencoded", Origin: o }, 415, "INVALID_INPUT"],
    ["text/plain (simple CSRF)", "POST", { "Content-Type": "text/plain", Origin: o }, 415, "INVALID_INPUT"],
    ["CORS preflight", "OPTIONS", { Origin: "http://evil.example", "Access-Control-Request-Method": "POST" }, 405, "INVALID_INPUT"],
    ["no session token", "POST", { ...json, Origin: o }, 401, "SESSION_REQUIRED"],
    ["forged session token", "POST", { ...json, Origin: o, Authorization: `Bearer ${"A".repeat(43)}` }, 401, "SESSION_REQUIRED"],
  ];
  for (const [name, method, headers, status, code] of cases) {
    const r = await rawRequest(L.port, method, "/api/status", headers, method === "POST" ? "{}" : undefined);
    expect(r.status, name).toBe(status);
    expect((JSON.parse(r.body) as { error: { code: string } }).error.code, name).toBe(code);
    expect(r.headers["access-control-allow-origin"], name).toBeUndefined();
  }
  // The launch-secret endpoint is protected the same way.
  const s = await rawRequest(L.port, "POST", "/api/session", { ...json, Origin: "http://evil.example" }, JSON.stringify({ launchSecret: "x".repeat(43) }));
  expect(s.status).toBe(403);
  // Oversized body.
  const big = await rawRequest(L.port, "POST", "/api/session", { ...json, Origin: o }, JSON.stringify({ launchSecret: "x".repeat(10_000) }));
  expect(big.status).toBe(413);
});

test("a page on another origin cannot read or drive the launcher API", async ({ page, guard }) => {
  guard.expectCsp = true; // the blocks below ARE the expected CSP violations
  await page.goto("http://127.0.0.1:41731/"); // the vite preview server: a different origin
  const results = await page.evaluate(async (launcher) => {
    const out: string[] = [];
    try {
      const r = await fetch(`${launcher}/api/status`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      out.push(`read:${r.status}`);
    } catch (e) {
      out.push(`blocked:${(e as Error).name}`);
    }
    try {
      const r = await fetch(`${launcher}/api/holochain/ping`, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain" }, body: "{}" });
      out.push(`opaque:${r.type}`);
    } catch (e) {
      out.push(`blocked:${(e as Error).name}`);
    }
    return out;
  }, L.origin);
  // CSP connect-src 'self' on the other page blocks it outright; without CSP the
  // launcher would still refuse (no CORS headers, Origin and Content-Type checks).
  expect(results.every((r) => r.startsWith("blocked:") || r === "opaque:opaque")).toBe(true);
  expect(guard.csp.length).toBeGreaterThan(0);
  expect(guard.csp.every((m) => /connect-src|Refused to connect/.test(m))).toBe(true);
  // Independently of CSP, the launcher refuses such requests (no CORS, Origin check):
  const direct = await rawRequest(L.port, "POST", "/api/holochain/ping", { "Content-Type": "text/plain", Origin: "http://127.0.0.1:41731" }, "{}");
  expect(direct.status).toBe(403);
});

test("the browser cannot reach the conductor's admin or app interfaces", async ({ page }) => {
  const conductor = L.pids().find((p) => p.marker.endsWith("conductor-config.yaml"));
  expect(conductor).toBeDefined();
  const ports = execFileSync("ss", ["-tlnpH"], { encoding: "utf8" })
    .split("\n")
    .filter((l) => l.includes(`pid=${conductor?.pid},`))
    .map((l) => Number(l.trim().split(/\s+/)[3]?.split(":").pop()));
  expect(ports.length).toBeGreaterThanOrEqual(2); // admin + app interface
  // A page with no CSP of its own (about:blank) tries every conductor port directly.
  await page.goto("about:blank");
  const opened = await page.evaluate(
    async (ps) =>
      Promise.all(
        ps.map(
          (p) =>
            new Promise<string>((resolve) => {
              const ws = new WebSocket(`ws://127.0.0.1:${p}`);
              ws.onopen = () => {
                ws.close();
                resolve(`${p}:open`);
              };
              ws.onerror = () => resolve(`${p}:refused`);
              setTimeout(() => resolve(`${p}:timeout`), 5000);
            }),
        ),
      ),
    ports,
  );
  expect(opened.every((r) => r.endsWith(":refused"))).toBe(true);
  // And the UI's API never discloses ports, tokens or keys.
  await page.goto(await L.newLaunchUrl());
  await expect(page.getByTestId("connection-status")).toHaveText("Local Holochain connected");
  const status = await page.evaluate(async () => {
    // Read what the app itself received: re-fetch via the app's own route is not
    // possible without the token, so inspect the rendered settings instead.
    return document.body.innerText;
  });
  for (const p of ports) expect(status).not.toContain(String(p));
});

test("a script that hijacks fetch cannot capture the session token", async ({ page }) => {
  await page.goto(await L.newLaunchUrl());
  await expect(page.getByTestId("connection-status")).toHaveText("Local Holochain connected");
  // Stand-in for injected code (e.g. a validator bypass in the same-origin canvas):
  // it replaces window.fetch and records every Authorization header it sees.
  await page.evaluate(() => {
    const w = window as unknown as { __captured: string[]; fetch: typeof fetch };
    w.__captured = [];
    const orig = w.fetch;
    w.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      if (h.has("Authorization")) w.__captured.push("auth");
      return orig(input, init);
    };
  });
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Test Holochain connection" }).click();
  await expect(page.getByTestId("ping-result")).toContainText("Holochain responded.");
  expect(await page.evaluate(() => (window as unknown as { __captured: string[] }).__captured)).toEqual([]);
});

test("disconnecting ends the session", async ({ page }) => {
  await page.goto(await L.newLaunchUrl());
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByTestId("conductor-state")).toHaveText("Running");
  await page.getByRole("button", { name: "Disconnect this window" }).click();
  await expect(page.getByTestId("connection-status")).toHaveText("Connection ended");
  await expect(page.getByRole("button", { name: "Test Holochain connection" })).toBeDisabled();
});

test("controlled shutdown revokes signing; restart keeps the same agent and data", async ({ page }) => {
  const pids = L.pids();
  const stopped = await L.stop("SIGTERM");
  expect(stopped).toBe("LAUNCHER_STOPPED revoked=true");
  for (const p of pids) expect(isAlive(p.pid), `pid ${p.pid} stopped`).toBe(false);
  L = await LauncherProcess.start(stateDir);
  expect(L.safeLog().join("\n")).not.toContain("stale");
  expect(L.safeLog().join("\n")).not.toContain("installed the hApp"); // persisted, not reinstalled
  await page.goto(L.firstLaunchUrl());
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Test Holochain connection" }).click();
  await expect(page.getByTestId("ping-result")).toContainText(agentBefore);
});

test("after an unexpected kill, the next start stops our orphaned processes and revokes the stale grant", async ({ page }) => {
  const orphans = L.pids();
  await L.stop("SIGKILL"); // no chance to clean up
  const conductor = orphans.find((p) => p.marker.endsWith("conductor-config.yaml"));
  expect(conductor !== undefined && isAlive(conductor.pid)).toBe(true); // documented limitation: children outlive SIGKILL
  L = await LauncherProcess.start(stateDir);
  const log = L.safeLog().join("\n");
  expect(log).toContain("stopping stale project-owned process from a previous launcher run");
  expect(log).toMatch(/revoked 1 stale signing capability grant\(s\) left by an unclean shutdown/);
  for (const p of orphans) await expect.poll(() => isAlive(p.pid)).toBe(false);
  await page.goto(L.firstLaunchUrl());
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Test Holochain connection" }).click();
  await expect(page.getByTestId("ping-result")).toContainText(agentBefore);
  expect(await L.stop("SIGTERM")).toBe("LAUNCHER_STOPPED revoked=true");
  // The launcher's own log file never contains launch links or raw conductor errors.
  const fileLog = readFileSync(`${ROOT}/${stateDir}/launcher.log`, "utf8");
  expect(fileLog).not.toMatch(/#launch=|LAUNCH_URL|cap secret|Bearer /);
});
