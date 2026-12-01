// M6: deployment-package inspection and the deployment authorisation policy.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseEvidence, type ReleaseEvidence } from "../../shared/release-verify.ts";
import { writeZip } from "../../shared/zip.ts";
import { authoriseDeployment, inspectPackage } from "./package.ts";
import { evidenceFor, expectationFor, fakeAction, fakeAgent, fakeDna, makeSite, manifestOf, newIdentity, observation, sha256, zipOf } from "./test-helpers.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const FIX = path.join(ROOT, "ui/tests/fixtures");

describe("inspectPackage", () => {
  it("accepts the real M5 release fixture and reports its fingerprint", async () => {
    const p = await inspectPackage(new Uint8Array(readFileSync(path.join(FIX, "verification/release-website.zip"))));
    const ev = JSON.parse(readFileSync(path.join(FIX, "verification/release-evidence.json"), "utf8")) as ReleaseEvidence;
    expect(p.issues).toEqual([]);
    expect(p.ok).toBe(true);
    expect(p.manifestDigest).toBe(ev.release.manifestDigest);
  });

  it("accepts a synthetic website and never changes its bytes", async () => {
    const s = makeSite("Hello");
    const p = await inspectPackage(s.zip);
    expect(p.ok).toBe(true);
    expect(p.manifestDigest).toBe(s.digest);
    for (const [k, v] of s.files) expect(Buffer.compare(Buffer.from(p.files.get(k)!), Buffer.from(v))).toBe(0);
  });

  it("refuses every hostile archive fixture (M4 set)", async () => {
    const dir = path.join(FIX, "archives/malicious");
    const names = readdirSync(dir).filter((n) => n.endsWith(".openweb"));
    expect(names.length).toBeGreaterThan(70);
    for (const n of names) {
      const p = await inspectPackage(new Uint8Array(readFileSync(path.join(dir, n))));
      expect(p.ok, n).toBe(false);
      expect(p.files.size, n).toBe(0);
    }
  });

  it("names the structural reason for traversal, symlinks, duplicates and bombs", async () => {
    const code = async (n: string) => (await inspectPackage(new Uint8Array(readFileSync(path.join(FIX, "archives/malicious", n))))).issues[0]?.code;
    expect(await code("symlink-entry.openweb")).toBe("SYMLINK");
    expect(await code("duplicate-path.openweb")).toBe("DUPLICATE_PATH");
    expect(await code("case-duplicate-path.openweb")).toBe("DUPLICATE_PATH");
    expect(await code("path-traversal.openweb")).toBe("UNSAFE_PATH");
    expect(await code("absolute-path.openweb")).toBe("UNSAFE_PATH");
    // (these hostile fixtures are .openweb projects, so "EDITABLE_PROJECT" may come first)
    expect(["DECOMPRESSION_LIMIT", "ARCHIVE_TOO_LARGE", "ARCHIVE_INVALID", "EDITABLE_PROJECT"]).toContain(await code("deflate-bomb-lying-size.openweb"));
  });

  it("refuses an editable project backup (.openweb) - never exposed to a host", async () => {
    const p = await inspectPackage(new Uint8Array(readFileSync(path.join(FIX, "archives/valid/synthetic-bakery.openweb"))));
    expect(p.ok).toBe(false);
    expect(p.issues[0]?.code).toBe("EDITABLE_PROJECT");
  });

  it("refuses files outside the static-site layout even when the manifest lists them", async () => {
    for (const extra of [".htaccess", "run.sh", "server.js", "assets/x.svg", ".git/config", "admin/index.html", "index.php"]) {
      const s = makeSite("x");
      s.files.delete("openweb-manifest.json");
      s.files.set(extra, new TextEncoder().encode("echo hi"));
      s.files.set("openweb-manifest.json", manifestOf(s.files));
      const p = await inspectPackage(zipOf(s.files));
      expect(p.ok, extra).toBe(false);
      expect(p.issues.some((i) => i.code === "UNSUPPORTED_FILE"), extra).toBe(true);
    }
  });

  it("refuses an asset whose name is not its content hash, or whose bytes are not its image type", async () => {
    const s = makeSite("x");
    const [asset] = [...s.files.keys()].filter((k) => k.startsWith("assets/"));
    const bytes = s.files.get(asset!)!;
    const renamed = new Map(s.files);
    renamed.delete(asset!);
    renamed.delete("openweb-manifest.json");
    renamed.set(`assets/${"0".repeat(64)}.png`, bytes);
    renamed.set("openweb-manifest.json", manifestOf(renamed));
    expect((await inspectPackage(zipOf(renamed))).issues.map((i) => i.code)).toContain("ASSET_NAME_MISMATCH");

    const script = new TextEncoder().encode("#!/bin/sh\nrm -rf /\n");
    const disguised = new Map(s.files);
    disguised.delete(asset!);
    disguised.delete("openweb-manifest.json");
    disguised.set(`assets/${sha256(script)}.png`, script);
    disguised.set("openweb-manifest.json", manifestOf(disguised));
    expect((await inspectPackage(zipOf(disguised))).issues.map((i) => i.code)).toContain("IMAGE_TYPE_MISMATCH");
  });

  it("refuses altered HTML, CSS, image, manifest; missing and unexpected files", async () => {
    const s = makeSite("Original");
    const variants: Record<string, Map<string, Uint8Array>> = {};
    const alter = (k: string) => {
      const m = new Map(s.files);
      const b = new Uint8Array(m.get(k)!);
      b[b.length - 2] = (b[b.length - 2]! + 1) & 0xff;
      m.set(k, b);
      return m;
    };
    variants["html"] = alter("index.html");
    variants["css"] = alter("styles.css");
    variants["image"] = alter([...s.files.keys()].find((k) => k.startsWith("assets/"))!);
    const missing = new Map(s.files);
    missing.delete("styles.css");
    variants["missing"] = missing;
    const unexpected = new Map(s.files);
    const extra = makeSite("Other", "#000").files;
    const extraAsset = [...extra.keys()].find((k) => k.startsWith("assets/"))!;
    unexpected.set(extraAsset.replace(/[0-9a-f]{64}/, sha256("x")), new TextEncoder().encode("x")); // unlisted
    variants["unexpected"] = unexpected;
    const listedNotLastByte = new Map(s.files);
    listedNotLastByte.set("openweb-manifest.json", new TextEncoder().encode(new TextDecoder().decode(s.files.get("openweb-manifest.json")).replace(/"bytes":(\d+)/, (_m, n: string) => `"bytes":${Number(n) + 1}`)));
    variants["manifest-size"] = listedNotLastByte;
    for (const [name, files] of Object.entries(variants)) {
      const p = await inspectPackage(zipOf(files));
      expect(p.ok, name).toBe(false);
    }
    // A self-consistent manifest change is a DIFFERENT fingerprint: the package is
    // well-formed, but it is not the signed release, so authorisation refuses it.
    const man = new Map(s.files);
    man.set("openweb-manifest.json", new TextEncoder().encode(new TextDecoder().decode(s.files.get("openweb-manifest.json")).replace("openweb-studio-static/1", "openweb-studio-static/2")));
    const p = await inspectPackage(zipOf(man));
    expect(p.manifestDigest).not.toBe(s.digest);
    const id = newIdentity();
    const r = observation(id, s.digest);
    expect(authoriseDeployment(p, evidenceFor(id, r), expectationFor(id, r.release))).toMatchObject({ ok: false, refusal: "FILES_DO_NOT_MATCH_RELEASE" });
  });

  it("refuses oversized archives before parsing", async () => {
    const p = await inspectPackage(new Uint8Array(7 * 1024 * 1024));
    expect(p.issues[0]?.code).toBe("ARCHIVE_TOO_LARGE");
  });

  it("refuses non-UTF-8 HTML", async () => {
    const s = makeSite("x");
    s.files.set("index.html", new Uint8Array([0x3c, 0xff, 0xfe, 0x3e]));
    s.files.set("openweb-manifest.json", manifestOf(s.files));
    expect((await inspectPackage(zipOf(s.files))).issues.map((i) => i.code)).toContain("TEXT_NOT_UTF8");
  });

  it("a non-zip and an empty file are refused", async () => {
    expect((await inspectPackage(new Uint8Array([1, 2, 3]))).ok).toBe(false);
    expect((await inspectPackage(writeZip([]))).ok).toBe(false);
  });
});

describe("authoriseDeployment", () => {
  const id = newIdentity();
  const s = makeSite("Bakery");
  const rel = observation(id, s.digest);

  it("authorises the expected release of the expected website by the expected publisher", async () => {
    const a = authoriseDeployment(await inspectPackage(s.zip), evidenceFor(id, rel), expectationFor(id, rel.release));
    expect(a.ok).toBe(true);
  });

  it("accepts the real M5 two-agent evidence for its real package (at its observation time)", async () => {
    const raw = JSON.parse(readFileSync(path.join(FIX, "verification/release-evidence.json"), "utf8")) as unknown;
    const ev = parseEvidence(raw);
    expect(ev.ok).toBe(true);
    if (!ev.ok) return;
    const e = ev.evidence;
    const pkg = await inspectPackage(new Uint8Array(readFileSync(path.join(FIX, "verification/release-website.zip"))));
    const exp = { publishingDna: e.network.publishingDna, site: e.release.site, publisher: e.release.author, release: e.release.release };
    expect(authoriseDeployment(pkg, e, exp, { now: e.observedAt + 1000 }).ok).toBe(true);
    // the same evidence, a day later, is stale: re-observe before deploying
    expect(authoriseDeployment(pkg, e, exp, { now: e.observedAt + 86_400_000 })).toMatchObject({ ok: false, refusal: "EVIDENCE_STALE" });
    const altered = await inspectPackage(new Uint8Array(readFileSync(path.join(FIX, "verification/release-website-altered.zip"))));
    expect(authoriseDeployment(altered, e, exp, { now: e.observedAt + 1000 })).toMatchObject({ ok: false, refusal: "PACKAGE_INVALID" });
  });

  const refusals: [string, () => Promise<{ ok: boolean; refusal?: string }>, string][] = [
    ["unexpected publisher", async () => authoriseDeployment(await inspectPackage(s.zip), evidenceFor(id, rel), { ...expectationFor(id, rel.release), publisher: fakeAgent() }), "WRONG_PUBLISHER"],
    ["wrong public website", async () => authoriseDeployment(await inspectPackage(s.zip), evidenceFor(id, rel), { ...expectationFor(id, rel.release), site: fakeAction() }), "WRONG_WEBSITE"],
    ["wrong network / DNA", async () => authoriseDeployment(await inspectPackage(s.zip), evidenceFor(id, rel), { ...expectationFor(id, rel.release), publishingDna: fakeDna() }), "WRONG_NETWORK"],
    ["wrong release", async () => authoriseDeployment(await inspectPackage(s.zip), evidenceFor(id, rel), { ...expectationFor(id, fakeAction()) }), "WRONG_RELEASE"],
    ["files of another release", async () => authoriseDeployment(await inspectPackage(makeSite("Other").zip), evidenceFor(id, rel), expectationFor(id, rel.release)), "FILES_DO_NOT_MATCH_RELEASE"],
    ["evidence not from a Holochain agent", async () => authoriseDeployment(await inspectPackage(s.zip), { ...evidenceFor(id, rel), source: "unverified" }, expectationFor(id, rel.release)), "EVIDENCE_NOT_FROM_HOST_PEER"],
    ["stale evidence", async () => authoriseDeployment(await inspectPackage(s.zip), evidenceFor(id, rel, [rel], Date.now() - 20 * 60_000), expectationFor(id, rel.release)), "EVIDENCE_STALE"],
    ["evidence from the future", async () => authoriseDeployment(await inspectPackage(s.zip), evidenceFor(id, rel, [rel], Date.now() + 5 * 60_000), expectationFor(id, rel.release)), "EVIDENCE_STALE"],
    ["release signed by another key on the same site record", async () => {
      const forged = { ...rel, author: fakeAgent() };
      return authoriseDeployment(await inspectPackage(s.zip), evidenceFor(id, forged, [forged]), expectationFor(id, rel.release));
    }, "WRONG_WEBSITE"],
  ];
  it.each(refusals)("refuses: %s", async (_n, run, refusal) => {
    expect(await run()).toMatchObject({ ok: false, refusal });
  });

  it("an older (superseded) release is refused unless explicitly allowed", async () => {
    const newer = observation(id, makeSite("v2").digest, fakeAction(), rel.release);
    const ev = evidenceFor(id, rel, [rel, newer]);
    expect(authoriseDeployment(await inspectPackage(s.zip), ev, expectationFor(id, rel.release))).toMatchObject({ ok: false, refusal: "HISTORICAL_RELEASE" });
    expect(authoriseDeployment(await inspectPackage(s.zip), ev, expectationFor(id, rel.release), { allowHistorical: true })).toMatchObject({ ok: true, historical: true });
  });

  it("an exact clone published by another key is refused for the expected website", async () => {
    // A phisher republishes identical files under their own site and key: the files match
    // THEIR release, but the host operator expects the legitimate website and publisher.
    const phisher = newIdentity();
    const cloneRel = observation({ ...phisher, dna: id.dna }, s.digest);
    const a = authoriseDeployment(await inspectPackage(s.zip), evidenceFor({ ...phisher, dna: id.dna }, cloneRel), expectationFor(id, cloneRel.release));
    expect(a.ok).toBe(false);
  });
});
