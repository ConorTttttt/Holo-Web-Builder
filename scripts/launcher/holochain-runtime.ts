/**
 * The development launcher's privileged Holochain side (development only).
 *
 * Owns: the project's persistent conductor (data in .dev/launcher/c), a
 * project-owned loopback bootstrap/relay, the admin connection (non-browser
 * Origin), one app connection (non-browser Origin), and one zome-call signing
 * capability limited to an explicit function list, assigned to a signing key
 * that exists only in this process's memory.
 *
 * The browser never receives the admin port, app port, app token, cap secret or
 * signing key; it reaches Holochain only through the launcher's typed API.
 */
import {
  AdminWebsocket,
  AppWebsocket,
  encodeHashToBase64,
  generateSigningKeyPair,
  randomCapSecret,
  setSigningCredentials,
  WsClient,
  type ActionHash,
  type AgentPubKey,
  type CellId,
} from "@holochain/client";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { appError, classifyError, formatForLog, type AppError, type Operation, type Result } from "../../shared/app-errors.ts";
import type { ConductorState, PingResult } from "../../shared/launcher-api.ts";
import {
  LOOPBACK,
  freePort,
  startBootstrap,
  startConductor,
  stopManaged,
  waitForOutput,
  waitForTcp,
  writeConductorConfig,
  type ManagedProcess,
} from "../lib/dev-runtime.ts";

export const APP_ID = "openweb_studio";
const ROLE = "site_builder";
const ZOME = "site_builder";
/** Non-browser origins: browsers can never present these values. */
const ADMIN_ORIGIN = "openweb-dev-launcher";
const APP_ORIGIN = "openweb-dev-launcher-app";
export const GRANT_TAG = "openweb-dev-launcher-session";
/**
 * The ONLY zome functions the session capability allows (Listed grant). Each
 * has exactly one typed launcher endpoint (scripts/launcher/persistence.ts);
 * there is no generic zome-call path from HTTP.
 */
export const ZOME_FUNCTIONS = [
  "ping",
  "create_site",
  "list_sites",
  "get_site",
  "list_revisions",
  "load_revision",
  "save_revision",
  "restore_revision",
  "put_asset",
  "get_asset",
] as const;
export type ZomeFn = (typeof ZOME_FUNCTIONS)[number];
export const ALLOWED_FUNCTIONS: ReadonlyArray<readonly [string, string]> = ZOME_FUNCTIONS.map((f) => [ZOME, f] as const);

interface PersistentState {
  networkSeed: string;
  /** DNA this data directory was created for (Milestone 3+). */
  dnaHash: string;
}

/** Raised before any change is made when a data directory belongs to another DNA. */
export class DnaMismatchError extends Error {
  constructor() {
    super("DNA_MISMATCH");
    this.name = "DnaMismatchError";
  }
}

interface PidRecord {
  pid: number;
  marker: string;
}

export type Logger = (line: string) => void;

/** `revoked_at` is `null` (msgpack None) or absent when a grant is still active. */
const isUnrevoked = (revokedAt: unknown): boolean => revokedAt === undefined || revokedAt === null;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export class HolochainRuntime {
  state: ConductorState = "stopped";
  appInstalled = false;
  private readonly dir: string;
  private readonly happ: string;
  private readonly log: Logger;
  private conductor: ManagedProcess | null = null;
  private bootstrap: ManagedProcess | null = null;
  private admin: AdminWebsocket | null = null;
  private app: AppWebsocket | null = null;
  private cellId: CellId | null = null;
  private grantHash: ActionHash | null = null;
  private agent: AgentPubKey | null = null;
  readonly dnaHash: string;

  constructor(opts: { dir: string; happ: string; dnaHash: string; log: Logger }) {
    this.dir = opts.dir;
    this.happ = opts.happ;
    this.dnaHash = opts.dnaHash;
    this.log = opts.log;
  }

  private get pidFile(): string {
    return path.join(this.dir, "pids.json");
  }

  /**
   * After an unexpected launcher exit (e.g. SIGKILL), its children keep running.
   * Stop them only if /proc proves they are ours: the command line must contain
   * this launcher's unique data directory marker.
   */
  private async reapStaleProcesses(): Promise<void> {
    if (!existsSync(this.pidFile)) return;
    let records: PidRecord[] = [];
    try {
      records = JSON.parse(readFileSync(this.pidFile, "utf8")) as PidRecord[];
    } catch {
      records = [];
    }
    const ours: number[] = [];
    for (const r of records) {
      if (!Number.isInteger(r.pid) || r.pid <= 1 || typeof r.marker !== "string" || r.marker.length < 8) continue;
      let cmdline = "";
      try {
        cmdline = readFileSync(`/proc/${r.pid}/cmdline`, "utf8").replaceAll("\0", " ");
      } catch {
        continue; // not running
      }
      if (cmdline.includes(r.marker)) {
        this.log(`stopping stale project-owned process from a previous launcher run (pid ${r.pid})`);
        ours.push(r.pid);
        try {
          process.kill(r.pid, "SIGTERM");
        } catch {
          /* already gone */
        }
      } else {
        this.log(`pid ${r.pid} from pids.json is not ours; left untouched`);
      }
    }
    // Never start a second conductor on the same data while the old one lives.
    for (let i = 0; i < 150 && ours.some(alive); i++) await sleep(100);
    for (const pid of ours.filter(alive)) {
      this.log(`stale project-owned process ${pid} ignored SIGTERM for 15 s; sending SIGKILL`);
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* gone */
      }
    }
    rmSync(this.pidFile, { force: true });
  }

  private writePids(): void {
    const recs: PidRecord[] = [];
    if (this.conductor?.child.pid !== undefined) recs.push({ pid: this.conductor.child.pid, marker: path.join(this.dir, "c", "conductor-config.yaml") });
    if (this.bootstrap?.child.pid !== undefined) recs.push({ pid: this.bootstrap.child.pid, marker: "kitsune2-bootstrap-srv" });
    writeFileSync(this.pidFile, JSON.stringify(recs) + "\n", { mode: 0o600 });
  }

  /** Keystore passphrase: persistent so the conductor data survives restarts (dev-only, 0600). */
  private passphrase(): string {
    const p = path.join(this.dir, "keystore-passphrase");
    if (!existsSync(p)) writeFileSync(p, randomBytes(32).toString("base64url") + "\n", { mode: 0o600 });
    return readFileSync(p, "utf8").trim();
  }

  /**
   * Network seed and DNA binding of this data directory. A directory created for
   * another DNA (or by Milestone 2, which recorded no DNA) is refused, never reset:
   * the old data stays exactly as it was (docs/database-transition.md).
   */
  private persistentState(): PersistentState {
    const p = path.join(this.dir, "state.json");
    if (existsSync(p)) {
      const s = JSON.parse(readFileSync(p, "utf8")) as Partial<PersistentState>;
      if (s.dnaHash !== this.dnaHash) throw new DnaMismatchError();
      if (typeof s.networkSeed === "string" && /^openweb-dev-[0-9a-f]{32}$/.test(s.networkSeed)) return { networkSeed: s.networkSeed, dnaHash: s.dnaHash };
      throw new Error("state.json is malformed");
    }
    if (existsSync(path.join(this.dir, "c"))) throw new DnaMismatchError(); // conductor data without a recorded DNA
    const s: PersistentState = { networkSeed: `openweb-dev-${randomBytes(16).toString("hex")}`, dnaHash: this.dnaHash };
    writeFileSync(p, JSON.stringify(s, null, 2) + "\n", { mode: 0o600 });
    return s;
  }

  async start(): Promise<void> {
    this.state = "starting";
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    await this.reapStaleProcesses();
    const { networkSeed } = this.persistentState(); // throws DnaMismatchError before anything starts

    const bootstrapPort = await freePort();
    this.bootstrap = startBootstrap(this.dir, bootstrapPort, await freePort());
    await waitForTcp(bootstrapPort, 20_000);
    const localNet = `http://${LOOPBACK}:${bootstrapPort}`;

    const adminPort = await freePort();
    const paths = writeConductorConfig({ dir: path.join(this.dir, "c"), adminPort, adminOrigin: ADMIN_ORIGIN, bootstrapUrl: localNet, relayUrl: localNet });
    this.conductor = startConductor(paths, this.passphrase());
    this.writePids();
    this.conductor.child.once("exit", () => {
      if (this.state !== "stopped") {
        this.state = "failed";
        this.log("conductor process exited unexpectedly; Holochain is unavailable until the launcher restarts");
      }
    });
    await waitForOutput(this.conductor, "Conductor ready.", 120_000);

    this.admin = await AdminWebsocket.connect({ url: new URL(`ws://${LOOPBACK}:${adminPort}`), wsClientOptions: { origin: ADMIN_ORIGIN }, defaultTimeout: 30_000 });
    const apps = await this.admin.listApps({});
    if (!apps.some((a) => a.installed_app_id === APP_ID)) {
      const agent = await this.admin.generateAgentPubKey();
      await this.admin.installApp({ source: { type: "path", value: this.happ }, agent_key: agent, installed_app_id: APP_ID, network_seed: networkSeed });
      this.log("installed the hApp into the project conductor (isolated network seed)");
    }
    await this.admin.enableApp({ installed_app_id: APP_ID });
    this.appInstalled = true;

    const info = (await this.admin.listApps({})).find((a) => a.installed_app_id === APP_ID);
    const cell = info?.cell_info[ROLE]?.[0];
    if (cell === undefined || cell.type !== "provisioned") throw new Error("provisioned cell not found");
    // (The cell's DNA hash includes this directory's network seed, so it differs
    // from the bundle hash by design; state.json binds the directory to the bundle.)
    this.cellId = cell.value.cell_id;
    this.agent = info?.agent_pub_key ?? null;

    await this.revokeStaleGrants();

    // Session signing capability: explicit function list, assigned to an in-memory key.
    const [keyPair, signingKey] = await generateSigningKeyPair();
    const capSecret = await randomCapSecret();
    this.grantHash = await this.admin.grantZomeCallCapability({
      cell_id: this.cellId,
      cap_grant: {
        tag: GRANT_TAG,
        grant: { functions: { type: "listed", value: ALLOWED_FUNCTIONS.map(([z, f]) => [z, f] as [string, string]) } },
        constraint: { type: "assigned", value: { secret: capSecret, assignees: [signingKey] } },
      },
    });
    setSigningCredentials(this.cellId, { capSecret, keyPair, signingKey });

    const { port: appPort } = await this.admin.attachAppInterface({ allowed_origins: APP_ORIGIN, installed_app_id: APP_ID });
    const { token } = await this.admin.issueAppAuthenticationToken({ installed_app_id: APP_ID, single_use: true, expiry_seconds: 30 });
    this.app = await AppWebsocket.connect({ url: new URL(`ws://${LOOPBACK}:${appPort}`), token, wsClientOptions: { origin: APP_ORIGIN }, defaultTimeout: 30_000 });
    this.state = "running";
    this.log(`conductor running; signing capability limited to ${ALLOWED_FUNCTIONS.map(([z, f]) => `${z}.${f}`).join(", ")}`);
  }

  /** Revoke launcher grants left behind by a previous run that did not shut down cleanly. */
  private async revokeStaleGrants(): Promise<void> {
    if (this.admin === null || this.cellId === null) return;
    const grants = await this.admin.listCapabilityGrants({ installed_app_id: APP_ID, include_revoked: false });
    let n = 0;
    for (const [cellId, infos] of grants) {
      for (const g of infos) {
        if (g.cap_grant.tag === GRANT_TAG && isUnrevoked(g.revoked_at)) {
          await this.admin.revokeZomeCallCapability({ action_hash: g.action_hash, cell_id: cellId });
          n++;
        }
      }
    }
    if (n > 0) this.log(`revoked ${n} stale signing capability grant(s) left by an unclean shutdown`);
  }

  /** Number of unrevoked launcher grants (for tests and status). */
  async activeGrantCount(): Promise<number> {
    if (this.admin === null) return -1;
    const grants = await this.admin.listCapabilityGrants({ installed_app_id: APP_ID, include_revoked: false });
    return grants.flatMap(([, infos]) => infos).filter((g) => g.cap_grant.tag === GRANT_TAG && isUnrevoked(g.revoked_at)).length;
  }

  async ping(): Promise<{ ok: true; value: PingResult } | { ok: false; error: AppError }> {
    if (this.state !== "running" || this.app === null) {
      return { ok: false, error: classifyError({ name: "ConnectionError", message: "ECONNREFUSED" }, "zome.ping") };
    }
    const t0 = performance.now();
    try {
      const out = (await this.app.callZome({ role_name: ROLE, zome_name: ZOME, fn_name: "ping", payload: { message: "openweb-studio dev launcher" } }, 15_000)) as {
        agent_pub_key: AgentPubKey;
        dna_name: string;
      };
      const agent = encodeHashToBase64(out.agent_pub_key);
      return { ok: true, value: { roundTripMs: Math.round((performance.now() - t0) * 10) / 10, agentShort: `${agent.slice(0, 10)}…${agent.slice(-4)}`, dnaName: out.dna_name } };
    } catch (e) {
      const error = classifyError(e, "zome.ping");
      this.log(`ping failed: ${formatForLog(error)}`);
      return { ok: false, error };
    }
  }

  /**
   * Call one allowlisted zome function. `fn` is a closed union: HTTP handlers
   * pass literals, never request data. Errors are classified; raw text is never
   * returned or logged.
   */
  async call<T>(fn: ZomeFn, payload: unknown, operation: Operation, timeoutMs = 30_000): Promise<Result<T>> {
    if (!ZOME_FUNCTIONS.includes(fn)) return { ok: false, error: appError("CAPABILITY_REJECTED", { operation }) };
    if (this.state === "starting") return { ok: false, error: appError("CONDUCTOR_STARTING", { operation }) };
    if (this.state !== "running" || this.app === null) return { ok: false, error: appError("CONDUCTOR_UNAVAILABLE", { operation }) };
    try {
      const value = (await this.app.callZome({ role_name: ROLE, zome_name: ZOME, fn_name: fn, payload }, timeoutMs)) as T;
      return { ok: true, value };
    } catch (e) {
      const error = classifyError(e, operation);
      // A dead conductor process is reported as unavailable, not as a network blip.
      // (this.state may have changed while awaiting: the process can exit mid-call.)
      const out = (this.state as ConductorState) === "failed" && (error.code === "NETWORK" || error.code === "TIMEOUT") ? appError("CONDUCTOR_UNAVAILABLE", { operation }) : error;
      this.log(`${fn} failed: ${formatForLog(out)}`);
      return { ok: false, error: out };
    }
  }

  /** Controlled shutdown: revoke the signing capability, then stop processes. */
  async stop(): Promise<{ revoked: boolean }> {
    let revoked = false;
    const prev = this.state;
    this.state = "stopped";
    if (this.admin !== null && this.grantHash !== null && this.cellId !== null && prev === "running") {
      try {
        // Positive control: the session grant must be visible as active before
        // revocation, so "0 active afterwards" is real evidence, not a filter artefact.
        const before = await this.activeGrantCount();
        await this.admin.revokeZomeCallCapability({ action_hash: this.grantHash, cell_id: this.cellId });
        const after = await this.activeGrantCount();
        revoked = before === 1 && after === 0;
        if (!revoked) this.log(`revocation check: ${before} active grant(s) before, ${after} after`);
        this.log(revoked ? "signing capability revoked" : "signing capability revocation could not be verified");
      } catch (e) {
        this.log(`signing capability revocation failed: ${formatForLog(classifyError(e, "admin.revoke"))}`);
      }
    }
    try {
      if (this.app?.client instanceof WsClient) await this.app.client.close();
      await this.admin?.client.close();
    } catch {
      /* closing sockets is best-effort */
    }
    if (this.conductor !== null) await stopManaged(this.conductor);
    if (this.bootstrap !== null) await stopManaged(this.bootstrap);
    rmSync(this.pidFile, { force: true });
    this.app = null;
    this.admin = null;
    this.grantHash = null;
    return { revoked };
  }

  agentShort(): string | null {
    if (this.agent === null) return null;
    const a = encodeHashToBase64(this.agent);
    return `${a.slice(0, 10)}…${a.slice(-4)}`;
  }
}
