// M6: the real web server (pinned nixpkgs Caddy, run as a project-owned process on
// loopback) serving releases from a ReleaseStore. Needs `caddy` on PATH (nix develop).
import { request } from "node:http";
import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freePort, type ManagedProcess } from "../lib/dev-runtime.ts";
import { SECURITY_HEADERS, caddyConfig, caddyVersion, startCaddy, stopManaged } from "./caddy.ts";
import { verifyHostedWebsite } from "./hosted-verify.ts";
import { ReleaseStore } from "./release-store.ts";
import { evidenceFor, fakeAction, makeSite, newIdentity, observation } from "./test-helpers.ts";

const work = mkdtempSync(path.join(tmpdir(), "owcaddy-"));
const id = newIdentity();
const v1 = makeSite("Version one");
const v2 = makeSite("Version two", "#004400", { image: false });
let store: ReleaseStore;
let caddy: ManagedProcess;
let port = 0;
let health = 0;
let origin = "";
const runDir = path.join(work, "caddy-run");
const rec = (s: typeof v1) => ({ manifestDigest: s.digest, release: fakeAction(), site: id.site, publisher: id.author, publishingDna: id.dna, verifiedAt: Date.now(), evidenceObservedAt: Date.now(), historicalAtVerification: false });

/** Raw request (no URL normalisation by the client) -> status, headers, body. */
function raw(method: string, p: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const r = request({ host: "127.0.0.1", port, method, path: p }, (res) => {
      let body = "";
      res.on("data", (d: Buffer) => (body += d.toString("utf8")));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    r.on("error", reject);
    r.end();
  });
}
async function start(): Promise<void> {
  const cfg = caddyConfig({ sitesRoot: path.join(store.root, "sites"), sites: [{ label: "bakery", listen: `127.0.0.1:${port}` }], health: `127.0.0.1:${health}` });
  caddy = await startCaddy(runDir, cfg, [port, health]);
}

beforeAll(async () => {
  store = ReleaseStore.open(path.join(work, "host"));
  await store.deploy("bakery", v1.files, rec(v1));
  port = await freePort();
  health = await freePort();
  origin = `http://127.0.0.1:${port}`;
  await start();
}, 30_000);
afterAll(async () => {
  if (caddy !== undefined) await stopManaged(caddy);
  const fix = (p: string): void => {
    if (lstatSync(p).isDirectory()) {
      chmodSync(p, 0o700);
      for (const n of readdirSync(p)) fix(path.join(p, n));
    }
  };
  fix(work);
  rmSync(work, { recursive: true, force: true });
});

describe("Caddy static host", () => {
  it("is the pinned nixpkgs build, not the system service", async () => {
    expect(await caddyVersion()).toMatch(/^v?2\.11\.4\b/);
  });

  it("serves the verified release with correct types and security headers", async () => {
    const r = await raw("GET", "/");
    expect(r.status).toBe(200);
    expect(r.body).toContain("Version one");
    expect(r.headers["content-type"]).toBe("text/html; charset=utf-8");
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) expect(r.headers[k.toLowerCase()], k).toBe(v);
    expect(r.headers["cache-control"]).toBe("no-cache");
    const css = await raw("GET", "/styles.css");
    expect(css.headers["content-type"]).toBe("text/css; charset=utf-8");
    const asset = [...v1.files.keys()].find((k) => k.startsWith("assets/"))!;
    const img = await raw("GET", `/${asset}`);
    expect(img.headers["content-type"]).toBe("image/png");
    expect(img.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
  });

  it("independent HTTP verification of the served files succeeds", async () => {
    const r = await verifyHostedWebsite({ origin, allowedOrigins: [origin], evidence: evidenceFor(id, observation(id, v1.digest)), context: { publishingDna: id.dna, site: id.site, publisher: id.author } });
    expect(r.hostIssues).toEqual([]);
    expect(r.status).toBe("hosted-content-verified");
  });

  it("only GET/HEAD; no directory listing; hidden and host-state paths are unreachable", async () => {
    expect((await raw("POST", "/")).status).toBe(405);
    expect((await raw("PUT", "/index.html")).status).toBe(405);
    expect((await raw("DELETE", "/index.html")).status).toBe(405);
    expect((await raw("HEAD", "/")).status).toBe(200);
    expect((await raw("GET", "/assets/")).status).toBe(404);
    for (const p of [
      "/.active.x",
      "/.git/config",
      "/../state/bakery/activations.jsonl",
      "/%2e%2e/%2e%2e/state/bakery/activations.jsonl",
      "/..%2f..%2fstate/bakery/activations.jsonl",
      `/../releases/${v1.digest}/index.html`,
      "/../../host.json",
      "/%2e%2e/%2e%2e/%2e%2e/etc/passwd",
      "/missing.html",
    ]) {
      const r = await raw("GET", p);
      expect(r.status, p).not.toBe(200);
      expect(r.body, p).not.toContain("openweb-host/1");
      expect(r.body, p).not.toContain("root:");
      expect(r.body, p).not.toContain('"action"');
    }
  });

  it("measured: an activation between two requests of one page view mixes versions", async () => {
    // Visitor loads the HTML of v1 ...
    const html = await raw("GET", "/");
    expect(html.body).toContain("Version one");
    // ... the host activates v2 (which has no image) ...
    await store.deploy("bakery", v2.files, rec(v2));
    // ... and the visitor's browser then requests v1's stylesheet and image.
    const css = await raw("GET", "/styles.css");
    expect(css.body).toBe(v2.css); // the NEW stylesheet: the page view is mixed
    const asset = [...v1.files.keys()].find((k) => k.startsWith("assets/"))!;
    expect((await raw("GET", `/${asset}`)).status).toBe(404); // v1's image is gone
  });

  it("restarts recover the active release (state is only on disk)", async () => {
    await stopManaged(caddy);
    await expect(raw("GET", "/")).rejects.toBeTruthy();
    await start();
    expect((await raw("GET", "/")).body).toContain("Version two");
  }, 30_000);

  it("serves a host directory stored under a dot-directory (regression: `.dev/…`)", async () => {
    const dotRoot = path.join(work, ".dev-like", "host");
    const s2 = ReleaseStore.open(dotRoot);
    await s2.deploy("bakery", v1.files, rec(v1));
    const [p2, h2] = [await freePort(), await freePort()];
    const c2 = await startCaddy(path.join(work, ".dev-like", "caddy"), caddyConfig({ sitesRoot: path.join(s2.root, "sites"), sites: [{ label: "bakery", listen: `127.0.0.1:${p2}` }], health: `127.0.0.1:${h2}` }), [p2]);
    try {
      const o = `http://127.0.0.1:${p2}`;
      const r = await verifyHostedWebsite({ origin: o, allowedOrigins: [o], evidence: evidenceFor(id, observation(id, v1.digest)), context: { publishingDna: id.dna, site: id.site, publisher: id.author } });
      expect(r.hostIssues).toEqual([]);
      expect(r.status).toBe("hosted-content-verified");
    } finally {
      await stopManaged(c2);
    }
  });

  it("admin API disabled and nothing persisted outside the run directory", () => {
    const log = readFileSync(path.join(runDir, "caddy.log"), "utf8");
    expect(log).toMatch(/admin endpoint disabled/);
    expect(existsSync(path.join(runDir, "config", "caddy", "autosave.json"))).toBe(false);
  });
});
