/**
 * Launcher persistence boundary (Milestone 3). The ZomeCaller below is a TEST
 * DOUBLE that records calls; the real one is HolochainRuntime (exercised with a
 * real conductor by Sweettest, scripts/m3-perf.ts and the Playwright suites).
 */
import { decodeHashFromBase64, encodeHashToBase64 } from "@holochain/client";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appError, err, ok, type Operation, type Result } from "../../shared/app-errors.ts";
import { API_PATHS, maxBodyBytes, MAX_API_BODY_BYTES } from "../../shared/launcher-api.ts";
import { ALLOWED_FUNCTIONS, ZOME_FUNCTIONS, type ZomeFn } from "./holochain-runtime.ts";
import { exactObject, parseActionHash, PERSISTENCE_HANDLERS, validateAssetUpload, validName, validateProjectAndAssets, type ZomeCaller } from "./persistence.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const IMAGES = path.join(ROOT, "ui/tests/fixtures/images");
const img = (f: string): Buffer => readFileSync(path.join(IMAGES, f));
const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
const upload = (f: string, mime: string) => ({ mime, sha256: sha(img(f)), dataBase64: img(f).toString("base64") });

/** A syntactically valid ActionHash (prefix 0x84 0x29 0x24) with a given fill byte. */
function actionHash(fill: number): string {
  const raw = new Uint8Array(39);
  raw.set([0x84, 0x29, 0x24]);
  raw.fill(fill, 3);
  return encodeHashToBase64(raw);
}
const SITE = actionHash(1);
const REV = actionHash(2);
const OP = "AAAAAAAAAAAAAAAAAAAAAA";
const validProject = JSON.parse(readFileSync(path.join(ROOT, "ui/tests/fixtures/projects/valid-basic.json"), "utf8")) as unknown;

class RecordingCaller implements ZomeCaller {
  calls: { fn: ZomeFn; payload: unknown }[] = [];
  replies: Result<unknown>[] = [];
  async call<T>(fn: ZomeFn, payload: unknown, _op: Operation): Promise<Result<T>> {
    this.calls.push({ fn, payload });
    return (this.replies.shift() ?? err(appError("INTERNAL"))) as Result<T>;
  }
}

describe("request shape checks", () => {
  it("exactObject accepts only plain objects with exactly the expected keys", () => {
    expect(exactObject({ a: 1 }, ["a"])).not.toBeNull();
    expect(exactObject({ a: 1, b: 2 }, ["a"])).toBeNull();
    expect(exactObject({}, ["a"])).toBeNull();
    expect(exactObject([1], [])).toBeNull();
    expect(exactObject(Object.create({ a: 1 }) as unknown, [])).toBeNull();
    expect(exactObject(JSON.parse('{"__proto__":{"x":1}}') as unknown, [])).toBeNull();
  });
  it("parseActionHash accepts only action hashes", () => {
    expect(parseActionHash(SITE)).not.toBeNull();
    const agent = new Uint8Array(39);
    agent.set([0x84, 0x20, 0x24]);
    expect(parseActionHash(encodeHashToBase64(agent))).toBeNull(); // AgentPubKey prefix
    expect(parseActionHash(SITE.slice(0, -1))).toBeNull();
    expect(parseActionHash(`${SITE}x`)).toBeNull();
    expect(parseActionHash(123)).toBeNull();
    expect(parseActionHash("uhCkk" + "!".repeat(48))).toBeNull();
    expect(decodeHashFromBase64(SITE).length).toBe(39);
  });
  it("validName mirrors the integrity rules", () => {
    expect(validName("Corner Bakery")).toBe("Corner Bakery");
    expect(validName("é".repeat(120))).not.toBeNull();
    for (const bad of ["", "   ", "x".repeat(121), "a\u0000b", "evil‮name", "zero​width", 5, null]) expect(validName(bad)).toBeNull();
  });
  it("raises the body limit only for save/create and asset upload", () => {
    expect(maxBodyBytes(API_PATHS.status)).toBe(MAX_API_BODY_BYTES);
    expect(maxBodyBytes(API_PATHS.revisionsLoad)).toBe(MAX_API_BODY_BYTES);
    expect(maxBodyBytes(API_PATHS.revisionsSave)).toBeGreaterThan(256 * 1024);
    expect(maxBodyBytes(API_PATHS.assetsPut)).toBeGreaterThan((1024 * 1024 * 4) / 3);
    expect(maxBodyBytes(API_PATHS.assetsPut)).toBeLessThan(1.5 * 1024 * 1024);
  });
});

describe("project and asset-reference validation at the launcher", () => {
  const withImage = (digest: string): unknown => {
    const p = structuredClone(validProject) as { pages: [{ frames: [{ component: { components: unknown[] } }] }] };
    p.pages[0].frames[0].component.components.push({ type: "ow-image", attributes: { "data-ow": "image", role: "img", "aria-label": "Shop", "data-asset": digest } });
    return p;
  };
  const d1 = "a".repeat(64);
  const d2 = "b".repeat(64);
  it("accepts a project whose asset list equals its image references", () => {
    expect(validateProjectAndAssets(validProject, [], "project.save").ok).toBe(true);
    expect(validateProjectAndAssets(withImage(d1), [{ sha256: d1, asset: actionHash(9) }], "project.save").ok).toBe(true);
  });
  it("rejects dangling, unused, duplicated and malformed asset references", () => {
    for (const assets of [
      [],
      [{ sha256: d2, asset: actionHash(9) }],
      [{ sha256: d1, asset: actionHash(9) }, { sha256: d1, asset: actionHash(9) }],
      [{ sha256: d1, asset: "not-a-hash" }],
      [{ sha256: d1.toUpperCase(), asset: actionHash(9) }],
      [{ sha256: d1, asset: actionHash(9), extra: 1 }],
      "x",
    ]) {
      expect(validateProjectAndAssets(withImage(d1), assets, "project.save").ok).toBe(false);
    }
  });
  it("rejects every malicious project fixture with VALIDATION_FAILED", () => {
    const dir = path.join(ROOT, "ui/tests/fixtures/projects/malicious");
    const files = readdirSync(dir).filter((f) => f !== "expected.json");
    expect(files.length).toBeGreaterThanOrEqual(30);
    for (const f of files) {
      const r = validateProjectAndAssets(JSON.parse(readFileSync(path.join(dir, f), "utf8")) as unknown, [], "project.save");
      expect(r.ok, f).toBe(false);
      if (!r.ok) expect(["VALIDATION_FAILED", "OVERSIZED"], f).toContain(r.error.code);
    }
  });
  it("rejects image references that are URLs or data", () => {
    for (const ref of ["https://tracker.example/p.gif", "data:image/png;base64,AAAA", "../x", d1.slice(1)]) {
      expect(validateProjectAndAssets(withImage(ref), [], "project.save").ok).toBe(false);
    }
  });
});

describe("asset upload validation at the launcher", () => {
  it("accepts the four allowed formats when the declared type matches the bytes", () => {
    for (const [f, m] of [["landscape.png", "image/png"], ["landscape.jpg", "image/jpeg"], ["landscape.webp", "image/webp"], ["animated.gif", "image/gif"]] as const) {
      const r = validateAssetUpload(upload(f, m));
      expect(r.ok, f).toBe(true);
    }
  });
  it.each([
    ["vector.svg", "image/svg+xml", "UNSUPPORTED_MEDIA"],
    ["vector.svg", "image/png", "UNSUPPORTED_MEDIA"],
    ["html-named.png", "image/png", "UNSUPPORTED_MEDIA"],
    ["truncated.png", "image/png", "UNSUPPORTED_MEDIA"],
    ["polyglot-png-html.png", "image/png", "UNSUPPORTED_MEDIA"],
    ["huge-dimensions.png", "image/png", "UNSUPPORTED_MEDIA"],
    ["landscape.png", "image/jpeg", "UNSUPPORTED_MEDIA"],
    ["oversized-noise.png", "image/png", "OVERSIZED"],
  ])("%s declared as %s → %s", (f, mime, code) => {
    const r = validateAssetUpload(upload(f, mime));
    expect(!r.ok && r.error.code).toBe(code);
  });
  it("rejects a wrong digest, bad base64 and extra fields", () => {
    const good = upload("landscape.png", "image/png");
    expect(validateAssetUpload({ ...good, sha256: "0".repeat(64) }).ok).toBe(false);
    expect(validateAssetUpload({ ...good, dataBase64: "@@@@" }).ok).toBe(false);
    expect(validateAssetUpload({ ...good, filename: "a.png" }).ok).toBe(false);
    expect(validateAssetUpload({ ...good, dataBase64: "" }).ok).toBe(false);
  });
});

describe("persistence handlers", () => {
  it("cover exactly the persistence paths, and call only allowlisted functions", () => {
    const persistencePaths = Object.entries(API_PATHS)
      // M5: publishing paths are served by the separate PUBLISHING_HANDLERS table (publishing.test.ts).
      // IMP-1A: the website-import paths never reach Holochain; they are served by the isolated
      // import process (scripts/launcher/import/endpoints.ts, host.test.ts).
      .filter(([k]) => !["session", "sessionEnd", "status", "ping", "publishStatus", "publishState", "publishPrepare", "publishConfirm", "verifyEvidence", "importRun", "importCancel"].includes(k))
      .map(([, v]) => v)
      .sort();
    expect(Object.keys(PERSISTENCE_HANDLERS).sort()).toEqual(persistencePaths);
    expect(ALLOWED_FUNCTIONS.map(([z, f]) => `${z}.${f}`)).toEqual(ZOME_FUNCTIONS.map((f) => `site_builder.${f}`));
    expect(ZOME_FUNCTIONS).not.toContain("init");
  });

  it("never calls the zome for a malformed request", async () => {
    const z = new RecordingCaller();
    const bodies: [string, unknown][] = [
      [API_PATHS.sitesList, { extra: 1 }],
      [API_PATHS.sitesGet, { site: "nope" }],
      [API_PATHS.sitesCreate, { siteId: "not-uuid", name: "x", first: null }],
      [API_PATHS.sitesCreate, { siteId: "7f1c2b8e-4d3a-4f6b-9a2e-1c0d9e8f7a6b", name: "", first: null }],
      [API_PATHS.revisionsLoad, { site: SITE }],
      [API_PATHS.revisionsSave, { site: SITE, expectedParent: null, name: "x", project: validProject, assets: [], opId: "short" }],
      [API_PATHS.revisionsSave, { site: SITE, expectedParent: null, name: "x", project: { pages: "x" }, assets: [], opId: OP }],
      [API_PATHS.revisionsSave, { site: SITE, expectedParent: null, name: "x", project: validProject, assets: [], opId: OP, fn: "delete" }],
      [API_PATHS.revisionsRestore, { site: SITE, revision: "x", expectedParent: null, opId: OP }],
      [API_PATHS.assetsPut, upload("vector.svg", "image/png")],
      [API_PATHS.assetsGet, { asset: SITE, zome: "admin" }],
    ];
    for (const [p, b] of bodies) {
      const r = await PERSISTENCE_HANDLERS[p]!(z, b);
      expect(r.ok, p).toBe(false);
    }
    expect(z.calls).toEqual([]);
  });

  it("retries a HeadMoved CONFLICT (nothing was written) and then succeeds", async () => {
    const z = new RecordingCaller();
    const meta = { revision: decodeHashFromBase64(REV), site: decodeHashFromBase64(SITE), parent: null, restored_from: null, name: "x", saved_at: 1_700_000_000_000_000, chain_seq: 7, project_bytes: 10, asset_count: 0 };
    z.replies = [err(appError("CONFLICT")), err(appError("CONFLICT")), ok({ status: "created", revision: meta })];
    const r = await PERSISTENCE_HANDLERS[API_PATHS.revisionsSave]!(z, { site: SITE, expectedParent: null, name: "x", project: validProject, assets: [], opId: OP });
    expect(r.ok).toBe(true);
    expect(z.calls.length).toBe(3);
    expect(new Set(z.calls.map((c) => JSON.stringify(c.payload, (_k, v: unknown) => (v instanceof Uint8Array ? [...v] : v)))).size).toBe(1);
  });

  it("reports an ambiguous result as SAVE_OUTCOME_UNKNOWN and passes STALE through", async () => {
    const z = new RecordingCaller();
    z.replies = [err(appError("TIMEOUT"))];
    const body = { site: SITE, expectedParent: REV, name: "x", project: validProject, assets: [], opId: OP };
    const r1 = await PERSISTENCE_HANDLERS[API_PATHS.revisionsSave]!(z, body);
    expect(!r1.ok && r1.error.code).toBe("SAVE_OUTCOME_UNKNOWN");
    z.replies = [err(appError("STALE_REVISION"))];
    const r2 = await PERSISTENCE_HANDLERS[API_PATHS.revisionsSave]!(z, body);
    expect(!r2.ok && r2.error.code).toBe("STALE_REVISION");
  });

  it("re-validates stored projects and image bytes before they leave the launcher", async () => {
    const z = new RecordingCaller();
    const meta = { revision: decodeHashFromBase64(REV), site: decodeHashFromBase64(SITE), parent: null, restored_from: null, name: "x", saved_at: 1, chain_seq: 1, project_bytes: 1, asset_count: 0 };
    const hostile = readFileSync(path.join(ROOT, "ui/tests/fixtures/projects/malicious/script-component.json"), "utf8");
    z.replies = [ok({ meta, project_json: hostile, assets: [] })];
    const r = await PERSISTENCE_HANDLERS[API_PATHS.revisionsLoad]!(z, { site: SITE, revision: null });
    expect(!r.ok && r.error.code).toBe("VALIDATION_FAILED");

    const svg = new Uint8Array(img("vector.svg"));
    z.replies = [ok({ meta: { blob: decodeHashFromBase64(REV), sha256: new Uint8Array(32), mime: "image/png", width: 1, height: 1, bytes: svg.length, deduplicated: false }, data: svg })];
    const a = await PERSISTENCE_HANDLERS[API_PATHS.assetsGet]!(z, { asset: REV });
    expect(!a.ok && a.error.code).toBe("UNSUPPORTED_MEDIA");
  });

  it("converts zome output to plain DTOs (base64 hashes, hex digests, milliseconds)", async () => {
    const z = new RecordingCaller();
    z.replies = [ok([{ site: decodeHashFromBase64(SITE), site_id: "x", name: "Bakery", created_at: 1_700_000_000_123_456, latest_revision: null, latest_saved_at: null, revision_count: 0 }])];
    const r = await PERSISTENCE_HANDLERS[API_PATHS.sitesList]!(z, {});
    expect(r.ok && r.value).toEqual([{ site: SITE, siteId: "x", name: "Bakery", createdAt: 1_700_000_000_123, latestRevision: null, latestSavedAt: null, revisionCount: 0 }]);
  });
});
