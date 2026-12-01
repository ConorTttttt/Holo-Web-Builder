/**
 * Milestone 6: the hosting side's own publishing peer.
 *
 * A headless Holochain conductor (pinned 0.7.1, scripts/lib/dev-runtime.ts) that runs ONLY
 * the publishing app (`workdir/publishing/openweb_publishing.happ`) under its OWN agent on
 * an explicitly configured synthetic publishing network. It never has the private website
 * app, the publisher's keys or any project data. The host uses it to obtain release
 * evidence (`openweb-release-evidence/1`, source "holochain-agent"): a network `get`
 * through this peer returns only records its conductor validated.
 *
 * Its zome-call capability is limited to the three read functions below.
 */
import {
  AdminWebsocket,
  AppWebsocket,
  decodeHashFromBase64,
  encodeHashToBase64,
  generateSigningKeyPair,
  randomCapSecret,
  setSigningCredentials,
  type ActionHash,
  type AgentPubKey,
  type CellId,
  WsClient,
} from "@holochain/client";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { EVIDENCE_PROTOCOL, PUBLISHING_PROTOCOL, VERIFY_LIMITS, ACTION_HASH_B64, type ReleaseEvidence, type ReleaseObservation } from "../../shared/release-verify.ts";
import { LOOPBACK, freePort, newPassphrase, startConductor, stopManaged, waitForTcp, writeConductorConfig, type ManagedProcess } from "../lib/dev-runtime.ts";

export const HOST_PEER_APP_ID = "openweb_publishing_host";
const ROLE = "publishing";
const ZOME = "publishing";
const ADMIN_ORIGIN = "openweb-hosting-peer";
const APP_ORIGIN = "openweb-hosting-peer-app";
const GRANT_TAG = "openweb-hosting-peer-read";
/** The only functions this peer may call (all read-only). */
export const HOST_PEER_FUNCTIONS = ["get_release", "site_info", "site_history"] as const;
type PeerFn = (typeof HOST_PEER_FUNCTIONS)[number];

export const TEST_NETWORK_SEED = /^openweb-publishing-test-[0-9a-f]{32}$/;

interface ZRelease {
  release: ActionHash;
  author: AgentPubKey;
  committed_at: number;
  schema_version: number;
  site: ActionHash;
  previous: ActionHash | null;
  manifest_format: string;
  digest_algorithm: string;
  manifest_digest: Uint8Array;
}
interface ZSiteInfo {
  site: ActionHash;
  author: AgentPubKey;
  created_at: number;
}
interface ZSiteHistory {
  site: ActionHash;
  releases: ZRelease[];
  unavailable: number;
  truncated: boolean;
}

const b64 = (h: Uint8Array): string => encodeHashToBase64(h);
/** Holochain timestamps are microseconds. */
const ms = (t: number): number => Math.floor(Number(t) / 1000);
const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");

function observation(r: ZRelease): ReleaseObservation {
  return {
    release: b64(r.release),
    site: b64(r.site),
    previous: r.previous === null ? null : b64(r.previous),
    author: b64(r.author),
    committedAt: ms(r.committed_at),
    schemaVersion: r.schema_version,
    manifestFormat: r.manifest_format,
    digestAlgorithm: r.digest_algorithm,
    manifestDigest: hex(r.manifest_digest),
  };
}

export interface PeerOptions {
  /** Project-owned directory for this peer's conductor, keystore and identity. */
  dir: string;
  /** Project-owned bootstrap+relay (loopback, or the lab bridge when allowLabBridge). */
  bootstrapUrl: string;
  /** Synthetic publishing test network seed (`openweb-publishing-test-<32 hex>`). */
  networkSeed: string;
  happ: string;
  allowLabBridge?: boolean;
}

interface PeerState {
  format: "openweb-hosting-peer/1";
  networkSeed: string;
  bootstrapUrl: string;
}

export class PublishingPeer {
  private conductor: ManagedProcess | null = null;
  private admin: AdminWebsocket | null = null;
  private app: AppWebsocket | null = null;
  private cellId: CellId | null = null;
  private grant: ActionHash | null = null;
  readonly opts: PeerOptions;
  private constructor(opts: PeerOptions) {
    this.opts = opts;
  }

  /** Start (or restart) the peer. A directory is bound to one network seed. */
  static async start(opts: PeerOptions): Promise<PublishingPeer> {
    if (!TEST_NETWORK_SEED.test(opts.networkSeed)) throw new Error("the hosting peer only joins synthetic test networks (openweb-publishing-test-<hex>)");
    mkdirSync(opts.dir, { recursive: true, mode: 0o700 });
    const stateFile = path.join(opts.dir, "peer.json");
    if (existsSync(stateFile)) {
      const s = JSON.parse(readFileSync(stateFile, "utf8")) as PeerState;
      if (s.networkSeed !== opts.networkSeed) throw new Error("this peer directory belongs to another publishing network (nothing changed)");
    } else {
      writeFileSync(stateFile, JSON.stringify({ format: "openweb-hosting-peer/1", networkSeed: opts.networkSeed, bootstrapUrl: opts.bootstrapUrl } satisfies PeerState) + "\n", { mode: 0o600 });
    }
    const p = new PublishingPeer(opts);
    await p.boot();
    return p;
  }

  /** Persistent keystore passphrase (dev/test only, 0600; same policy as the launcher). */
  private passphrase(): string {
    const f = path.join(this.opts.dir, "keystore-passphrase");
    if (!existsSync(f)) writeFileSync(f, newPassphrase(), { mode: 0o600 });
    return readFileSync(f, "utf8");
  }

  private async boot(): Promise<void> {
    const adminPort = await freePort();
    const paths = writeConductorConfig({
      dir: path.join(this.opts.dir, "c"),
      adminPort,
      adminOrigin: ADMIN_ORIGIN,
      bootstrapUrl: this.opts.bootstrapUrl,
      relayUrl: this.opts.bootstrapUrl,
      ...(this.opts.allowLabBridge === true ? { allowLabBridge: true } : {}),
    });
    this.conductor = startConductor(paths, this.passphrase());
    await waitForTcp(adminPort, 60_000);
    const admin = await AdminWebsocket.connect({ url: new URL(`ws://${LOOPBACK}:${adminPort}`), wsClientOptions: { origin: ADMIN_ORIGIN }, defaultTimeout: 30_000 });
    this.admin = admin;
    const find = async () => (await admin.listApps({})).find((a) => a.installed_app_id === HOST_PEER_APP_ID);
    if ((await find()) === undefined) {
      const agent = await admin.generateAgentPubKey();
      await admin.installApp({ source: { type: "path", value: this.opts.happ }, agent_key: agent, installed_app_id: HOST_PEER_APP_ID, network_seed: this.opts.networkSeed });
    }
    await admin.enableApp({ installed_app_id: HOST_PEER_APP_ID });
    const info = await find();
    const cell = info?.cell_info[ROLE]?.[0];
    if (cell === undefined || cell.type !== "provisioned") throw new Error("publishing cell not found");
    this.cellId = cell.value.cell_id;
    await this.revokeOwnGrants(); // left by an unclean shutdown
    const [keyPair, signingKey] = await generateSigningKeyPair();
    const capSecret = await randomCapSecret();
    const cellId = this.cellId;
    // After a conductor restart, enableApp can return before the cell has started
    // (CellNotRunning/NotStarted, seen in the M6 lab): wait for it, bounded.
    const deadline = Date.now() + 60_000;
    for (;;) {
      try {
        this.grant = await admin.grantZomeCallCapability({
          cell_id: cellId,
          cap_grant: {
            tag: GRANT_TAG,
            grant: { functions: { type: "listed", value: HOST_PEER_FUNCTIONS.map((f) => [ZOME, f] as [string, string]) } },
            constraint: { type: "assigned", value: { secret: capSecret, assignees: [signingKey] } },
          },
        });
        break;
      } catch {
        // Never surface the raw conductor error (it may contain request details).
        if (Date.now() > deadline) throw new Error("the hosting peer's publishing cell did not start");
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    setSigningCredentials(this.cellId, { capSecret, keyPair, signingKey });
    const { port } = await admin.attachAppInterface({ allowed_origins: APP_ORIGIN, installed_app_id: HOST_PEER_APP_ID });
    const { token } = await admin.issueAppAuthenticationToken({ installed_app_id: HOST_PEER_APP_ID, single_use: true, expiry_seconds: 30 });
    this.app = await AppWebsocket.connect({ url: new URL(`ws://${LOOPBACK}:${port}`), token, wsClientOptions: { origin: APP_ORIGIN }, defaultTimeout: 30_000 });
  }

  /** This peer's publishing DNA hash: the network it observes (protocol + seed). */
  get publishingDna(): string {
    if (this.cellId === null) throw new Error("not running");
    return b64(this.cellId[0]);
  }
  get agent(): string {
    if (this.cellId === null) throw new Error("not running");
    return b64(this.cellId[1]);
  }
  get running(): boolean {
    return this.conductor !== null && this.conductor.child.exitCode === null;
  }

  private async call<T>(fn: PeerFn, payload: unknown): Promise<T> {
    if (this.app === null) throw new Error("not running");
    return (await this.app.callZome({ role_name: ROLE, zome_name: ZOME, fn_name: fn, payload }, 30_000)) as T;
  }

  /** Release evidence as observed by THIS peer now; null if the release is not retrievable. */
  async evidence(release: string): Promise<ReleaseEvidence | null> {
    if (!ACTION_HASH_B64.test(release)) throw new Error("not a release action hash");
    const r = await this.call<ZRelease | null>("get_release", decodeHashFromBase64(release));
    if (r === null) return null;
    let site: ZSiteInfo | null = null;
    let history: ZSiteHistory | null = null;
    try {
      site = await this.call<ZSiteInfo | null>("site_info", r.site);
    } catch {
      site = null;
    }
    try {
      history = await this.call<ZSiteHistory>("site_history", r.site);
    } catch {
      history = null;
    }
    return {
      protocol: EVIDENCE_PROTOCOL,
      source: "holochain-agent",
      network: { protocol: PUBLISHING_PROTOCOL, publishingDna: this.publishingDna },
      observedAt: Date.now(),
      release: observation(r),
      site: site === null ? null : { site: b64(site.site), author: b64(site.author), createdAt: ms(site.created_at) },
      history:
        history === null
          ? null
          : {
              releases: history.releases.slice(0, VERIFY_LIMITS.maxHistory).map(observation),
              unavailable: history.unavailable,
              truncated: history.truncated || history.releases.length > VERIFY_LIMITS.maxHistory,
            },
    };
  }

  /** Poll until the release (and, if given, `minHistory` releases of its site) are visible. */
  async waitForEvidence(release: string, timeoutMs: number, minHistory = 1): Promise<ReleaseEvidence> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const e = await this.evidence(release).catch(() => null);
      if (e !== null && e.site !== null && e.history !== null && e.history.unavailable === 0 && e.history.releases.length >= minHistory) return e;
      if (Date.now() > end) throw new Error("release not retrievable by the hosting peer within the timeout");
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  /** Revoke this peer's read grants; returns the number of unrevoked grants left (0 expected). */
  async revokeOwnGrants(): Promise<number> {
    if (this.admin === null) return -1;
    const live = async () =>
      (await this.admin!.listCapabilityGrants({ installed_app_id: HOST_PEER_APP_ID, include_revoked: false })).flatMap(([cell, infos]) =>
        infos.filter((g) => g.cap_grant.tag === GRANT_TAG && (g.revoked_at === null || g.revoked_at === undefined)).map((g) => [cell, g.action_hash] as const),
      );
    for (const [cell, hash] of await live()) await this.admin.revokeZomeCallCapability({ action_hash: hash, cell_id: cell });
    return (await live()).length;
  }

  /** Stop; the read grant is revoked first. Returns whether revocation was confirmed. */
  async stop(): Promise<boolean> {
    let revoked = false;
    try {
      revoked = this.grant !== null && (await this.revokeOwnGrants()) === 0;
    } catch {
      revoked = false;
    }
    this.grant = null;
    if (this.app?.client instanceof WsClient) await this.app.client.close().catch(() => undefined);
    await this.admin?.client.close().catch(() => undefined);
    this.app = null;
    this.admin = null;
    if (this.conductor !== null) await stopManaged(this.conductor);
    this.conductor = null;
    return revoked;
  }

  /** Simulate an unclean stop (process killed): no revocation, no goodbye. */
  async kill(): Promise<void> {
    this.conductor?.child.kill("SIGKILL");
    await new Promise((r) => setTimeout(r, 300));
    this.conductor = null;
    this.app = null;
    this.admin = null;
  }
}
