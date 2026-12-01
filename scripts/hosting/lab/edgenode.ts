/**
 * Milestone 6 virtual hosting lab: the official Holo Edge Node container as an
 * independent publishing peer (docs/hosting/edgenode-deployment.md).
 *
 * Isolation (never the image defaults, which point at public bootstrap/relay services):
 * - a Docker --internal network created for the run (no route off this machine; DNS fails);
 * - the conductor template is REPLACED by a read-only bind mount whose only network
 *   endpoint is the project-owned bootstrap+relay on that network's gateway;
 * - no ports are published; the admin interface stays on the container's loopback;
 * - log-sender, h2hc-linker and Caddy stay idle (no LOG_SENDER_*, H2HC_*, CADDY_* set);
 * - data lives in a labelled named volume (the image chowns /data to uid 65532).
 * hApps are installed with the image's own `install_happ` from a read-only mounted file
 * (file:// URL, SHA-256 checked by install_happ). Zome calls use the image's `hc client`.
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { EVIDENCE_PROTOCOL, PUBLISHING_PROTOCOL, VERIFY_LIMITS, type ReleaseEvidence, type ReleaseObservation } from "../../../shared/release-verify.ts";

export const LAB_LABEL = "openweb.lab";
export const ADMIN_PORT = 4444;

/** Official images evaluated in M6 (pin by digest / local build id in the report). */
export const EDGE_IMAGES = {
  published: "ghcr.io/holo-host/edgenode@sha256:bd6336f1a2a4ce47b819123e1ef84353cfc7357df5e1832ea59aba8ab77904d3",
  main070: "openweb-lab/edgenode:main-ed76b36-hc0.7.0",
  pr152071: "openweb-lab/edgenode:pr152-7d5ce5b-hc0.7.1",
} as const;

export interface DockerResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export function docker(args: string[], input?: string, timeoutMs = 120_000): DockerResult {
  const r = spawnSync("docker", args, { encoding: "utf8", input, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function must(r: DockerResult, what: string): string {
  if (r.status !== 0) throw new Error(`${what} failed (exit ${r.status}): ${r.stderr.slice(0, 400)}`);
  return r.stdout.trim();
}

export interface LabNetwork {
  name: string;
  subnet: string;
  gateway: string;
  labId: string;
}

/** Create an --internal Docker network in 172.30.<n>.0/24 (retries on a subnet clash). */
export function createLabNetwork(labId: string): LabNetwork {
  for (let attempt = 0; attempt < 20; attempt++) {
    const n = 100 + (randomBytes(1)[0]! % 150);
    const subnet = `172.30.${n}.0/24`;
    const name = `owlab-${labId}`;
    const r = docker(["network", "create", "--internal", "--label", `${LAB_LABEL}=${labId}`, "--subnet", subnet, "--gateway", `172.30.${n}.1`, name]);
    if (r.status === 0) return { name, subnet, gateway: `172.30.${n}.1`, labId };
    if (!/overlap|in use|already/i.test(r.stderr)) throw new Error(`docker network create failed: ${r.stderr.slice(0, 300)}`);
  }
  throw new Error("no free lab subnet");
}

/** Bring the bridge up so the host gateway address exists before any peer binds to it. */
export function startNetworkAnchor(net: LabNetwork, image: string): string {
  const name = `${net.name}-anchor`;
  must(docker(["run", "-d", "--rm", "--name", name, "--label", `${LAB_LABEL}=${net.labId}`, "--network", net.name, "--entrypoint", "/bin/sh", "--memory", "32m", "--pids-limit", "16", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", image, "-c", "sleep 86400"]), "anchor");
  return name;
}

/** Write the lab conductor template (EdgeNode's own 0.7.0 template, endpoints replaced). */
export function writeLabTemplate(file: string, net: LabNetwork, bootstrapPort: number, flavour: "0.6" | "0.7"): void {
  const url = `http://${net.gateway}:${bootstrapPort}`;
  const network =
    flavour === "0.7"
      ? `network:\n  bootstrap_url: "${url}"\n  relay_url: "${url}"\n  advanced:\n    irohTransport:\n      relayAllowPlainText: true\n  report: none\n`
      : `network:\n  bootstrap_url: "${url}"\n  signal_url: "ws://${net.gateway}:${bootstrapPort}"\n  relay_url: "${url}"\n  advanced:\n    irohTransport:\n      relayAllowPlainText: true\n  report: none\n`;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    `---\n# OpenWeb Studio M6 virtual hosting lab: replaces the Edge Node image template, whose\n# defaults use PUBLIC bootstrap/relay services. Only the project-owned bootstrap+relay on\n# the lab bridge gateway (${net.gateway}) is configured; the container has no route out.\nadmin_interfaces:\n- driver:\n    type: websocket\n    port: ${ADMIN_PORT}\n    danger_bind_addr: null\n    allowed_origins: '*'\n\n${network}\ndata_root_path: "/var/local/lib/holochain"\n\nkeystore:\n  type: lair_server_in_proc\n  lair_root: "/var/local/lib/holochain/ks"\n`,
    { mode: 0o644 },
  );
}

export interface EdgeNode {
  name: string;
  image: string;
  volume: string;
  net: LabNetwork;
}

export function startEdgeNode(opts: { net: LabNetwork; image: string; suffix: string; template: string; happDir: string; volume?: string }): EdgeNode {
  const name = `${opts.net.name}-${opts.suffix}`;
  const volume = opts.volume ?? `${name}-data`;
  docker(["volume", "create", "--label", `${LAB_LABEL}=${opts.net.labId}`, volume]);
  must(
    docker([
      "run", "-d", "--name", name,
      "--label", `${LAB_LABEL}=${opts.net.labId}`,
      "--network", opts.net.name,
      "--memory", "1g", "--cpus", "1", "--pids-limit", "512",
      "--security-opt", "no-new-privileges",
      "-v", `${volume}:/data`,
      "-v", `${opts.template}:/usr/local/share/holochain/conductor-config.template.yaml:ro`,
      "-v", `${opts.happDir}:/openweb:ro`,
      opts.image,
    ]),
    "docker run edgenode",
  );
  return { name, image: opts.image, volume, net: opts.net };
}

export function exec(e: EdgeNode, cmd: string, input?: string, timeoutMs = 120_000): DockerResult {
  return docker(["exec", ...(input !== undefined ? ["-i"] : []), "-w", "/tmp", e.name, "sh", "-c", cmd], input, timeoutMs);
}

/** Wait until the in-container conductor answers on its admin port. */
export async function waitForConductor(e: EdgeNode, timeoutMs = 90_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    // The image's own wrapper: `hc client` exists only from Holochain 0.7 (0.6 images use
    // `hc sandbox call`), and list_happs picks the right one for its image.
    const r = exec(e, "list_happs", undefined, 20_000);
    if (r.status === 0) return;
    if (Date.now() > end) throw new Error(`conductor not ready: ${(r.stderr + r.stdout).slice(-400)}`);
    await new Promise((res) => setTimeout(res, 2000));
  }
}

/**
 * An Edge Node hApp config file in the shape `happ_config_file create` (0.4.0) emits.
 * Note: USAGE.md says `modifiers.properties` may be "any json value", but the 0.4.0
 * validator requires a STRING ("invalid type: map, expected a string"); install_happ
 * ignores it. No `economics` (log-sender/Unyt) and no `gw` section: nothing leaves the lab.
 * `env.holochain.bootstrapUrl/relayUrl` are informational; install_happ does not read them
 * (the conductor template decides the network).
 */
export function happConfig(opts: { happFile: string; networkSeed: string; bootstrapUrl: string; holochainVersion: string }): object {
  const sha = createHash("sha256").update(readFileSync(opts.happFile)).digest("hex");
  return {
    app: {
      name: "openweb_publishing",
      version: "0.1.0",
      happUrl: `file:///openweb/${path.basename(opts.happFile)}`,
      happSha256: sha,
      modifiers: { networkSeed: opts.networkSeed, properties: "" },
    },
    env: { holochain: { version: opts.holochainVersion, flags: [], bootstrapUrl: opts.bootstrapUrl, relayUrl: opts.bootstrapUrl } },
  };
}

export interface InstalledApp {
  appId: string;
  dna: string;
  agent: string;
}

export function listApps(e: EdgeNode): { installed_app_id: string; agent_pub_key: unknown; cell_info: Record<string, { type: string; value: { cell_id: unknown } }[]> }[] {
  const out = must(exec(e, "list_happs"), "list_happs");
  const json = out.slice(out.indexOf("["));
  return JSON.parse(json) as never;
}

/** HoloHash fields as hc client prints them: base64 strings or byte arrays. */
export function hashText(v: unknown, prefix: string): string {
  if (typeof v === "string") return v.startsWith("uhC") ? v : prefix + Buffer.from(v, "base64").toString("base64url");
  if (Array.isArray(v)) return "u" + Buffer.from(v as number[]).toString("base64url");
  if (v !== null && typeof v === "object" && "type" in v && (v as { type: string }).type === "Buffer") return "u" + Buffer.from((v as unknown as { data: number[] }).data).toString("base64url");
  throw new Error("unrecognised hash encoding");
}

export function bytesHex(v: unknown): string {
  if (Array.isArray(v)) return Buffer.from(v as number[]).toString("hex");
  if (typeof v === "string") return /^[0-9a-f]{64}$/.test(v) ? v : Buffer.from(v, "base64").toString("hex");
  throw new Error("unrecognised bytes encoding");
}

export function installedPublishingApp(e: EdgeNode): InstalledApp | null {
  const app = listApps(e).find((a) => a.installed_app_id.startsWith("openweb_publishing::"));
  if (app === undefined) return null;
  const cell = Object.values(app.cell_info)[0]?.[0];
  const cid = cell?.value.cell_id as unknown;
  let dna: string;
  let agent: string;
  if (Array.isArray(cid)) {
    dna = hashText(cid[0], "uhC0k");
    agent = hashText(cid[1], "uhCAk");
  } else {
    const o = cid as { dna_hash: unknown; agent_pub_key: unknown };
    dna = hashText(o.dna_hash, "uhC0k");
    agent = hashText(o.agent_pub_key, "uhCAk");
  }
  return { appId: app.installed_app_id, dna, agent };
}

/** One zome call through the image's own `hc client` (signing credentials authorised in-container). */
export function zomeCall(e: EdgeNode, app: InstalledApp, fn: string, payload: unknown): unknown {
  const auth = exec(e, `test -f .hc_auth_done || { echo "" | hc client zome-call-auth -p ${ADMIN_PORT} --piped '${app.appId}' >/dev/null && touch .hc_auth_done; }`);
  if (auth.status !== 0) throw new Error(`zome-call-auth failed: ${auth.stderr.slice(0, 300)}`);
  const r = exec(e, `echo "" | hc client zome-call -p ${ADMIN_PORT} --piped '${app.appId}' '${app.dna}' publishing ${fn} '${JSON.stringify(payload)}'`, undefined, 60_000);
  if (r.status !== 0) throw new Error(`zome call ${fn} failed: ${(r.stderr || r.stdout).slice(0, 400)}`);
  const s = r.stdout.trim();
  const start = s.search(/[[{n]/);
  return JSON.parse(s.slice(start)) as unknown;
}

function obs(r: Record<string, unknown>): ReleaseObservation {
  return {
    release: hashText(r["release"], "uhCkk"),
    site: hashText(r["site"], "uhCkk"),
    previous: r["previous"] === null ? null : hashText(r["previous"], "uhCkk"),
    author: hashText(r["author"], "uhCAk"),
    committedAt: Math.floor(Number(r["committed_at"]) / 1000),
    schemaVersion: Number(r["schema_version"]),
    manifestFormat: String(r["manifest_format"]),
    digestAlgorithm: String(r["digest_algorithm"]),
    manifestDigest: bytesHex(r["manifest_digest"]),
  };
}

/** Release evidence as retrieved by the Edge Node's own publishing cell (null = not visible yet). */
export function edgeEvidence(e: EdgeNode, app: InstalledApp, release: string): ReleaseEvidence | null {
  const r = zomeCall(e, app, "get_release", release) as Record<string, unknown> | null;
  if (r === null) return null;
  const site = zomeCall(e, app, "site_info", hashText(r["site"], "uhCkk")) as Record<string, unknown> | null;
  const hist = zomeCall(e, app, "site_history", hashText(r["site"], "uhCkk")) as { releases: Record<string, unknown>[]; unavailable: number; truncated: boolean };
  return {
    protocol: EVIDENCE_PROTOCOL,
    source: "holochain-agent",
    network: { protocol: PUBLISHING_PROTOCOL, publishingDna: app.dna },
    observedAt: Date.now(),
    release: obs(r),
    site: site === null ? null : { site: hashText(site["site"], "uhCkk"), author: hashText(site["author"], "uhCAk"), createdAt: Math.floor(Number(site["created_at"]) / 1000) },
    history: { releases: hist.releases.slice(0, VERIFY_LIMITS.maxHistory).map(obs), unavailable: hist.unavailable, truncated: hist.truncated },
  };
}

export function stopEdgeNode(e: EdgeNode): void {
  docker(["stop", "-t", "20", e.name]);
}
export function restartEdgeNode(e: EdgeNode): void {
  must(docker(["start", e.name]), "docker start");
}

/** Remove every container, volume and network labelled for this lab run (and nothing else). */
export function teardownLab(labId: string): { containers: number; volumes: number; networks: number } {
  const f = `label=${LAB_LABEL}=${labId}`;
  const cs = must(docker(["ps", "-aq", "--filter", f]), "ps").split("\n").filter(Boolean);
  if (cs.length > 0) docker(["rm", "-f", ...cs]);
  const vs = must(docker(["volume", "ls", "-q", "--filter", f]), "volume ls").split("\n").filter(Boolean);
  if (vs.length > 0) docker(["volume", "rm", ...vs]);
  const ns = must(docker(["network", "ls", "-q", "--filter", f]), "network ls").split("\n").filter(Boolean);
  if (ns.length > 0) docker(["network", "rm", ...ns]);
  return { containers: cs.length, volumes: vs.length, networks: ns.length };
}
