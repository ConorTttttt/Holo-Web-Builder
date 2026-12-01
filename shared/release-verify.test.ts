/**
 * openweb-release-verification/1: file checks, evidence parsing and the per-property
 * report, including the adversarial cases of the M5 implementation authorisation §6.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONCLUSION_TEXT,
  EVIDENCE_PROTOCOL,
  LIMITS_TEXT,
  PROPERTY_TEXT,
  PUBLISHING_PROTOCOL,
  REASON_TEXT,
  evaluate,
  parseEvidence,
  readWebsiteZip,
  verifyWebsiteFiles,
  type PropertyId,
  type ReleaseEvidence,
  type ReleaseObservation,
  type VerificationContext,
} from "./release-verify.ts";
import { writeZip } from "./zip.ts";

const FIXTURE = path.resolve(import.meta.dirname, "../ui/tests/fixtures/exports/synthetic-bakery");
const DIGEST = readFileSync(`${FIXTURE}.manifest-digest.txt`, "utf8").trim();

function load(): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const walk = (d: string, rel: string): void => {
    for (const n of readdirSync(d).sort()) {
      const abs = path.join(d, n);
      const r = rel === "" ? n : `${rel}/${n}`;
      if (statSync(abs).isDirectory()) walk(abs, r);
      else out.set(r, new Uint8Array(readFileSync(abs)));
    }
  };
  walk(FIXTURE, "");
  return out;
}
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array): string => new TextDecoder().decode(b);

// Synthetic, well-formed HoloHash base64url strings (not real keys).
const h = (prefix: string, c: string): string => prefix + c.repeat(48);
const NET = h("uhC0k", "N");
const OTHER_NET = h("uhC0k", "O");
const A = h("uhCAk", "A");
const B = h("uhCAk", "B");
const SITE_A = h("uhCkk", "S");
const SITE_B = h("uhCkk", "T");
const R1 = h("uhCkk", "1");
const R2 = h("uhCkk", "2");
const R2X = h("uhCkk", "3");
const NOW = 1_800_000_000_000;

function obs(release: string, previous: string | null, over: Partial<ReleaseObservation> = {}): ReleaseObservation {
  return {
    release,
    site: SITE_A,
    previous,
    author: A,
    committedAt: NOW - 60_000,
    schemaVersion: 1,
    manifestFormat: "openweb-static-site/1",
    digestAlgorithm: "sha-256",
    manifestDigest: DIGEST,
    ...over,
  };
}

function evidence(over: Partial<ReleaseEvidence> = {}): ReleaseEvidence {
  const release = obs(R1, null);
  return {
    protocol: EVIDENCE_PROTOCOL,
    source: "holochain-agent",
    network: { protocol: PUBLISHING_PROTOCOL, publishingDna: NET },
    observedAt: NOW - 1000,
    release,
    site: { site: SITE_A, author: A, createdAt: NOW - 120_000 },
    history: { releases: [release], unavailable: 0, truncated: false },
    ...over,
  };
}
const ctx = (over: Partial<VerificationContext> = {}): VerificationContext => ({ publishingDna: NET, site: SITE_A, publisher: A, now: NOW, ...over });
const status = (r: ReturnType<typeof evaluate>, id: PropertyId): string => {
  const p = r.properties.find((x) => x.id === id);
  return `${p?.status}:${p?.reason}`;
};

describe("files: openweb-static-site/1 manifest verification", () => {
  it("the committed fixture verifies and its digest is the published fingerprint", async () => {
    const r = await verifyWebsiteFiles(load());
    expect(r).toMatchObject({ ok: true, manifestDigest: DIGEST, listedFiles: 4, issues: [] });
  });

  it("files altered after publication are refused (content change, appended byte)", async () => {
    const f = load();
    const html = dec(f.get("index.html") as Uint8Array).replace("</h1>", " - now with a phishing form</h1>");
    f.set("index.html", enc(html));
    expect((await verifyWebsiteFiles(f)).issues).toContainEqual({ code: "SIZE_MISMATCH", path: "index.html" });
    const g = load();
    const css = g.get("styles.css") as Uint8Array;
    const flipped = new Uint8Array(css);
    flipped[10] = (flipped[10] as number) ^ 1;
    g.set("styles.css", flipped);
    expect((await verifyWebsiteFiles(g)).issues).toContainEqual({ code: "ALTERED_FILE", path: "styles.css" });
  });

  it("missing and unexpected files are refused (including a copied badge image)", async () => {
    const f = load();
    f.delete("styles.css");
    f.set("tracker.js", enc("fetch('https://evil.example')"));
    f.set("openweb-verified-badge.png", new Uint8Array([1, 2, 3]));
    const r = await verifyWebsiteFiles(f);
    expect(r.ok).toBe(false);
    expect(r.issues).toEqual(
      expect.arrayContaining([
        { code: "MISSING_FILE", path: "styles.css" },
        { code: "UNEXPECTED_FILE", path: "tracker.js" },
        { code: "UNEXPECTED_FILE", path: "openweb-verified-badge.png" },
      ]),
    );
  });

  it("manifest manipulation: a rewritten manifest matches its files but not the release digest", async () => {
    const f = load();
    const html = enc(dec(f.get("index.html") as Uint8Array).replace("Synthetic Bakery", "Synthetic Bank Login"));
    f.set("index.html", html);
    const m = JSON.parse(dec(f.get("openweb-manifest.json") as Uint8Array)) as { files: { path: string; bytes: number; sha256: string }[] };
    const entry = m.files.find((x) => x.path === "index.html") as { bytes: number; sha256: string };
    entry.bytes = html.length;
    const d = new Uint8Array(await crypto.subtle.digest("SHA-256", html as Uint8Array<ArrayBuffer>));
    entry.sha256 = [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
    f.set("openweb-manifest.json", enc(JSON.stringify(m)));
    const files = await verifyWebsiteFiles(f);
    expect(files.ok).toBe(true); // internally consistent...
    const rep = evaluate(ctx(), files, evidence());
    expect(status(rep, "manifest-matches-release")).toBe("failed:DIGEST_MISMATCH"); // ...but not the signed release
    expect(rep.conclusion).toBe("files-do-not-match");
  });

  it.each([
    ["whitespace (not canonical)", (t: string) => t.replace('{"format"', '{ "format"'), "MANIFEST_NOT_CANONICAL"],
    ["unsorted files", (t: string) => {
      const m = JSON.parse(t) as { files: unknown[] };
      m.files.reverse();
      return JSON.stringify(m);
    }, "MANIFEST_NOT_CANONICAL"],
    ["path traversal", (t: string) => t.replace('"path":"index.html"', '"path":"../index.html"'), "UNSAFE_PATH"],
    ["newer format version", (t: string) => t.replace('"formatVersion":1', '"formatVersion":2'), "MANIFEST_UNSUPPORTED"],
    ["extra key", (t: string) => t.replace('{"format"', '{"signedBy":"OpenWeb Trusted","format"'), "MANIFEST_INVALID"],
    ["prototype pollution", (t: string) => t.replace('{"format"', '{"__proto__":{"x":1},"format"'), "MANIFEST_INVALID"],
    ["not JSON", () => "<html>", "MANIFEST_INVALID"],
    ["uppercase digest", (t: string) => t.replace(/"sha256":"([0-9a-f]{64})"/, (_m, x: string) => `"sha256":"${x.toUpperCase()}"`), "MANIFEST_INVALID"],
  ])("a malformed manifest is refused: %s", async (_name, mutate, code) => {
    const f = load();
    f.set("openweb-manifest.json", enc(mutate(dec(f.get("openweb-manifest.json") as Uint8Array))));
    const r = await verifyWebsiteFiles(f);
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain(code);
  });

  it("no manifest: nothing can be checked", async () => {
    const f = load();
    f.delete("openweb-manifest.json");
    const r = await verifyWebsiteFiles(f);
    expect(r).toMatchObject({ ok: false, manifestDigest: null });
    expect(evaluate(ctx(), r, evidence()).conclusion).not.toBe("files-match-authorised-release");
  });

  it("reads a website ZIP with the strict reader; a broken archive is refused", async () => {
    const f = load();
    const zip = writeZip([...f].map(([p, data]) => ({ path: p, data })));
    const z = await readWebsiteZip(zip);
    expect(z.ok).toBe(true);
    if (z.ok) expect((await verifyWebsiteFiles(z.files)).manifestDigest).toBe(DIGEST);
    const broken = await readWebsiteZip(zip.subarray(0, zip.length - 7));
    expect(broken).toMatchObject({ ok: false, issue: { code: "ARCHIVE_INVALID" } });
  });
});

describe("report: separate properties, never a generic score", () => {
  it("authorised current release: each property is reported on its own; future properties are not implemented", async () => {
    const rep = evaluate(ctx({ release: R1, digest: DIGEST }), await verifyWebsiteFiles(load()), evidence());
    expect(rep.conclusion).toBe("files-match-authorised-release");
    expect(status(rep, "files-match-manifest")).toBe("verified:OK");
    expect(status(rep, "manifest-matches-release")).toBe("verified:OK");
    expect(status(rep, "valid-holochain-release")).toBe("verified:OK");
    expect(status(rep, "expected-website")).toBe("verified:OK");
    expect(status(rep, "expected-publisher")).toBe("verified:OK");
    expect(status(rep, "release-currency")).toBe("verified:LATEST_KNOWN");
    expect(status(rep, "conflicting-histories")).toBe("verified:NONE_OBSERVED");
    expect(status(rep, "evidence-sufficient")).toBe("verified:OK");
    for (const id of ["domain-control", "real-world-identity", "organisation-identity", "credential-status", "revocation-status", "website-safety"] as PropertyId[]) {
      expect(status(rep, id)).toBe("not-implemented:NOT_IMPLEMENTED");
    }
    expect(REASON_TEXT.LATEST_KNOWN).toMatch(/known to this verifier/);
    expect(REASON_TEXT.LATEST_KNOWN).toMatch(/newer one may exist/);
  });

  it("files copied onto an unauthorised website: identical files, other publisher and site", async () => {
    // B republished A's exact files as B's own website (same digest, B's key, B's site).
    const copied = obs(R2X, null, { site: SITE_B, author: B });
    const ev = evidence({ release: copied, site: { site: SITE_B, author: B, createdAt: NOW - 5000 }, history: { releases: [copied], unavailable: 0, truncated: false } });
    const rep = evaluate(ctx(), await verifyWebsiteFiles(load()), ev);
    expect(status(rep, "manifest-matches-release")).toBe("verified:OK"); // content integrity holds...
    expect(status(rep, "expected-website")).toBe("failed:WRONG_WEBSITE"); // ...identity does not
    expect(status(rep, "expected-publisher")).toBe("failed:WRONG_PUBLISHER");
    expect(rep.conclusion).toBe("release-not-authorised");
  });

  it("identical content published by different agents does not make them the same website", async () => {
    const byA = evaluate(ctx(), await verifyWebsiteFiles(load()), evidence());
    const relB = obs(R2X, null, { site: SITE_B, author: B });
    const byB = evaluate(ctx({ site: SITE_B, publisher: B }), await verifyWebsiteFiles(load()), evidence({ release: relB, site: { site: SITE_B, author: B, createdAt: 1 }, history: { releases: [relB], unavailable: 0, truncated: false } }));
    expect(byA.conclusion).toBe("files-match-authorised-release");
    expect(byB.conclusion).toBe("files-match-authorised-release");
    // Same fingerprint, but the website identities differ: only the expectation decides.
    expect(evaluate(ctx({ site: SITE_B, publisher: B }), await verifyWebsiteFiles(load()), evidence()).conclusion).toBe("release-not-authorised");
  });

  it("a valid signed release from an unknown publisher is not presented as authorised", async () => {
    const relB = obs(R2X, null, { site: SITE_B, author: B });
    const rep = evaluate({ publishingDna: NET, now: NOW }, await verifyWebsiteFiles(load()), evidence({ release: relB, site: { site: SITE_B, author: B, createdAt: 1 }, history: { releases: [relB], unavailable: 0, truncated: false } }));
    expect(status(rep, "expected-publisher")).toBe("not-checked:NO_EXPECTATION");
    expect(rep.conclusion).toBe("files-match-release-unknown-publisher");
    expect(CONCLUSION_TEXT[rep.conclusion]).toMatch(/nothing shows whose website this is/);
  });

  it("a release from the wrong public website or the wrong publisher", async () => {
    const files = await verifyWebsiteFiles(load());
    expect(status(evaluate(ctx({ site: SITE_B }), files, evidence()), "expected-website")).toBe("failed:WRONG_WEBSITE");
    expect(status(evaluate(ctx({ publisher: B }), files, evidence()), "expected-publisher")).toBe("failed:WRONG_PUBLISHER");
    expect(status(evaluate(ctx({ release: R2 }), files, evidence()), "valid-holochain-release")).toBe("failed:WRONG_RELEASE");
    // Site record owned by someone else than the release author.
    const ev = evidence({ site: { site: SITE_A, author: B, createdAt: 1 } });
    expect(status(evaluate(ctx(), files, ev), "expected-website")).toBe("failed:SITE_OWNER_DIFFERS");
  });

  it("a release from the wrong publishing network", async () => {
    const rep = evaluate(ctx(), await verifyWebsiteFiles(load()), evidence({ network: { protocol: PUBLISHING_PROTOCOL, publishingDna: OTHER_NET } }));
    expect(status(rep, "valid-holochain-release")).toBe("failed:WRONG_NETWORK");
    expect(rep.conclusion).toBe("release-not-authorised");
  });

  it("unsupported protocol and record versions", async () => {
    const files = await verifyWebsiteFiles(load());
    expect(status(evaluate(ctx(), files, evidence({ network: { protocol: "openweb-publishing/2", publishingDna: NET } })), "valid-holochain-release")).toBe("failed:UNSUPPORTED_PROTOCOL");
    const v2 = obs(R1, null, { schemaVersion: 2 });
    expect(status(evaluate(ctx(), files, evidence({ release: v2 })), "valid-holochain-release")).toBe("failed:UNSUPPORTED_RELEASE_FORMAT");
    const md5 = obs(R1, null, { digestAlgorithm: "md5" });
    expect(status(evaluate(ctx(), files, evidence({ release: md5 })), "valid-holochain-release")).toBe("failed:UNSUPPORTED_RELEASE_FORMAT");
    expect(parseEvidence({ ...evidence(), protocol: "openweb-release-evidence/2" })).toEqual({ ok: false, issue: "EVIDENCE_UNSUPPORTED" });
  });

  it("an older valid release presented as current is reported as historical", async () => {
    const r1 = obs(R1, null);
    const r2 = obs(R2, R1, { manifestDigest: "a".repeat(64) });
    const rep = evaluate(ctx(), await verifyWebsiteFiles(load()), evidence({ release: r1, history: { releases: [r2, r1], unavailable: 0, truncated: false } }));
    expect(status(rep, "release-currency")).toBe("verified:HISTORICAL");
    expect(rep.newerKnown).toEqual([R2]);
    expect(rep.conclusion).toBe("files-match-authorised-release"); // authorised, but old
  });

  it("conflicting releases with the same predecessor are detected and reported", async () => {
    const r1 = obs(R1, null);
    const r2 = obs(R2, R1, { manifestDigest: "a".repeat(64) });
    const r2x = obs(R2X, R1, { manifestDigest: "b".repeat(64) });
    const rep = evaluate(ctx(), await verifyWebsiteFiles(load()), evidence({ release: r1, history: { releases: [r1, r2, r2x], unavailable: 0, truncated: false } }));
    expect(status(rep, "conflicting-histories")).toBe("failed:CONFLICT_OBSERVED");
    expect(rep.newerKnown.sort()).toEqual([R2, R2X].sort());
    // Two "first" releases are also a conflict.
    const first2 = obs(R2, null, { manifestDigest: "c".repeat(64) });
    const rep2 = evaluate(ctx(), await verifyWebsiteFiles(load()), evidence({ history: { releases: [obs(R1, null), first2], unavailable: 0, truncated: false } }));
    expect(status(rep2, "conflicting-histories")).toBe("failed:CONFLICT_OBSERVED");
  });

  it("incomplete network visibility is never reported as complete", async () => {
    const files = await verifyWebsiteFiles(load());
    const partial = evaluate(ctx(), files, evidence({ history: { releases: [obs(R1, null)], unavailable: 2, truncated: false } }));
    expect(status(partial, "release-currency")).toBe("not-established:HISTORY_INCOMPLETE");
    expect(status(partial, "conflicting-histories")).toBe("not-established:HISTORY_INCOMPLETE");
    expect(status(partial, "evidence-sufficient")).toBe("not-established:HISTORY_INCOMPLETE");
    const truncated = evaluate(ctx(), files, evidence({ history: { releases: [obs(R1, null)], unavailable: 0, truncated: true } }));
    expect(status(truncated, "release-currency")).toBe("not-established:HISTORY_INCOMPLETE");
  });

  it("unavailable verification dependencies give insufficient evidence, never a success", async () => {
    const files = await verifyWebsiteFiles(load());
    const noSite = evaluate(ctx(), files, evidence({ site: null }));
    expect(status(noSite, "expected-website")).toBe("not-established:SITE_UNKNOWN");
    expect(noSite.conclusion).toBe("insufficient-evidence");
    const noHistory = evaluate(ctx(), files, evidence({ history: null }));
    expect(status(noHistory, "release-currency")).toBe("not-established:CURRENCY_UNKNOWN");
    const noFiles = evaluate(ctx(), null, evidence());
    expect(noFiles.conclusion).toBe("insufficient-evidence");
    const stale = evaluate(ctx(), files, evidence({ observedAt: NOW - 3_600_000 }));
    expect(status(stale, "evidence-sufficient")).toBe("not-established:EVIDENCE_STALE");
  });

  it("an untrusted gateway response is never treated as a valid signed record", async () => {
    const rep = evaluate(ctx(), await verifyWebsiteFiles(load()), evidence({ source: "unverified" }));
    expect(status(rep, "valid-holochain-release")).toBe("not-established:UNVERIFIED_SOURCE");
    expect(status(rep, "expected-publisher")).toBe("not-established:UNVERIFIED_SOURCE");
    expect(rep.conclusion).toBe("insufficient-evidence");
  });

  it.each([
    ["not an object", "release"],
    ["extra field", { ...evidence(), verified: true }],
    ["claims a trust score", { ...evidence(), trustScore: 100 }],
    ["bad release hash", { ...evidence(), release: { ...obs(R1, null), release: "uhCkk-not-a-hash" } }],
    ["agent key where a hash belongs", { ...evidence(), release: { ...obs(R1, null), site: A } }],
    ["uppercase digest", { ...evidence(), release: { ...obs(R1, null), manifestDigest: DIGEST.toUpperCase() } }],
    ["negative time", { ...evidence(), observedAt: -1 }],
    ["unknown source", { ...evidence(), source: "trusted-gateway" }],
    ["prototype pollution", JSON.parse(`{"__proto__":{"source":"holochain-agent"}}`) as unknown],
    ["oversized history", { ...evidence(), history: { releases: Array.from({ length: 1001 }, () => obs(R1, null)), unavailable: 0, truncated: false } }],
  ])("a malformed gateway response is refused: %s", (_name, input) => {
    expect(parseEvidence(input).ok).toBe(false);
  });

  it("well-formed evidence round-trips through the strict parser", () => {
    const ev = evidence();
    expect(parseEvidence(JSON.parse(JSON.stringify(ev)) as unknown)).toEqual({ ok: true, evidence: ev });
  });

  it("future properties are never reported as verified, whatever the evidence", async () => {
    const files = await verifyWebsiteFiles(load());
    for (const ev of [evidence(), evidence({ source: "unverified" }), evidence({ history: null })]) {
      const rep = evaluate(ctx(), files, ev);
      for (const id of ["domain-control", "real-world-identity", "organisation-identity", "credential-status", "revocation-status", "website-safety"] as PropertyId[]) {
        expect(status(rep, id)).toBe("not-implemented:NOT_IMPLEMENTED");
      }
    }
  });

  it("wording never claims security, phishing protection, verified business or global latest", () => {
    const all = [...Object.values(PROPERTY_TEXT), ...Object.values(REASON_TEXT), ...Object.values(CONCLUSION_TEXT), ...LIMITS_TEXT].join("\n").toLowerCase();
    for (const banned of ["website secure", "is secure", "phishing protected", "phishing-protected", "verified business", "guaranteed", "globally latest", "trust score", "trusted website"]) {
      expect(all).not.toContain(banned);
    }
    expect(LIMITS_TEXT.join(" ")).toMatch(/Publisher identity has not been independently verified/);
    expect(LIMITS_TEXT.join(" ")).toMatch(/badge/);
  });
});
