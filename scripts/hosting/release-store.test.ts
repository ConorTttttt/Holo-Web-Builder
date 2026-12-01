// M6: immutable release storage, atomic activation, idempotent retries, rollback.
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ReleaseStore, StoreError, type DeploymentRecord } from "./release-store.ts";
import { fakeAction, makeSite, newIdentity, type Site } from "./test-helpers.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    // release dirs are read-only by design: make them removable
    const fix = (p: string): void => {
      if (lstatSync(p).isDirectory() && !lstatSync(p).isSymbolicLink()) {
        chmodSync(p, 0o700);
        for (const n of readdirSync(p)) fix(path.join(p, n));
      }
    };
    if (existsSync(d)) fix(d);
    rmSync(d, { recursive: true, force: true });
  }
});
function host(): ReleaseStore {
  const d = mkdtempSync(path.join(tmpdir(), "owhost-"));
  dirs.push(d);
  return ReleaseStore.open(path.join(d, "host"));
}
const id = newIdentity();
function rec(s: Site, release = fakeAction()): Omit<DeploymentRecord, "format" | "label" | "files" | "bytes"> {
  return { manifestDigest: s.digest, release, site: id.site, publisher: id.author, publishingDna: id.dna, verifiedAt: Date.now(), evidenceObservedAt: Date.now(), historicalAtVerification: false };
}
const served = (h: ReleaseStore, label: string, file = "index.html") => readFileSync(path.join(h.siteDir(label), "active", file), "utf8");

describe("ReleaseStore", () => {
  it("deploys into an immutable, read-only release directory and activates it atomically", async () => {
    const h = host();
    const v1 = makeSite("Version one");
    const r = await h.deploy("bakery", v1.files, rec(v1));
    expect(r).toEqual({ stored: "new", activated: true, previous: null });
    expect(h.activeDigest("bakery")).toBe(v1.digest);
    expect(readlinkSync(path.join(h.siteDir("bakery"), "active"))).toBe(`releases/${v1.digest}`);
    expect(served(h, "bakery")).toContain("Version one");
    const rel = path.join(h.siteDir("bakery"), "releases", v1.digest);
    expect(statSync(rel).mode & 0o777).toBe(0o555);
    expect(statSync(path.join(rel, "index.html")).mode & 0o777).toBe(0o444);
    expect(statSync(h.root).mode & 0o777).toBe(0o700);
    // only the website's own files are under the served tree; records live elsewhere
    expect(readdirSync(rel).sort()).toEqual(["assets", "index.html", "openweb-manifest.json", "styles.css"]);
    expect(readdirSync(h.siteDir("bakery")).sort()).toEqual(["active", "releases"]);
    expect(existsSync(path.join(h.root, "state", "bakery", "records", `${v1.digest}.json`))).toBe(true);
    expect(statSync(path.join(h.root, "state")).mode & 0o777).toBe(0o700);
  });

  it("retries are idempotent: same release -> same directory, no duplicate, no re-activation", async () => {
    const h = host();
    const v1 = makeSite("One");
    const r1 = rec(v1);
    await h.deploy("bakery", v1.files, r1);
    const again = await h.deploy("bakery", v1.files, r1);
    expect(again).toEqual({ stored: "existing", activated: false, previous: v1.digest });
    expect(readdirSync(path.join(h.siteDir("bakery"), "releases"))).toEqual([v1.digest]);
    expect(h.activations("bakery")).toHaveLength(1);
    expect(readdirSync(path.join(h.root, "staging"))).toEqual([]);
  });

  it("a second version replaces the first; rollback restores it after re-verifying the stored bytes", async () => {
    const h = host();
    const v1 = makeSite("One");
    const v2 = makeSite("Two", "#123456");
    await h.deploy("bakery", v1.files, rec(v1));
    await h.deploy("bakery", v2.files, rec(v2));
    expect(served(h, "bakery")).toContain("Two");
    expect(h.releases("bakery").map((r) => [r.record.manifestDigest, r.active])).toEqual([
      [v1.digest, false],
      [v2.digest, true],
    ]);
    const rb = await h.rollback("bakery", v1.digest);
    expect(rb.previous).toBe(v2.digest);
    expect(served(h, "bakery")).toContain("One");
    expect(h.activations("bakery").map((a) => a.action)).toEqual(["deploy", "deploy", "rollback"]);
    await expect(h.rollback("bakery", v1.digest)).rejects.toMatchObject({ code: "ALREADY_ACTIVE" });
    await expect(h.rollback("bakery", "f".repeat(64))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rollback refuses a release whose stored files changed at rest (and keeps serving the current one)", async () => {
    const h = host();
    const v1 = makeSite("One");
    const v2 = makeSite("Two");
    await h.deploy("bakery", v1.files, rec(v1));
    await h.deploy("bakery", v2.files, rec(v2));
    const f = path.join(h.siteDir("bakery"), "releases", v1.digest, "styles.css");
    chmodSync(path.dirname(f), 0o755);
    chmodSync(f, 0o644);
    writeFileSync(f, "body{background:red}");
    await expect(h.rollback("bakery", v1.digest)).rejects.toMatchObject({ code: "AT_REST_MISMATCH" });
    expect(h.activeDigest("bakery")).toBe(v2.digest);
  });

  it("a planted symbolic link inside a stored release fails re-verification", async () => {
    const h = host();
    const v1 = makeSite("One");
    const v2 = makeSite("Two");
    await h.deploy("bakery", v1.files, rec(v1));
    await h.deploy("bakery", v2.files, rec(v2));
    const dir = path.join(h.siteDir("bakery"), "releases", v1.digest);
    chmodSync(dir, 0o755);
    symlinkSync("/etc/passwd", path.join(dir, "passwd.html"));
    expect((await h.verifyAtRest("bakery", v1.digest)).ok).toBe(false);
    await expect(h.rollback("bakery", v1.digest)).rejects.toMatchObject({ code: "AT_REST_MISMATCH" });
  });

  it("a retry over a tampered leftover quarantines it and stores the verified bytes again", async () => {
    const h = host();
    const v1 = makeSite("One");
    const v2 = makeSite("Two");
    await h.deploy("bakery", v1.files, rec(v1));
    await h.deploy("bakery", v2.files, rec(v2));
    const f = path.join(h.siteDir("bakery"), "releases", v1.digest, "index.html");
    chmodSync(path.dirname(f), 0o755);
    chmodSync(f, 0o644);
    writeFileSync(f, "tampered");
    const r = await h.deploy("bakery", v1.files, rec(v1));
    expect(r.stored).toBe("new");
    expect(served(h, "bakery")).toContain("One");
    expect(readdirSync(path.join(h.root, "state", "bakery", "quarantine"))).toHaveLength(1);
  });

  it("never quarantines the ACTIVE release (the live website stays up; the operator must look)", async () => {
    const h = host();
    const v1 = makeSite("One");
    await h.deploy("bakery", v1.files, rec(v1));
    const f = path.join(h.siteDir("bakery"), "releases", v1.digest, "index.html");
    chmodSync(path.dirname(f), 0o755);
    chmodSync(f, 0o644);
    writeFileSync(f, "tampered");
    await expect(h.deploy("bakery", v1.files, rec(v1))).rejects.toMatchObject({ code: "AT_REST_MISMATCH" });
    expect(h.activeDigest("bakery")).toBe(v1.digest);
  });

  it("one deployment per website at a time; a dead process's lock is taken over", async () => {
    const h = host();
    const v1 = makeSite("One");
    mkdirSync(path.join(h.root, "locks"), { recursive: true });
    writeFileSync(path.join(h.root, "locks", "bakery.lock"), JSON.stringify({ pid: process.ppid, at: 0 }));
    await expect(h.deploy("bakery", v1.files, rec(v1))).rejects.toMatchObject({ code: "BUSY" });
    expect(h.activeDigest("bakery")).toBeNull();
    writeFileSync(path.join(h.root, "locks", "bakery.lock"), JSON.stringify({ pid: 2 ** 22 + 12345, at: 0 }));
    await h.deploy("bakery", v1.files, rec(v1));
    expect(h.activeDigest("bakery")).toBe(v1.digest);
    // other websites are independent
    const other = makeSite("Other");
    await h.deploy("florist", other.files, rec(other));
    expect(served(h, "florist")).toContain("Other");
    expect(served(h, "bakery")).toContain("One");
  });

  it("site labels cannot address other paths", async () => {
    const h = host();
    for (const bad of ["../x", "a/b", ".hidden", "UPPER", "", "x".repeat(64), "a b"]) {
      expect(() => h.siteDir(bad), bad).toThrow(StoreError);
    }
  });

  it("refuses to adopt a non-empty directory that is not a host root, or a symlinked root", () => {
    const d = mkdtempSync(path.join(tmpdir(), "owhost-"));
    dirs.push(d);
    writeFileSync(path.join(d, "important.txt"), "keep");
    expect(() => ReleaseStore.open(d)).toThrow(StoreError);
    expect(readFileSync(path.join(d, "important.txt"), "utf8")).toBe("keep");
    symlinkSync(d, path.join(d, "..", `${path.basename(d)}-link`));
    dirs.push(path.join(d, "..", `${path.basename(d)}-link`));
    expect(() => ReleaseStore.open(path.join(d, "..", `${path.basename(d)}-link`))).toThrow(StoreError);
  });

  it("deploy refuses unsafe file paths even if a caller bypassed inspection", async () => {
    const h = host();
    const s = makeSite("x");
    const files = new Map(s.files);
    files.set("../escape.html", new Uint8Array([1]));
    await expect(h.deploy("bakery", files, rec(s))).rejects.toBeInstanceOf(StoreError);
    expect(existsSync(path.join(h.root, "sites", "escape.html"))).toBe(false);
    expect(h.activeDigest("bakery")).toBeNull();
  });
});
