/**
 * Milestone 6 virtual hosting lab: the OCI static-website host (flake output
 * `static-host-image`, docs/hosting/container-deployment.md) on an isolated lab network.
 *
 * Hardening: read-only root filesystem, tmpfs /tmp, uid 65532, all capabilities dropped,
 * no-new-privileges, memory/CPU/PID limits, ONLY <host>/sites mounted, read-only; the
 * Caddy config mounted read-only. No ports are published: the host reaches the container
 * on the lab bridge; the container has no route out (--internal network).
 */
import path from "node:path";
import { caddyConfig, writeCaddyConfig } from "../caddy.ts";
import { docker, LAB_LABEL, type DockerResult, type LabNetwork } from "./edgenode.ts";

export const STATIC_HOST_IMAGE = "openweb-static-host:m6";

export interface StaticHost {
  name: string;
  ip: string;
  origins: Record<string, string>;
  hostRoot: string;
}

function must(r: DockerResult, what: string): string {
  if (r.status !== 0) throw new Error(`${what} failed (exit ${r.status}): ${r.stderr.slice(0, 400)}`);
  return r.stdout.trim();
}

export function imageId(image = STATIC_HOST_IMAGE): string | null {
  const r = docker(["image", "inspect", "--format", "{{.Id}}", image]);
  return r.status === 0 ? r.stdout.trim() : null;
}

export async function startStaticHost(opts: { net: LabNetwork; suffix: string; hostRoot: string; sites: { label: string; port: number }[]; runDir: string }): Promise<StaticHost> {
  const name = `${opts.net.name}-${opts.suffix}`;
  const cfgFile = path.join(opts.runDir, `${opts.suffix}-caddy.json`);
  writeCaddyConfig(cfgFile, caddyConfig({ sitesRoot: "/srv/sites", sites: opts.sites.map((s) => ({ label: s.label, listen: `:${s.port}` })), health: "127.0.0.1:8079" }));
  must(
    docker([
      "run", "-d", "--name", name,
      "--label", `${LAB_LABEL}=${opts.net.labId}`,
      "--network", opts.net.name,
      "--read-only", "--tmpfs", "/tmp:rw,size=16m,mode=1777",
      "--user", "65532:65532", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
      "--memory", "128m", "--cpus", "0.5", "--pids-limit", "64",
      "-v", `${path.join(opts.hostRoot, "sites")}:/srv/sites:ro`,
      "-v", `${cfgFile}:/etc/openweb/caddy.json:ro`,
      STATIC_HOST_IMAGE,
    ]),
    "docker run static host",
  );
  const ip = must(docker(["inspect", "-f", `{{(index .NetworkSettings.Networks "${opts.net.name}").IPAddress}}`, name]), "inspect ip");
  const origins = Object.fromEntries(opts.sites.map((s) => [s.label, `http://${ip}:${s.port}`]));
  await waitHttp(Object.values(origins)[0] as string, 30_000);
  return { name, ip, origins, hostRoot: opts.hostRoot };
}

export async function waitHttp(origin: string, timeoutMs: number): Promise<void> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    try {
      const r = await fetch(`${origin}/`, { signal: AbortSignal.timeout(2000), redirect: "manual" });
      await r.body?.cancel();
      return;
    } catch {
      if (Date.now() > end) throw new Error(`no HTTP answer from ${origin}`);
      await new Promise((res) => setTimeout(res, 300));
    }
  }
}

export function stopContainer(name: string): void {
  must(docker(["stop", "-t", "10", name]), "docker stop");
}

/** Restart and wait; the container's IP on the lab network is preserved by Docker. */
export async function restartStaticHost(h: StaticHost): Promise<void> {
  must(docker(["start", h.name]), "docker start");
  const ip = must(docker(["inspect", "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}", h.name]), "inspect ip");
  if (ip !== h.ip) throw new Error("the static host came back with another address");
  await waitHttp(Object.values(h.origins)[0] as string, 30_000);
}

export function health(name: string): string {
  return docker(["inspect", "-f", "{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}", name]).stdout.trim();
}

/** One `docker stats` sample: memory and CPU of a lab container. */
export function stats(name: string): { mem: string; cpu: string; pids: string } {
  const out = docker(["stats", "--no-stream", "--format", "{{.MemUsage}}|{{.CPUPerc}}|{{.PIDs}}", name]).stdout.trim();
  const [mem = "", cpu = "", pids = ""] = out.split("|");
  return { mem, cpu, pids };
}

/** The effective security settings Docker applied (evidence for the report). */
export function securityProfile(name: string): Record<string, unknown> {
  const f = "{{json .HostConfig.ReadonlyRootfs}}|{{json .HostConfig.CapDrop}}|{{json .HostConfig.SecurityOpt}}|{{json .Config.User}}|{{json .HostConfig.Memory}}|{{json .HostConfig.PidsLimit}}|{{json .HostConfig.PortBindings}}|{{json .Mounts}}";
  const [ro, capDrop, secOpt, user, mem, pids, ports, mounts] = must(docker(["inspect", "-f", f, name]), "inspect").split("|");
  const parse = (s: string | undefined): unknown => (s === undefined ? null : JSON.parse(s));
  return {
    readOnlyRootfs: parse(ro),
    capDrop: parse(capDrop),
    securityOpt: parse(secOpt),
    user: parse(user),
    memory: parse(mem),
    pidsLimit: parse(pids),
    publishedPorts: parse(ports),
    mounts: (parse(mounts) as { Source: string; Destination: string; RW: boolean }[]).map((m) => ({ destination: m.Destination, rw: m.RW })),
  };
}
