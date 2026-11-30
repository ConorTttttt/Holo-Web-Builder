/**
 * Authentication regression investigation (Milestone 2, finding F7).
 *
 * Runs N real conductor restart cycles against one persistent data directory
 * and, in every cycle, probes the app interface with:
 *   control  a fresh single-use token            → must be `accepted`
 *   reuse    the same token again                → must be `rejected`
 *   unknown  a random token never issued         → must be `rejected`
 *   expired  a token with expiry 1 s, used at 2.5 s → must be `rejected`
 *   origin   a fresh token from a foreign Origin → must fail the HTTP upgrade (400)
 * plus, for comparison, the stock @holochain/client `AppWebsocket.connect` reuse
 * path, recording which error *name* it reports (no messages are kept).
 *
 * A timeout or connection failure is never counted as a successful rejection.
 * Writes `.dev/r/<id>/auth-report.json`. Never prints tokens or secrets.
 *
 * Usage: node scripts/auth-regression.ts [cycles=8]
 */
import { AdminWebsocket, AppWebsocket, WsClient } from "@holochain/client";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { classifyError, formatForLog } from "../shared/app-errors.ts";
import { probeAppToken, type AuthProbeOutcome } from "./lib/app-auth-probe.ts";
import {
  LOOPBACK,
  freePort,
  killAll,
  newPassphrase,
  shortId,
  startBootstrap,
  startConductor,
  stopManaged,
  waitForOutput,
  waitForTcp,
  writeConductorConfig,
} from "./lib/dev-runtime.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const HAPP = path.join(ROOT, "workdir", "openweb_studio.happ");
const APP_ID = "openweb_studio";
const ADMIN_ORIGIN = "openweb-dev-launcher";
const APP_ORIGIN = "openweb-auth-regression";
const PROBE_TIMEOUT_MS = 12_000;

type ProbeName = "control" | "reuse" | "unknown" | "expired" | "origin";
interface CycleResult {
  cycle: number;
  ms_ready_to_first_probe: number;
  probes: Record<ProbeName, AuthProbeOutcome>;
  stock_client_reuse: string;
  verdict: "PASS" | "FAIL";
  notes: string[];
}

function expectOutcome(name: ProbeName, o: AuthProbeOutcome): string | null {
  switch (name) {
    case "control":
      return o.kind === "accepted" ? null : `control expected accepted, got ${o.kind}`;
    case "origin":
      return o.kind === "connect_failed" && o.httpStatus === 400 ? null : `origin expected HTTP 400 refusal, got ${o.kind}`;
    default:
      return o.kind === "rejected" ? null : `${name} expected explicit rejection, got ${o.kind}${o.kind === "timeout" ? " (inconclusive, counted as FAIL)" : ""}`;
  }
}

/** What the stock client reports for a reused token: error name or "connected". */
async function stockClientReuse(port: number, token: number[] | Uint8Array): Promise<string> {
  try {
    const app = await AppWebsocket.connect({
      url: new URL(`ws://${LOOPBACK}:${port}`),
      token: token as number[],
      wsClientOptions: { origin: APP_ORIGIN },
      defaultTimeout: PROBE_TIMEOUT_MS,
    });
    if (app.client instanceof WsClient) await app.client.close();
    return "connected (restriction NOT enforced)";
  } catch (e) {
    return formatForLog(classifyError(e, "app.connect"));
  }
}

async function main(): Promise<void> {
  const cycles = Math.max(1, Math.min(50, Number.parseInt(process.argv[2] ?? "8", 10) || 8));
  if (!existsSync(HAPP)) throw new Error("missing workdir/openweb_studio.happ; run npm run build:happ");
  const runId = `ar-${shortId()}`;
  const runDir = path.join(ROOT, ".dev", "r", runId);
  mkdirSync(runDir, { recursive: true });

  const bootstrapPort = await freePort();
  const bootstrap = startBootstrap(runDir, bootstrapPort, await freePort());
  await waitForTcp(bootstrapPort, 20_000);
  const localNet = `http://${LOOPBACK}:${bootstrapPort}`;
  const adminPort = await freePort();
  const paths = writeConductorConfig({ dir: path.join(runDir, "c"), adminPort, adminOrigin: ADMIN_ORIGIN, bootstrapUrl: localNet, relayUrl: localNet });
  const passphrase = newPassphrase();

  const results: CycleResult[] = [];
  for (let cycle = 1; cycle <= cycles; cycle++) {
    const conductor = startConductor(paths, passphrase);
    await waitForOutput(conductor, "Conductor ready.", 120_000);
    const readyAt = performance.now();
    const admin = await AdminWebsocket.connect({ url: new URL(`ws://${LOOPBACK}:${adminPort}`), wsClientOptions: { origin: ADMIN_ORIGIN }, defaultTimeout: 30_000 });
    if (cycle === 1) {
      const agent = await admin.generateAgentPubKey();
      await admin.installApp({ source: { type: "path", value: HAPP }, agent_key: agent, installed_app_id: APP_ID, network_seed: `openweb-ar-${runId}` });
      await admin.enableApp({ installed_app_id: APP_ID });
    }
    const { port } = await admin.attachAppInterface({ allowed_origins: APP_ORIGIN, installed_app_id: APP_ID });
    const url = `ws://${LOOPBACK}:${port}`;
    const issue = async (expiry: number): Promise<number[] | Uint8Array> =>
      (await admin.issueAppAuthenticationToken({ installed_app_id: APP_ID, single_use: true, expiry_seconds: expiry })).token;

    // Probe immediately after startup: this is when F7 was observed.
    const t1 = await issue(30);
    const msReady = performance.now() - readyAt;
    const control = await probeAppToken(url, APP_ORIGIN, t1, PROBE_TIMEOUT_MS);
    const reuse = await probeAppToken(url, APP_ORIGIN, t1, PROBE_TIMEOUT_MS);
    const stock = await stockClientReuse(port, t1);
    const unknown = await probeAppToken(url, APP_ORIGIN, Array.from(randomBytes(t1.length)), PROBE_TIMEOUT_MS);
    const t2 = await issue(1);
    await new Promise((r) => setTimeout(r, 2_500));
    const expired = await probeAppToken(url, APP_ORIGIN, t2, PROBE_TIMEOUT_MS);
    const origin = await probeAppToken(url, "http://evil.example", await issue(30), PROBE_TIMEOUT_MS);
    // Post-rejection health check: a fresh token must still be accepted, proving the
    // rejections above were token-specific and not a conductor failure.
    const control2 = await probeAppToken(url, APP_ORIGIN, await issue(30), PROBE_TIMEOUT_MS);

    const probes = { control, reuse, unknown, expired, origin };
    const notes: string[] = [];
    for (const [n, o] of Object.entries(probes) as [ProbeName, AuthProbeOutcome][]) {
      const problem = expectOutcome(n, o);
      if (problem !== null) notes.push(problem);
    }
    if (control2.kind !== "accepted") notes.push(`post-rejection control expected accepted, got ${control2.kind}`);
    const verdict = notes.length === 0 ? "PASS" : "FAIL";
    results.push({ cycle, ms_ready_to_first_probe: Math.round(msReady), probes, stock_client_reuse: stock, verdict, notes });
    const lat = (o: AuthProbeOutcome): string => ("latencyMs" in o ? `${o.kind} ${o.latencyMs.toFixed(1)}ms` : `${o.kind}${o.kind === "connect_failed" && o.httpStatus !== undefined ? ` HTTP ${o.httpStatus}` : ""}`);
    console.log(
      `cycle ${cycle}: ${verdict}  control=${lat(control)} reuse=${lat(reuse)} unknown=${lat(unknown)} expired=${lat(expired)} origin=${lat(origin)} | stock client reuse → ${stock}`,
    );
    for (const n of notes) console.log(`   ${n}`);
    await admin.client.close();
    await stopManaged(conductor);
  }
  await stopManaged(bootstrap);

  const rejectLat = results.flatMap((r) => (["reuse", "unknown", "expired"] as const).map((k) => r.probes[k])).filter((o) => o.kind === "rejected").map((o) => (o as { latencyMs: number }).latencyMs);
  const over10 = rejectLat.filter((ms) => ms > 10).length;
  const stockNames = results.map((r) => r.stock_client_reuse).reduce<Record<string, number>>((acc, s) => ({ ...acc, [s]: (acc[s] ?? 0) + 1 }), {});
  const summary = {
    run_id: runId,
    cycles,
    passed_cycles: results.filter((r) => r.verdict === "PASS").length,
    explicit_rejections: rejectLat.length,
    rejection_latency_ms: rejectLat.length > 0 ? { min: Math.min(...rejectLat), max: Math.max(...rejectLat), over_10ms: over10 } : null,
    stock_client_reuse_outcomes: stockNames,
    timeouts: results.reduce((n, r) => n + Object.values(r.probes).filter((o) => o.kind === "timeout").length, 0),
  };
  writeFileSync(path.join(runDir, "auth-report.json"), JSON.stringify({ summary, results }, null, 2) + "\n");
  console.log(`\n${JSON.stringify(summary, null, 2)}\nreport: ${path.relative(ROOT, path.join(runDir, "auth-report.json"))}`);
  if (summary.passed_cycles !== cycles) process.exitCode = 1;
}

const watchdog = setTimeout(() => {
  console.error("AUTH REGRESSION ERROR: overall timeout exceeded");
  killAll();
  process.exit(1);
}, 900_000);
watchdog.unref();

main()
  .catch((e: unknown) => {
    console.error("AUTH REGRESSION ERROR:", formatForLog(classifyError(e, "app.auth_probe")));
    process.exitCode = 1;
  })
  .finally(() => {
    killAll();
    setTimeout(() => process.exit(), 500).unref();
  });
