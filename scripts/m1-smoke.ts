/**
 * Milestone 1 end-to-end connectivity smoke test (real processes, no mocks).
 *
 * 1. Starts a project-owned kitsune2 bootstrap+relay server on loopback.
 * 2. Starts a project-owned holochain 0.7.1 conductor with a loopback-only config.
 * 3. Installs the packed hApp via the admin API with a random network seed.
 * 4. Attaches an origin-restricted app interface, issues a single-use token,
 *    grants a signing capability scoped to exactly [site_builder, ping].
 * 5. Makes a real signed zome call through @holochain/client 0.21.1.
 * 6. Negative checks: wrong admin origin, wrong app origin, token reuse,
 *    call after capability revocation.
 * 7. Restarts the conductor process and repeats the call (persistence).
 * 8. Records which sockets the conductor had open (loopback check).
 *
 * Never prints tokens, cap secrets, signing keys or the keystore passphrase.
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
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { classifyError, formatForLog } from "../shared/app-errors.ts";
import { probeAppToken } from "./lib/app-auth-probe.ts";
import { secretEncodings } from "./lib/secret-encodings.ts";
import {
  LOOPBACK,
  freePort,
  killAll,
  shortId,
  newPassphrase,
  startBootstrap,
  startConductor,
  stopManaged,
  waitForOutput,
  waitForTcp,
  writeConductorConfig,
  type ManagedProcess,
} from "./lib/dev-runtime.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const HAPP = path.join(ROOT, "workdir", "openweb_studio.happ");
const APP_ID = "openweb_studio";
const ADMIN_ORIGIN = "openweb-dev-launcher";
const APP_ORIGIN = "openweb-m1-smoke-client";
const ROLE = "site_builder";
const ZOME = "site_builder";

interface PingOutput {
  message: string;
  agent_pub_key: AgentPubKey;
  dna_hash: Uint8Array;
  dna_name: string;
}

interface Check {
  name: string;
  ok: boolean;
  detail: string;
  status: "PASS" | "FAIL" | "WARN";
}
const checks: Check[] = [];
function record(name: string, ok: boolean, detail: string): void {
  const status = ok ? "PASS" : "FAIL";
  checks.push({ name, ok, detail, status });
  console.log(`${status}  ${name}${detail ? ` — ${detail}` : ""}`);
}
/** A known limitation: reported, never counted as a pass or a failure. */
function warn(name: string, detail: string): void {
  checks.push({ name, ok: true, detail, status: "WARN" });
  console.log(`WARN  ${name} — ${detail}`);
}

/** Allowlisted classification (code + typed diagnostics); never the raw message. */
function safeCategory(e: unknown): string {
  return formatForLog(classifyError(e, "app.connect"));
}

async function expectRejection(
  name: string,
  fn: () => Promise<unknown>,
  expected?: RegExp,
): Promise<void> {
  try {
    await fn();
    record(name, false, "was accepted but should have been rejected");
  } catch (e) {
    // Only the error class (and whether it matched) is reported; full messages
    // could echo request material, so they are never printed.
    const cls = e instanceof Error ? e.constructor.name : typeof e;
    if (expected === undefined) {
      record(name, true, `rejected (${cls})`);
    } else {
      const msg = e instanceof Error ? e.message : String(e);
      const ok = expected.test(msg);
      record(
        name,
        ok,
        ok ? `rejected (${cls}, matched ${String(expected)})` : `rejected for an unexpected reason (${cls}, ${safeCategory(e)})`,
      );
    }
  }
}

/** Sockets owned by `pid`, from `ss` (no privileges needed for own processes). */
function socketsOf(pid: number): string[] {
  const out = execFileSync("ss", ["-tunapH"], { encoding: "utf8" });
  return out
    .split("\n")
    .filter((l) => l.includes(`pid=${pid},`))
    .map((l) => l.trim().split(/\s+/).slice(0, 6).join(" "));
}

function isLoopbackAddr(addrPort: string): boolean {
  if (addrPort === "*" || addrPort.startsWith("*:")) return false;
  const host = addrPort.replace(/%[^:\]]+/, "").replace(/:[^:]*$/, "").replace(/^\[|\]$/g, "");
  return host === "127.0.0.1" || host === "::1" || host.startsWith("127.") || host === "::ffff:127.0.0.1";
}

async function connectAdmin(port: number, origin: string): Promise<AdminWebsocket> {
  return AdminWebsocket.connect({
    url: new URL(`ws://${LOOPBACK}:${port}`),
    wsClientOptions: { origin },
    defaultTimeout: 30_000,
  });
}

interface Session {
  app: AppWebsocket;
  cellId: CellId;
  grantHash: ActionHash;
  appPort: number;
  /** Held in memory only, for leak scans; never printed or written. */
  capSecret: Uint8Array;
  token: number[] | Uint8Array;
}

/** Synthetic, disposable secrets used in this run, kept for the log leak scan. */
const secretsUsed: Uint8Array[] = [];

/** Everything a UI session needs, issued by the privileged side only. */
async function openSession(admin: AdminWebsocket): Promise<Session> {
  const { port: appPort } = await admin.attachAppInterface({
    allowed_origins: APP_ORIGIN,
    installed_app_id: APP_ID,
  });
  const apps = await admin.listApps({});
  const info = apps.find((a) => a.installed_app_id === APP_ID);
  const cellInfo = info?.cell_info[ROLE]?.[0];
  if (!cellInfo || cellInfo.type !== "provisioned") throw new Error("provisioned cell not found");
  const cellId = cellInfo.value.cell_id;

  const [keyPair, signingKey] = await generateSigningKeyPair();
  const capSecret = await randomCapSecret();
  const grantHash = await admin.grantZomeCallCapability({
    cell_id: cellId,
    cap_grant: {
      tag: "openweb-dev-session",
      grant: { functions: { type: "listed", value: [[ZOME, "ping"]] } },
      constraint: { type: "assigned", value: { secret: capSecret, assignees: [signingKey] } },
    },
  });
  setSigningCredentials(cellId, { capSecret, keyPair, signingKey });

  const { token } = await admin.issueAppAuthenticationToken({
    installed_app_id: APP_ID,
    single_use: true,
    expiry_seconds: 30,
  });
  const app = await AppWebsocket.connect({
    url: new URL(`ws://${LOOPBACK}:${appPort}`),
    token,
    wsClientOptions: { origin: APP_ORIGIN },
    defaultTimeout: 30_000,
  });
  // Token reuse must fail (single_use). Uses the precise probe (F7): an explicit
  // conductor rejection passes; a timeout or connection failure is a FAIL.
  const reuse = await probeAppToken(`ws://${LOOPBACK}:${appPort}`, APP_ORIGIN, token, 15_000);
  const control = await probeAppToken(
    `ws://${LOOPBACK}:${appPort}`,
    APP_ORIGIN,
    (await admin.issueAppAuthenticationToken({ installed_app_id: APP_ID, single_use: true, expiry_seconds: 30 })).token,
    15_000,
  );
  record(
    "single-use app token cannot be reused",
    reuse.kind === "rejected" && control.kind === "accepted",
    reuse.kind === "rejected"
      ? `explicitly rejected (connection dropped, close ${reuse.closeCode}, ${reuse.latencyMs.toFixed(1)} ms); fresh-token control ${control.kind}`
      : `NOT verified: outcome ${reuse.kind}${reuse.kind === "timeout" ? " (a timeout is inconclusive)" : ""}; control ${control.kind}`,
  );
  return { app, cellId, grantHash, appPort, capSecret, token };
}

async function closeApp(app: AppWebsocket): Promise<void> {
  if (app.client instanceof WsClient) await app.client.close();
}

async function ping(app: AppWebsocket, message: string): Promise<PingOutput> {
  return (await app.callZome({ role_name: ROLE, zome_name: ZOME, fn_name: "ping", payload: { message } })) as PingOutput;
}

async function main(): Promise<void> {
  if (!existsSync(HAPP)) throw new Error(`missing ${HAPP}; run npm run build:happ`);
  const runId = `m1-${shortId()}`;
  // Kept short on purpose: lair's Unix socket lives under this directory.
  const runDir = path.join(ROOT, ".dev", "r", runId);
  mkdirSync(runDir, { recursive: true });
  const started = Date.now();
  const procs: ManagedProcess[] = [];

  // --- isolated, project-owned network services on loopback ---
  const bootstrapPort = await freePort();
  const quicPort = await freePort();
  const bootstrap = startBootstrap(runDir, bootstrapPort, quicPort);
  procs.push(bootstrap);
  await waitForTcp(bootstrapPort, 20_000);
  const localNet = `http://${LOOPBACK}:${bootstrapPort}`;
  record("project-owned bootstrap/relay server listening on loopback", true, `127.0.0.1:${bootstrapPort}`);

  // --- conductor ---
  const adminPort = await freePort();
  const paths = writeConductorConfig({
    dir: path.join(runDir, "c"),
    adminPort,
    adminOrigin: ADMIN_ORIGIN,
    bootstrapUrl: localNet,
    relayUrl: localNet,
  });
  const passphrase = newPassphrase();
  let conductor = startConductor(paths, passphrase);
  await waitForOutput(conductor, "Conductor ready.", 120_000);
  record("holochain conductor started from project-written config", true, `admin 127.0.0.1:${adminPort}`);

  await expectRejection("admin API rejects a foreign Origin", () => connectAdmin(adminPort, "http://evil.example"), /Unexpected server response: 400/);

  let admin = await connectAdmin(adminPort, ADMIN_ORIGIN);
  const agentKey = await admin.generateAgentPubKey();
  const networkSeed = `openweb-m1-${runId}`;
  await admin.installApp({
    source: { type: "path", value: HAPP },
    agent_key: agentKey,
    installed_app_id: APP_ID,
    network_seed: networkSeed,
  });
  await admin.enableApp({ installed_app_id: APP_ID });
  record("hApp installed and enabled via admin API", true, `network seed ${networkSeed}`);

  // App interface: a foreign origin must be refused even with a valid token.
  {
    const { port } = await admin.attachAppInterface({ allowed_origins: APP_ORIGIN, installed_app_id: APP_ID });
    const { token } = await admin.issueAppAuthenticationToken({ installed_app_id: APP_ID, single_use: true, expiry_seconds: 30 });
    await expectRejection("app interface rejects a foreign Origin", () =>
      AppWebsocket.connect({ url: new URL(`ws://${LOOPBACK}:${port}`), token, wsClientOptions: { origin: "http://evil.example" }, defaultTimeout: 5_000 }),
      /Unexpected server response: 400/,
    );
  }

  // --- real signed zome call ---
  let session = await openSession(admin);
  const t0 = performance.now();
  const out1 = await ping(session.app, "hello from @holochain/client 0.21.1");
  const pingMs = performance.now() - t0;
  const agentB64 = encodeHashToBase64(agentKey);
  record(
    "signed zome call site_builder/ping round-trips",
    out1.message === "hello from @holochain/client 0.21.1" &&
      encodeHashToBase64(out1.agent_pub_key) === agentB64 &&
      out1.dna_name === "site_builder",
    `agent ${agentB64.slice(0, 12)}…, ${pingMs.toFixed(1)} ms`,
  );
  await expectRejection("oversized ping input rejected by zome", () => ping(session.app, "x".repeat(257)), /OVERSIZED/);

  // Revoking the scoped grant must stop further calls.
  await admin.revokeZomeCallCapability({ action_hash: session.grantHash, cell_id: session.cellId });
  await expectRejection("zome call fails after signing capability is revoked", () => ping(session.app, "after revoke"), /not authorized with reason BadCapGrant/);
  // Error boundary (F9): a real conductor error that embeds the capability secret
  // must lose it when mapped. Only booleans are reported; the secret is never printed.
  try {
    await ping(session.app, "after revoke, boundary check");
    record("error boundary strips capability secret from a real conductor error", false, "call unexpectedly succeeded");
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e);
    const encs = secretEncodings(session.capSecret);
    const rawHas = encs.some((x) => raw.includes(x));
    const mapped = JSON.stringify(classifyError(e, "zome.ping"));
    const mappedHas = encs.some((x) => mapped.includes(x));
    record(
      "error boundary strips capability secret from a real conductor error",
      !mappedHas,
      `raw conductor error contained the secret: ${rawHas ? "yes" : "no"}; mapped error contains it: ${mappedHas ? "YES" : "no"}; mapped code ${formatForLog(classifyError(e, "zome.ping"))}`,
    );
  }
  secretsUsed.push(session.capSecret, Uint8Array.from(session.token));

  // --- socket audit while running ---
  const pid = conductor.child.pid ?? -1;
  const socks = socketsOf(pid);
  const listening = socks.filter((s) => s.includes("LISTEN") || s.startsWith("udp"));
  const tcp = socks.filter((s) => s.startsWith("tcp"));
  const udp = socks.filter((s) => s.startsWith("udp"));
  const badTcp = tcp.filter((s) => {
    const parts = s.split(" ");
    const local = parts[4] ?? "";
    const peer = parts[5] ?? "";
    const peerOk = peer === "*:*" || peer === "0.0.0.0:*" || peer === "[::]:*" || isLoopbackAddr(peer);
    return !(isLoopbackAddr(local) && peerOk);
  });
  record(
    "conductor TCP sockets (admin/app interfaces) are loopback-only",
    badTcp.length === 0,
    badTcp.length === 0 ? `${tcp.length} TCP sockets` : badTcp.join(" | "),
  );
  const wildcardUdp = udp.filter((s) => !isLoopbackAddr(s.split(" ")[4] ?? ""));
  warn(
    "conductor UDP (iroh QUIC) binding",
    wildcardUdp.length === 0
      ? "loopback only"
      : `binds all interfaces: ${wildcardUdp.map((s) => s.split(" ")[4]).join(", ")} ` +
          "(kitsune2 0.5.4 iroh endpoint has no bind-address option; see docs/architecture.md)",
  );
  const netns = existsSync("/proc/self/ns/net")
    ? execFileSync("readlink", ["/proc/self/ns/net"], { encoding: "utf8" }).trim()
    : "unknown";
  record("network namespace recorded", true, netns);

  await closeApp(session.app);
  await admin.client.close();

  // --- real process restart: same data dir, same passphrase ---
  const exitCode = await stopManaged(conductor);
  record("conductor stopped on SIGTERM", exitCode === 0 || exitCode === null, `exit code ${String(exitCode)} (null = terminated by signal)`);
  conductor = startConductor(paths, passphrase);
  await waitForOutput(conductor, "Conductor ready.", 120_000);
  admin = await connectAdmin(adminPort, ADMIN_ORIGIN);
  const appsAfter = await admin.listApps({});
  record("installed app persisted across conductor restart", appsAfter.some((a) => a.installed_app_id === APP_ID), "");
  session = await openSession(admin);
  const out2 = await ping(session.app, "after restart");
  record(
    "zome call after restart returns the same agent",
    encodeHashToBase64(out2.agent_pub_key) === agentB64,
    "",
  );
  await admin.revokeZomeCallCapability({ action_hash: session.grantHash, cell_id: session.cellId });
  await closeApp(session.app);
  await admin.client.close();

  await stopManaged(conductor);
  await stopManaged(bootstrap);
  procs.length = 0;
  secretsUsed.push(session.capSecret, Uint8Array.from(session.token));

  // Leak scan: the conductor log must not contain any capability secret or app
  // token used in this run, in any common encoding.
  const conductorLog = readFileSync(paths.logFile, "utf8");
  const leaked = secretsUsed.some((sec) => secretEncodings(sec).some((x) => conductorLog.includes(x)));
  record("conductor log contains no capability secret or app token from this run", !leaked, `${secretsUsed.length} secrets checked, ${conductorLog.length} bytes of log`);

  const failed = checks.filter((c) => c.status === "FAIL");
  const warnings = checks.filter((c) => c.status === "WARN");
  const report = {
    run_id: runId,
    duration_s: Math.round((Date.now() - started) / 100) / 10,
    node: process.version,
    holochain_client: "0.21.1",
    checks,
    sockets_snapshot: socks,
    passed: failed.length === 0,
  };
  writeFileSync(path.join(runDir, "report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(`\n${checks.filter((c) => c.status === "PASS").length} passed, ${failed.length} failed, ${warnings.length} warnings; report: ${path.relative(ROOT, path.join(runDir, "report.json"))}`);
  if (failed.length > 0) process.exitCode = 1;
}

// Hard ceiling so a hung step can never leave processes running indefinitely.
const watchdog = setTimeout(() => {
  console.error("SMOKE TEST ERROR: overall timeout (300 s) exceeded");
  killAll();
  process.exit(1);
}, 300_000);
watchdog.unref();

main()
  .catch((e: unknown) => {
    // Never print raw errors: they can contain capability secrets (F9).
    console.error("SMOKE TEST ERROR:", formatForLog(classifyError(e, "app.connect")));
    process.exitCode = 1;
  })
  .finally(() => {
    // Always stop project-owned child processes, then exit explicitly.
    killAll();
    setTimeout(() => process.exit(), 500).unref();
  });
