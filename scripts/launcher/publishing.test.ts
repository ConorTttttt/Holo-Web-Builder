/**
 * Publishing endpoints against a fake runtime: request validation (no substitution of
 * cells, agents, functions or digests), the confirmation binding, read-only access to the
 * website cell, retries and expiry. The real conductor path is covered by Playwright.
 */
import { encodeHashToBase64 } from "@holochain/client";
import { describe, expect, it } from "vitest";
import { appError, err, ok, type Result } from "../../shared/app-errors.ts";
import { API_PATHS } from "../../shared/launcher-api.ts";
import { parseEvidence } from "../../shared/release-verify.ts";
import { ALLOWED_PUBLISHING_FUNCTIONS, PUBLISHING_FUNCTIONS, WEBSITE_READ_FUNCTIONS, type PublishingFn, type WebsiteReadFn } from "./holochain-runtime.ts";
import { PERSISTENCE_HANDLERS } from "./persistence.ts";
import { ConfirmationStore, CONFIRMATION_TTL_MS, PUBLISHING_HANDLERS, type PublishingRuntime } from "./publishing.ts";

const hash = (prefix: number[], fill: number): Uint8Array => new Uint8Array([...prefix, ...new Array<number>(36).fill(fill)]);
const AH = [0x84, 0x29, 0x24];
const AGENT = [0x84, 0x20, 0x24];
const DNA = [0x84, 0x2d, 0x24];
const SITE = hash(AH, 1);
const REV = hash(AH, 2);
const PUB_SITE = hash(AH, 7);
const REL = hash(AH, 8);
const ME = hash(AGENT, 3);
const b = encodeHashToBase64;
/** A valid openweb-project/1 document (same shape as the Sweettest fixtures). */
const PROJECT_JSON = JSON.stringify({
  assets: [],
  styles: [],
  pages: [{ frames: [{ component: { type: "wrapper", components: [{ type: "ow-heading", tagName: "h1", components: [{ type: "textnode", content: "Hello" }] }] } }], type: "main" }],
  symbols: [],
  dataSources: [],
});

class FakeRuntime implements PublishingRuntime {
  publishingState: PublishingRuntime["publishingState"] = "running";
  publishingNetwork: PublishingRuntime["publishingNetwork"] = "test-network";
  calls: { kind: "pub" | "web"; fn: string; payload: unknown }[] = [];
  published: Record<string, unknown> | null = null;
  publishResult: Result<unknown> | null = null;
  publishingDna(): string | null {
    return b(hash(DNA, 5));
  }
  agentKey(): string | null {
    return b(ME);
  }
  async readWebsite<T>(fn: WebsiteReadFn, payload: unknown): Promise<Result<T>> {
    this.calls.push({ kind: "web", fn, payload });
    if (fn === "get_site") return ok({ site_id: "3b0d6c1e-8f4a-4c2b-9e7d-5a1f0c3b2d4e" } as T);
    if (fn === "load_revision") {
      return ok({ meta: { revision: REV, site: SITE, name: "Synthetic Bakery", saved_at: 1_700_000_000_000_000 }, project_json: PROJECT_JSON, assets: [] } as T);
    }
    return err(appError("NOT_FOUND"));
  }
  async callPublishing<T>(fn: PublishingFn, payload: unknown): Promise<Result<T>> {
    this.calls.push({ kind: "pub", fn, payload });
    if (fn === "my_publication") return ok(null as T);
    if (fn === "publish") {
      this.published = payload as Record<string, unknown>;
      return (this.publishResult ?? ok({ site: PUB_SITE, release: REL, previous: null, committed_at: 1_700_000_001_000_000, replayed: false })) as Result<T>;
    }
    if (fn === "get_release") {
      return ok({ release: REL, author: ME, committed_at: 1_700_000_001_000_000, schema_version: 1, site: PUB_SITE, previous: null, manifest_format: "openweb-static-site/1", digest_algorithm: "sha-256", manifest_digest: new Uint8Array(32).fill(9) } as T);
    }
    if (fn === "site_info") return ok({ site: PUB_SITE, author: ME, created_at: 1_700_000_000_000_000 } as T);
    if (fn === "site_history") return ok({ site: PUB_SITE, releases: [], unavailable: 0, truncated: false } as T);
    return ok({ validators: [] } as T);
  }
}

const call = (path: string, rt: PublishingRuntime, body: unknown, store = new ConfirmationStore()) => (PUBLISHING_HANDLERS[path] as NonNullable<(typeof PUBLISHING_HANDLERS)[string]>)(rt, body, store);
const OP = "AAAAAAAAAAAAAAAAAAAAAA";

describe("publishing endpoints", () => {
  it("cover exactly the publishing paths, separate from persistence, with minimal allowlists", () => {
    const pub = [API_PATHS.publishStatus, API_PATHS.publishState, API_PATHS.publishPrepare, API_PATHS.publishConfirm, API_PATHS.verifyEvidence].sort();
    expect(Object.keys(PUBLISHING_HANDLERS).sort()).toEqual(pub);
    for (const p of pub) expect(Object.prototype.hasOwnProperty.call(PERSISTENCE_HANDLERS, p)).toBe(false);
    expect(ALLOWED_PUBLISHING_FUNCTIONS.map(([z, f]) => `${z}.${f}`)).toEqual(PUBLISHING_FUNCTIONS.map((f) => `publishing.${f}`));
    // The publishing flow may only READ the website cell.
    expect([...WEBSITE_READ_FUNCTIONS].sort()).toEqual(["get_asset", "get_site", "load_revision"]);
  });

  it("prepare reads the website (read-only functions only) and binds a confirmation", async () => {
    const rt = new FakeRuntime();
    const store = new ConfirmationStore();
    const r = await call(API_PATHS.publishPrepare, rt, { site: b(SITE), revision: b(REV), lang: "en" }, store);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const v = r.value as { manifestDigest: string; confirmation: string; publicSite: string | null; files: { path: string }[] };
    expect(v.manifestDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(v.publicSite).toBeNull();
    expect(v.files.map((f) => f.path)).toEqual(["index.html", "styles.css"]);
    expect(rt.calls.filter((c) => c.kind === "web").map((c) => c.fn)).toEqual(["get_site", "load_revision"]);
    expect(rt.calls.some((c) => c.fn === "publish")).toBe(false); // preview/prepare create nothing
    // Confirm: exactly the bound values reach the zome, whatever else the browser sends.
    const c = await call(API_PATHS.publishConfirm, rt, { confirmation: v.confirmation, opId: OP }, store);
    expect(c.ok).toBe(true);
    expect(rt.published?.["private_revision"]).toEqual(REV);
    expect(Buffer.from(rt.published?.["manifest_digest"] as Uint8Array).toString("hex")).toBe(v.manifestDigest);
    expect(rt.published?.["expected_site"]).toBeNull();
    // A retried confirm returns the same committed result (no second call).
    const before = rt.calls.filter((x) => x.fn === "publish").length;
    const again = await call(API_PATHS.publishConfirm, rt, { confirmation: v.confirmation, opId: OP }, store);
    expect(again.ok && (again.value as { replayed: boolean }).replayed).toBe(true);
    expect(rt.calls.filter((x) => x.fn === "publish").length).toBe(before);
  });

  it.each([
    [API_PATHS.publishPrepare, { site: "S", revision: "R", lang: "en", cellId: [1, 2] }],
    [API_PATHS.publishPrepare, { site: "S", revision: "R", lang: "en", agent: "uhCAk" }],
    [API_PATHS.publishPrepare, { site: "S", revision: "R", lang: "en", manifestDigest: "0".repeat(64) }],
    [API_PATHS.publishPrepare, { site: "S", revision: "R", lang: "en", fn_name: "publish" }],
    [API_PATHS.publishConfirm, { confirmation: "x".repeat(43), opId: OP, zome_name: "site_builder" }],
    [API_PATHS.publishConfirm, { confirmation: "x".repeat(43), opId: OP, manifestDigest: "0".repeat(64) }],
    [API_PATHS.publishState, { site: "S", role_name: "site_builder" }],
    [API_PATHS.verifyEvidence, { release: "R", cell_id: [1] }],
  ])("refuses substituted cells, agents, functions or digests: %s", async (path, body) => {
    const filled = JSON.parse(JSON.stringify(body).replaceAll('"S"', JSON.stringify(b(SITE))).replaceAll('"R"', JSON.stringify(b(REV)))) as unknown;
    const rt = new FakeRuntime();
    const r = await call(path, rt, filled);
    expect(r).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(rt.calls).toEqual([]);
  });

  it.each([
    ["agent key where an action hash belongs", { site: b(ME), revision: b(REV), lang: "en" }],
    ["malformed hash", { site: "uhCkkAAAA", revision: b(REV), lang: "en" }],
    ["bad language", { site: b(SITE), revision: b(REV), lang: "en; rm -rf" }],
    ["missing field", { site: b(SITE), lang: "en" }],
    ["prototype pollution", JSON.parse(`{"__proto__":{"site":"x"},"site":"${b(SITE)}","revision":"${b(REV)}","lang":"en"}`) as unknown],
  ])("prepare refuses malformed input: %s", async (_n, body) => {
    const rt = new FakeRuntime();
    expect(await call(API_PATHS.publishPrepare, rt, body)).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
  });

  it("an unknown or expired confirmation publishes nothing", async () => {
    let now = 1_000;
    const store = new ConfirmationStore(() => now);
    const rt = new FakeRuntime();
    expect(await call(API_PATHS.publishConfirm, rt, { confirmation: "x".repeat(43), opId: OP }, store)).toMatchObject({ ok: false, error: { code: "CONFIRMATION_EXPIRED" } });
    const p = await call(API_PATHS.publishPrepare, rt, { site: b(SITE), revision: b(REV), lang: "en" }, store);
    now += CONFIRMATION_TTL_MS + 1;
    const token = p.ok ? (p.value as { confirmation: string }).confirmation : "";
    expect(await call(API_PATHS.publishConfirm, rt, { confirmation: token, opId: OP }, store)).toMatchObject({ ok: false, error: { code: "CONFIRMATION_EXPIRED" } });
    expect(rt.published).toBeNull();
  });

  it("an ambiguous outcome is reported as unknown, and the retry reconciles through the zome", async () => {
    const rt = new FakeRuntime();
    const store = new ConfirmationStore();
    const p = await call(API_PATHS.publishPrepare, rt, { site: b(SITE), revision: b(REV), lang: "en" }, store);
    const token = p.ok ? (p.value as { confirmation: string }).confirmation : "";
    rt.publishResult = err(appError("TIMEOUT"));
    expect(await call(API_PATHS.publishConfirm, rt, { confirmation: token, opId: OP }, store)).toMatchObject({ ok: false, error: { code: "PUBLISH_OUTCOME_UNKNOWN" } });
    rt.publishResult = ok({ site: PUB_SITE, release: REL, previous: null, committed_at: 1, replayed: true });
    const r = await call(API_PATHS.publishConfirm, rt, { confirmation: token, opId: OP }, store);
    expect(r.ok && (r.value as { replayed: boolean }).replayed).toBe(true);
    const sent = rt.calls.filter((c) => c.fn === "publish").map((c) => (c.payload as { op_id: string }).op_id);
    expect(sent).toEqual([OP, OP]); // the same op id both times
  });

  it("publishing unavailable never touches the website and reports a typed error", async () => {
    const rt = new FakeRuntime();
    rt.publishingState = "unavailable";
    expect(await call(API_PATHS.publishPrepare, rt, { site: b(SITE), revision: b(REV), lang: "en" })).toMatchObject({ ok: false, error: { code: "PUBLISHING_UNAVAILABLE" } });
    expect(rt.calls).toEqual([]);
  });

  it("evidence is produced in the verification format and parses strictly", async () => {
    const rt = new FakeRuntime();
    const r = await call(API_PATHS.verifyEvidence, rt, { release: b(REL) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const parsed = parseEvidence(JSON.parse(JSON.stringify(r.value)) as unknown);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.evidence).toMatchObject({ source: "holochain-agent", network: { protocol: "openweb-publishing/1" } });
  });
});
