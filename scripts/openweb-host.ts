/**
 * openweb-host — Milestone 6 independent deployment utility (development preview).
 * docs/hosting/deployment-protocol.md. Independent of the editor, GrapesJS and the
 * authoring launcher; reuses the M5 verifier (shared/release-verify.ts).
 *
 *   inspect        --package <website.zip>
 *   observe        --peer-dir <dir> --bootstrap-url <url> --network-seed <seed> --release <hash> [--wait <s>] [--out <file>] [--lab-bridge]
 *   deploy         --host-root <dir> --label <name> --package <zip> --evidence <file>
 *                  --network <dna> --site <hash> --publisher <key> --release <hash> [--allow-historical]
 *   status | list  --host-root <dir> --label <name>
 *   rollback       --host-root <dir> --label <name> --to <digest|release>
 *   recover        --host-root <dir>
 *   verify-served  --origin <url> --evidence <file> --network <dna> --site <hash> --publisher <key> [--release <hash>] [--json]
 *   serve          --host-root <dir> --site <label>=<port> [--site ...]   (runs Caddy until Ctrl-C)
 *
 * --evidence must be evidence THIS host's own publishing peer produced (`observe`), never
 * a file supplied with the package. Exit codes: 0 ok, 1 refused / does not verify,
 * 2 usage, 3 busy (another deployment of the website is running), 4 failure.
 * Raw errors are never printed (only fixed codes).
 */
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ACTION_HASH_B64, AGENT_KEY_B64, DNA_HASH_B64, parseEvidence, type ReleaseEvidence } from "../shared/release-verify.ts";
import { caddyConfig, startCaddy, stopManaged } from "./hosting/caddy.ts";
import { HOSTED_LIMITS_TEXT, HOSTED_STATUS_TEXT, verifyHostedWebsite } from "./hosting/hosted-verify.ts";
import { inspectPackage } from "./hosting/package.ts";
import { LocalStaticProvider } from "./hosting/provider.ts";
import { PublishingPeer } from "./hosting/publishing-peer.ts";
import { ReleaseStore, StoreError, type FaultPoint } from "./hosting/release-store.ts";
import { LOOPBACK } from "./lib/dev-runtime.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const argv = process.argv.slice(2);
const cmd = argv[0] ?? "";

function arg(name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? undefined : argv[i + 1];
}
function args(name: string): string[] {
  return argv.flatMap((a, i) => (a === `--${name}` && argv[i + 1] !== undefined ? [argv[i + 1] as string] : []));
}
function usage(msg: string): never {
  console.error(`openweb-host: ${msg}`);
  process.exit(2);
}
function need(name: string, re?: RegExp): string {
  const v = arg(name);
  if (v === undefined) usage(`--${name} is required`);
  if (re !== undefined && !re.test(v)) usage(`--${name} is not valid`);
  return v;
}
function out(o: unknown): void {
  console.log(JSON.stringify(o, null, 2));
}

/** Test-only crash injection (both variables required): exit as if killed at that point. */
function faultHook(): ((p: FaultPoint) => void) | undefined {
  const at = process.env["OPENWEB_HOST_FAULT"];
  if (process.env["OPENWEB_HOST_TEST_FAULTS"] !== "1" || at === undefined) return undefined;
  return (p) => {
    if (p === at) process.exit(137);
  };
}

function store(): ReleaseStore {
  const fault = faultHook();
  return ReleaseStore.open(need("host-root"), fault === undefined ? {} : { fault });
}

function readEvidence(): ReleaseEvidence {
  const f = need("evidence");
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(f, "utf8"));
  } catch {
    usage("the evidence file is not valid JSON");
  }
  const ev = parseEvidence(raw);
  if (!ev.ok) usage(`the evidence was refused (${ev.issue})`);
  return ev.evidence;
}

function readPackage(): Uint8Array {
  const f = need("package");
  const st = lstatSync(f, { throwIfNoEntry: false });
  if (st === undefined || !st.isFile()) usage("--package must be a regular file");
  if (st.size > 6 * 1024 * 1024) {
    out({ ok: false, refusal: "PACKAGE_INVALID", issues: [{ code: "ARCHIVE_TOO_LARGE" }] });
    process.exit(1);
  }
  return new Uint8Array(readFileSync(f));
}

function expectation() {
  return {
    publishingDna: need("network", DNA_HASH_B64),
    site: need("site", ACTION_HASH_B64),
    publisher: need("publisher", AGENT_KEY_B64),
    release: need("release", ACTION_HASH_B64),
  };
}

async function main(): Promise<void> {
  switch (cmd) {
    case "inspect": {
      const p = await inspectPackage(readPackage());
      out({ ok: p.ok, manifestDigest: p.manifestDigest, files: p.fileCheck?.listedFiles ?? 0, bytes: p.totalBytes, issues: p.issues });
      process.exit(p.ok ? 0 : 1);
    }
    case "observe": {
      const peer = await PublishingPeer.start({
        dir: need("peer-dir"),
        bootstrapUrl: need("bootstrap-url"),
        networkSeed: need("network-seed"),
        happ: path.join(ROOT, "workdir/publishing/openweb_publishing.happ"),
        allowLabBridge: argv.includes("--lab-bridge"),
      });
      try {
        const ev = await peer.waitForEvidence(need("release", ACTION_HASH_B64), Number(arg("wait") ?? "60") * 1000);
        const o = arg("out");
        if (o !== undefined) writeFileSync(o, JSON.stringify(ev, null, 2) + "\n", { mode: 0o644 });
        out({ ok: true, peerAgent: peer.agent, publishingDna: peer.publishingDna, observedAt: ev.observedAt, release: ev.release.release, historyLength: ev.history?.releases.length ?? 0 });
      } finally {
        await peer.stop();
      }
      return;
    }
    case "deploy": {
      const provider = new LocalStaticProvider(store(), {});
      const label = need("label");
      const prep = await provider.prepare(label, readPackage(), readEvidence(), expectation(), { allowHistorical: argv.includes("--allow-historical") });
      if (!prep.ok) {
        out({ ok: false, refusal: prep.refusal, issues: prep.issues });
        process.exit(1);
      }
      const r = await provider.deploy(prep.prepared);
      out({ ok: true, label, manifestDigest: prep.prepared.record.manifestDigest, release: prep.prepared.record.release, ...r });
      return;
    }
    case "status":
    case "list": {
      const s = new LocalStaticProvider(store(), {}).status(need("label"));
      out(cmd === "status" ? { label: s.label, active: s.active } : { label: s.label, retained: s.retained.map((r) => ({ active: r.active, ...r.record })) });
      return;
    }
    case "rollback": {
      const r = await new LocalStaticProvider(store(), {}).rollback(need("label"), need("to"));
      out({ ok: true, ...r });
      return;
    }
    case "recover": {
      out({ ok: true, sites: store().recoverAll() });
      return;
    }
    case "verify-served": {
      const origin = need("origin");
      const ev = readEvidence();
      const rel = arg("release");
      const report = await verifyHostedWebsite({
        origin,
        allowedOrigins: [origin],
        evidence: ev,
        context: {
          publishingDna: need("network", DNA_HASH_B64),
          site: need("site", ACTION_HASH_B64),
          publisher: need("publisher", AGENT_KEY_B64),
          ...(rel !== undefined ? { release: rel } : {}),
        },
      });
      if (argv.includes("--json")) out(report);
      else {
        console.log(HOSTED_STATUS_TEXT[report.status]);
        console.log(`Origin: ${report.origin}  Observed: ${new Date(report.observedAt).toISOString()}`);
        for (const i of report.hostIssues) console.log(`  host issue: ${i.code}${i.path !== undefined ? ` ${i.path}` : ""}`);
        for (const i of report.release?.fileIssues ?? []) console.log(`  file issue: ${i.code}${i.path !== undefined ? ` ${i.path}` : ""}`);
        for (const l of HOSTED_LIMITS_TEXT) console.log(`Note: ${l}`);
      }
      process.exit(report.status === "hosted-content-verified" || report.status === "older-release-hosted" ? 0 : 1);
    }
    case "serve": {
      const s = store();
      const sites = args("site").map((x) => {
        const m = /^([a-z0-9][a-z0-9-]{0,62})=(\d{2,5})$/.exec(x);
        if (m === null) usage("--site must be <label>=<port>");
        return { label: m[1] as string, port: Number(m[2]) };
      });
      if (sites.length === 0) usage("at least one --site <label>=<port> is required");
      const health = Number(arg("health-port") ?? "0") || sites[0]!.port + 1000;
      const cfg = caddyConfig({ sitesRoot: path.join(s.root, "sites"), sites: sites.map((x) => ({ label: x.label, listen: `${LOOPBACK}:${x.port}` })), health: `${LOOPBACK}:${health}` });
      const caddy = await startCaddy(path.join(s.root, "..", `${path.basename(s.root)}-caddy`), cfg, sites.map((x) => x.port));
      for (const x of sites) console.log(`SERVING ${x.label} http://${LOOPBACK}:${x.port}/`);
      await new Promise<void>((resolve) => {
        process.once("SIGINT", resolve);
        process.once("SIGTERM", resolve);
      });
      await stopManaged(caddy);
      return;
    }
    default:
      usage("command must be one of inspect, observe, deploy, status, list, rollback, recover, verify-served, serve");
  }
}

main().catch((e: unknown) => {
  if (e instanceof StoreError) {
    console.error(`openweb-host: ${e.code}`);
    process.exit(e.code === "BUSY" ? 3 : 1);
  }
  // Never print raw errors (they may contain conductor details): a fixed message only.
  console.error("openweb-host: FAILED (internal error; nothing was activated unless reported above)");
  process.exit(4);
});

void existsSync;
