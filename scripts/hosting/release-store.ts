/**
 * Milestone 6: host-side storage of verified website releases (docs/hosting/deployment-protocol.md).
 *
 *   <root>/                         0700  host state (never served)
 *     host.json                           {"format":"openweb-host/1"}
 *     sites/                        0755  the ONLY directory a web server may read (read-only)
 *       <label>/                    0755
 *         releases/<digest>/        0555  immutable verified files (0444), nothing else
 *         active -> releases/<digest>     symlink, replaced atomically by rename(2)
 *     state/<label>/                0700  NOT under sites/: records and activation log
 *         records/<digest>.json           deployment record (what was verified, when)
 *         activations.jsonl               append-only activation / rollback log
 *         quarantine/                     release directories that failed re-verification
 *     staging/                      0700  per-attempt temporary directories
 *     locks/<label>.lock                  one deployment per website at a time
 *
 * Guarantees (tested in release-store.test.ts and hosting-faults.test.ts):
 * - a release directory exists under releases/ only after ALL its files were written and
 *   synced (staged elsewhere, then one rename);
 * - `active` always points at a complete release, or does not exist yet;
 * - a failure at any point leaves the previous active release serving;
 * - retries are idempotent (the release directory is keyed by its manifest digest);
 * - rollback re-verifies the stored bytes and never touches Holochain.
 */
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { MANIFEST_PATH, verifyWebsiteFiles } from "../../shared/release-verify.ts";

export const SITE_LABEL = /^[a-z0-9][a-z0-9-]{0,62}$/;
const DIGEST = /^[0-9a-f]{64}$/;
export const HOST_FORMAT = "openweb-host/1";
export const RECORD_FORMAT = "openweb-deployment/1";

export type FaultPoint =
  | "after-validation"
  | "during-staging"
  | "before-store"
  | "after-store"
  | "after-record"
  | "during-activation"
  | "after-activation"
  | "during-rollback";

export class StoreError extends Error {
  readonly code: "BUSY" | "INVALID_LABEL" | "NOT_FOUND" | "NOT_A_HOST" | "AT_REST_MISMATCH" | "ALREADY_ACTIVE" | "INCOMPLETE";
  constructor(code: StoreError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

/** What the host verified about a stored release. Public data only. */
export interface DeploymentRecord {
  format: typeof RECORD_FORMAT;
  label: string;
  manifestDigest: string;
  release: string;
  site: string;
  publisher: string;
  publishingDna: string;
  /** When this host verified the package against the release (ms). */
  verifiedAt: number;
  /** When the host's publishing peer observed the release evidence (ms). */
  evidenceObservedAt: number;
  /** Whether a newer release was already known to the host's peer at verification time. */
  historicalAtVerification: boolean;
  files: number;
  bytes: number;
}

export interface Activation {
  at: number;
  action: "deploy" | "rollback";
  digest: string;
  release: string;
  previous: string | null;
}

export interface StoreOptions {
  /** Test hook: called at each fault point (the fault tests make it exit the process). */
  fault?: (p: FaultPoint) => void;
  now?: () => number;
}

function syncDir(dir: string): void {
  const fd = openSync(dir, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function writeFileSynced(file: string, data: Uint8Array | string, mode: number): void {
  const fd = openSync(file, "wx", 0o600);
  try {
    const buf = typeof data === "string" ? Buffer.from(data, "utf8") : data;
    let off = 0;
    while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  chmodSync(file, mode);
}

/** Remove a tree we created, including read-only (0555/0444) parts. Never follows links. */
function removeTree(p: string): void {
  if (!existsSync(p) && !isLink(p)) return;
  const st = lstatSync(p);
  if (st.isDirectory()) {
    chmodSync(p, 0o700);
    for (const n of readdirSync(p)) removeTree(path.join(p, n));
  }
  rmSync(p, { recursive: true, force: true });
}

function isLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Read a release directory: regular files only, no links, no special files. */
export function readReleaseDir(dir: string): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const walk = (d: string, rel: string): void => {
    for (const n of readdirSync(d)) {
      const abs = path.join(d, n);
      const r = rel === "" ? n : `${rel}/${n}`;
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) throw new StoreError("AT_REST_MISMATCH", `symbolic link in a release: ${r}`);
      if (st.isDirectory()) walk(abs, r);
      else if (st.isFile()) out.set(r, new Uint8Array(readFileSync(abs)));
      else throw new StoreError("AT_REST_MISMATCH", `special file in a release: ${r}`);
    }
  };
  walk(dir, "");
  return out;
}

export class ReleaseStore {
  readonly root: string;
  private readonly opts: StoreOptions;

  private constructor(root: string, opts: StoreOptions) {
    this.root = root;
    this.opts = opts;
  }

  /** Open (or create) a host root. Refuses a non-empty directory that is not a host root. */
  static open(root: string, opts: StoreOptions = {}): ReleaseStore {
    const abs = path.resolve(root);
    const marker = path.join(abs, "host.json");
    if (existsSync(abs) && !existsSync(marker) && readdirSync(abs).length > 0) {
      throw new StoreError("NOT_A_HOST", "the host directory exists and is not an OpenWeb host directory");
    }
    if (isLink(abs)) throw new StoreError("NOT_A_HOST", "the host directory must not be a symbolic link");
    mkdirSync(abs, { recursive: true, mode: 0o700 });
    chmodSync(abs, 0o700);
    for (const [d, m] of [["sites", 0o755], ["state", 0o700], ["staging", 0o700], ["locks", 0o700]] as const) {
      mkdirSync(path.join(abs, d), { recursive: true, mode: m });
      chmodSync(path.join(abs, d), m);
    }
    if (!existsSync(marker)) writeFileSynced(marker, JSON.stringify({ format: HOST_FORMAT }) + "\n", 0o600);
    return new ReleaseStore(abs, opts);
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }
  private fault(p: FaultPoint): void {
    this.opts.fault?.(p);
  }

  siteDir(label: string): string {
    if (!SITE_LABEL.test(label)) throw new StoreError("INVALID_LABEL", "site labels are 1-63 lowercase letters, digits or '-'");
    return path.join(this.root, "sites", label);
  }
  private stateDir(label: string): string {
    this.siteDir(label);
    return path.join(this.root, "state", label);
  }
  private ensureSite(label: string): void {
    const s = this.siteDir(label);
    mkdirSync(path.join(s, "releases"), { recursive: true, mode: 0o755 });
    chmodSync(s, 0o755);
    chmodSync(path.join(s, "releases"), 0o755);
    const st = this.stateDir(label);
    mkdirSync(path.join(st, "records"), { recursive: true, mode: 0o700 });
    chmodSync(st, 0o700);
  }

  // ---------------------------------------------------------------- locking

  /** Exclusive per-website lock. A lock of a dead process is taken over. */
  private lock(label: string): () => void {
    const f = path.join(this.root, "locks", `${label}.lock`);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        writeFileSynced(f, JSON.stringify({ pid: process.pid, at: this.now() }), 0o600);
        return () => {
          try {
            unlinkSync(f);
          } catch {
            /* already gone */
          }
        };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        let pid = 0;
        try {
          pid = (JSON.parse(readFileSync(f, "utf8")) as { pid: number }).pid;
        } catch {
          /* half-written lock: treat as stale */
        }
        if (pid > 0 && pid !== process.pid && processAlive(pid)) {
          throw new StoreError("BUSY", "another deployment of this website is in progress");
        }
        unlinkSync(f);
      }
    }
    throw new StoreError("BUSY", "could not take the deployment lock");
  }

  // ---------------------------------------------------------------- records

  record(label: string, digest: string): DeploymentRecord | null {
    if (!DIGEST.test(digest)) return null;
    const f = path.join(this.stateDir(label), "records", `${digest}.json`);
    if (!existsSync(f)) return null;
    return JSON.parse(readFileSync(f, "utf8")) as DeploymentRecord;
  }

  private writeRecord(label: string, r: DeploymentRecord): void {
    const dir = path.join(this.stateDir(label), "records");
    const tmp = path.join(dir, `.${r.manifestDigest}.${randomBytes(4).toString("hex")}.tmp`);
    writeFileSynced(tmp, JSON.stringify(r, null, 2) + "\n", 0o600);
    renameSync(tmp, path.join(dir, `${r.manifestDigest}.json`));
    syncDir(dir);
  }

  private appendActivation(label: string, a: Activation): void {
    const f = path.join(this.stateDir(label), "activations.jsonl");
    const fd = openSync(f, "a", 0o600);
    try {
      writeSync(fd, JSON.stringify(a) + "\n");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  activations(label: string): Activation[] {
    const f = path.join(this.stateDir(label), "activations.jsonl");
    if (!existsSync(f)) return [];
    return readFileSync(f, "utf8")
      .split("\n")
      .filter((l) => l.trim() !== "")
      .flatMap((l) => {
        try {
          return [JSON.parse(l) as Activation];
        } catch {
          return []; // a torn last line after a crash
        }
      });
  }

  // ---------------------------------------------------------------- reading

  /** The digest `active` points at, or null. */
  activeDigest(label: string): string | null {
    const link = path.join(this.siteDir(label), "active");
    if (!isLink(link)) return null;
    const m = /^releases\/([0-9a-f]{64})$/.exec(readlinkSync(link));
    return m === null ? null : (m[1] as string);
  }

  /** Stored releases that have a record (deployable / rollback targets). */
  releases(label: string): { record: DeploymentRecord; active: boolean }[] {
    const dir = path.join(this.siteDir(label), "releases");
    if (!existsSync(dir)) return [];
    const active = this.activeDigest(label);
    return readdirSync(dir)
      .filter((d) => DIGEST.test(d))
      .flatMap((d) => {
        const r = this.record(label, d);
        return r === null ? [] : [{ record: r, active: d === active }];
      })
      .sort((a, b) => a.record.verifiedAt - b.record.verifiedAt);
  }

  /** Re-verify a stored release's bytes (detects changes at rest). */
  async verifyAtRest(label: string, digest: string): Promise<{ ok: boolean; reason?: string }> {
    const dir = path.join(this.siteDir(label), "releases", digest);
    if (!existsSync(dir)) return { ok: false, reason: "missing" };
    let files: Map<string, Uint8Array>;
    try {
      files = readReleaseDir(dir);
    } catch (e) {
      return { ok: false, reason: e instanceof StoreError ? e.message : "unreadable" };
    }
    const check = await verifyWebsiteFiles(files);
    if (!check.ok) return { ok: false, reason: check.issues.map((i) => i.code).join(",") };
    if (check.manifestDigest !== digest) return { ok: false, reason: "digest" };
    return { ok: true };
  }

  // ---------------------------------------------------------------- writing

  /**
   * Store (if needed) and activate a release whose files were ALREADY verified and
   * authorised (scripts/hosting/package.ts). Idempotent per manifest digest.
   */
  async deploy(label: string, files: ReadonlyMap<string, Uint8Array>, rec: Omit<DeploymentRecord, "format" | "label" | "files" | "bytes">): Promise<{ stored: "new" | "existing"; activated: boolean; previous: string | null }> {
    const digest = rec.manifestDigest;
    if (!DIGEST.test(digest)) throw new StoreError("INCOMPLETE", "invalid digest");
    this.ensureSite(label);
    const unlock = this.lock(label);
    try {
      this.cleanupInterrupted(label);
      this.fault("after-validation");
      const target = path.join(this.siteDir(label), "releases", digest);
      let stored: "new" | "existing" = "existing";
      if (existsSync(target)) {
        // Present from an earlier attempt: it must be byte-identical to what we verified.
        const at = await this.verifyAtRest(label, digest);
        const same = at.ok && sameFiles(readReleaseDir(target), files);
        if (!same) {
          // Never pull the live website out from under visitors: an operator must look.
          if (this.activeDigest(label) === digest) throw new StoreError("AT_REST_MISMATCH", "the ACTIVE release's stored files no longer match; not changed");
          this.quarantine(label, digest);
          stored = "new";
        }
      } else stored = "new";
      if (stored === "new") this.stage(label, digest, files);
      let bytes = 0;
      for (const d of files.values()) bytes += d.length;
      const existing = this.record(label, digest);
      if (existing === null || existing.release !== rec.release) {
        this.writeRecord(label, { format: RECORD_FORMAT, label, ...rec, files: files.size - 1, bytes });
      }
      this.fault("after-record");
      const previous = this.activeDigest(label);
      if (previous === digest) {
        // A retry after a crash between activation and logging: repair the log only.
        const last = this.activations(label).at(-1);
        if (last?.digest !== digest) this.appendActivation(label, { at: this.now(), action: "deploy", digest, release: rec.release, previous: last?.digest ?? null });
        return { stored, activated: false, previous };
      }
      this.switchActive(label, digest, "during-activation");
      this.fault("after-activation");
      this.appendActivation(label, { at: this.now(), action: "deploy", digest, release: rec.release, previous });
      if (this.activeDigest(label) !== digest) throw new StoreError("INCOMPLETE", "activation could not be confirmed");
      return { stored, activated: true, previous };
    } finally {
      unlock();
    }
  }

  /** Activate an EARLIER stored release after re-verifying its bytes. Holochain is not touched. */
  async rollback(label: string, digest: string): Promise<{ previous: string | null }> {
    this.ensureSite(label);
    const unlock = this.lock(label);
    try {
      this.cleanupInterrupted(label);
      const rec = this.record(label, digest);
      if (rec === null) throw new StoreError("NOT_FOUND", "no verified deployment with this fingerprint is stored");
      const previous = this.activeDigest(label);
      if (previous === digest) throw new StoreError("ALREADY_ACTIVE", "this release is already active");
      const at = await this.verifyAtRest(label, digest);
      if (!at.ok) throw new StoreError("AT_REST_MISMATCH", "the stored files no longer match their fingerprint; not activated");
      this.switchActive(label, digest, "during-rollback");
      this.appendActivation(label, { at: this.now(), action: "rollback", digest, release: rec.release, previous });
      return { previous };
    } finally {
      unlock();
    }
  }

  private stage(label: string, digest: string, files: ReadonlyMap<string, Uint8Array>): void {
    const staging = path.join(this.root, "staging", `${label}.${digest.slice(0, 12)}.${randomBytes(6).toString("hex")}`);
    mkdirSync(staging, { mode: 0o700 });
    let n = 0;
    const dirs = new Set<string>([staging]);
    for (const [p, data] of files) {
      if (p.split("/").some((s) => s === "" || s === "." || s === ".." || s.startsWith("."))) throw new StoreError("INCOMPLETE", "unsafe path");
      const abs = path.join(staging, ...p.split("/"));
      if (!abs.startsWith(staging + path.sep)) throw new StoreError("INCOMPLETE", "unsafe path");
      const parent = path.dirname(abs);
      if (!dirs.has(parent)) {
        mkdirSync(parent, { recursive: true, mode: 0o700 });
        dirs.add(parent);
      }
      writeFileSynced(abs, data, 0o444);
      if (++n === Math.ceil(files.size / 2)) this.fault("during-staging");
    }
    for (const d of [...dirs].sort((a, b) => b.length - a.length)) {
      syncDir(d);
      if (d !== staging) chmodSync(d, 0o555);
    }
    this.fault("before-store");
    // Moving a directory to another parent needs write access to the directory itself (its
    // ".." entry), so the release root becomes read-only right AFTER the rename.
    const target = path.join(this.siteDir(label), "releases", digest);
    renameSync(staging, target);
    chmodSync(target, 0o555);
    syncDir(target);
    syncDir(path.join(this.siteDir(label), "releases"));
    this.fault("after-store");
  }

  /** Point `active` at releases/<digest> with one rename(2) of a fresh symlink. */
  private switchActive(label: string, digest: string, point: FaultPoint): void {
    const site = this.siteDir(label);
    const tmp = path.join(site, `.active.${randomBytes(6).toString("hex")}`);
    symlinkSync(`releases/${digest}`, tmp);
    this.fault(point);
    renameSync(tmp, path.join(site, "active"));
    syncDir(site);
  }

  private quarantine(label: string, digest: string): void {
    const q = path.join(this.stateDir(label), "quarantine");
    mkdirSync(q, { recursive: true, mode: 0o700 });
    const from = path.join(this.siteDir(label), "releases", digest);
    chmodSync(from, 0o700); // moving a directory to another parent needs write access to it
    renameSync(from, path.join(q, `${digest}.${this.now()}`));
  }

  /** Remove leftovers of interrupted attempts for this website (caller holds the lock). */
  private cleanupInterrupted(label: string): void {
    const staging = path.join(this.root, "staging");
    for (const n of readdirSync(staging)) if (n.startsWith(`${label}.`)) removeTree(path.join(staging, n));
    const site = this.siteDir(label);
    for (const n of readdirSync(site)) if (n.startsWith(".active.")) unlinkSync(path.join(site, n));
    const st = path.join(this.stateDir(label), "records");
    for (const n of readdirSync(st)) if (n.startsWith(".") && n.endsWith(".tmp")) unlinkSync(path.join(st, n));
  }

  /** Startup recovery for every website (CLI `recover`): leftovers only, never `active`. */
  recoverAll(): string[] {
    const sites = readdirSync(path.join(this.root, "sites")).filter((n) => SITE_LABEL.test(n));
    for (const s of sites) {
      const unlock = this.lock(s);
      try {
        this.cleanupInterrupted(s);
      } finally {
        unlock();
      }
    }
    return sites;
  }
}

function sameFiles(a: ReadonlyMap<string, Uint8Array>, b: ReadonlyMap<string, Uint8Array>): boolean {
  if (a.size !== b.size) return false;
  for (const [p, d] of b) {
    const x = a.get(p);
    if (x === undefined || Buffer.compare(Buffer.from(x), Buffer.from(d)) !== 0) return false;
  }
  return true;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export { MANIFEST_PATH };
