/**
 * IMP-0L research prototype (NOT product code, not wired into the launcher): run one import in a
 * short-lived isolated process and independently validate what comes back.
 *
 * Linux isolation stack, outermost first:
 *   systemd-run --user --scope   kernel cgroup v2: MemoryMax, MemorySwapMax=0, TasksMax, CPUQuota;
 *                                 the whole scope (all descendants) is SIGKILLed on deadline/cancel
 *   unshare --user --net         empty network namespace (no interfaces up, not even loopback)
 *   env -i                       empty environment (no tokens, session secrets, HOME, proxies)
 *   node --permission            fs reads only from the code directories, no fs writes, no
 *        --allow-fs-read=…       child processes, no workers, no addons, no inspector
 *        --max-old-space-size    V8 heap cap (the kernel cap is the hard one)
 *   cwd = fresh empty temp dir   removed afterwards; the child never writes files
 * Input and output travel only through stdin/stdout frames (protocol.ts), both size-capped.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { readBackup } from "../../ui/src/portable/backup.ts";
import { checkInputSizes } from "../../ui/src/importing/isolated.ts";
import { checkResponse, frame, PROTOCOL, unframe, type WireDiagnostic } from "./protocol.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const READABLE = ["ui/src", "shared", "node_modules", "ui/node_modules", "experiments/imp0l-import-host"].map((p) => path.join(ROOT, p));

export interface HostOptions {
  deadlineMs?: number;
  memoryMb?: number;
  heapMb?: number;
  tasksMax?: number;
  cpuQuotaPercent?: number;
  signal?: AbortSignal;
  /** Research hook: run a different child (hostile probes). */
  childPath?: string;
  /** Research hook: disable Node's permission model to prove cgroup-wide descendant cleanup. */
  nodePermission?: boolean;
  tmpRoot: string;
}
export type HostResult =
  | { state: "ready"; backup: Uint8Array; diagnostics: WireDiagnostic[]; m: Measures }
  | { state: "rejected"; diagnostics: WireDiagnostic[]; m: Measures }
  | { state: "input-limit" | "busy" | "cancelled" | "deadline" | "memory" | "crashed" | "protocol" | "invalid-artifact"; m: Measures };
export interface Measures { elapsedMs: number; peakMemoryBytes: number | null; exit: string; stdoutBytes: number; killLatencyMs: number | null }

let active: { attempt: string; kill: () => void } | null = null;

const unitOf = (attempt: string) => `owimport-${attempt.replace(/[^A-Za-z0-9]/g, "x")}.scope`;
function cgroupPath(unit: string): string | null {
  const r = spawnSync("systemctl", ["--user", "show", "-p", "ControlGroup", "--value", unit], { encoding: "utf8" });
  const cg = r.stdout.trim();
  return cg ? `/sys/fs/cgroup${cg}` : null;
}
const read = (p: string): string | null => {
  try {
    return readFileSync(p, "utf8").trim();
  } catch {
    return null;
  }
};

export async function runImport(files: { path: string; bytes: Uint8Array }[], source: string | null, o: HostOptions): Promise<HostResult> {
  const t0 = performance.now();
  const m: Measures = { elapsedMs: 0, peakMemoryBytes: null, exit: "", stdoutBytes: 0, killLatencyMs: null };
  const done = <T extends HostResult>(r: T): T => ((m.elapsedMs = Math.round(performance.now() - t0)), r);
  if (!checkInputSizes(files.map((f) => ({ path: f.path, size: f.bytes.length })))) return done({ state: "input-limit", m });
  if (o.signal?.aborted) return done({ state: "cancelled", m });
  // Concurrency: one import at a time per launcher. A new request is refused while one runs
  // (the UI cancels first); the alternative "newest wins" is the same kill path.
  if (active !== null) return done({ state: "busy", m });

  const attempt = randomBytes(16).toString("base64url");
  const unit = unitOf(attempt);
  const cwd = mkdtempSync(path.join(o.tmpRoot, "owimport-"));
  const node = process.execPath;
  const args = [
    "--user", "--scope", "--quiet", `--unit=${unit}`,
    "-p", `MemoryMax=${o.memoryMb ?? 512}M`, "-p", "MemorySwapMax=0", "-p", `TasksMax=${o.tasksMax ?? 16}`, "-p", `CPUQuota=${o.cpuQuotaPercent ?? 100}%`,
    "--", "unshare", "--user", "--net", "--",
    "env", "-i",
    node, ...(o.nodePermission === false ? [] : ["--permission", ...READABLE.map((p) => `--allow-fs-read=${p}`)]), `--max-old-space-size=${o.heapMb ?? 256}`,
    "--disallow-code-generation-from-strings", "--disable-proto=throw",
    o.childPath ?? path.join(import.meta.dirname, "child.ts"),
  ];
  // systemd-run itself needs only the user bus; the payload process gets `env -i`.
  const env = { PATH: process.env["PATH"] ?? "/usr/bin", XDG_RUNTIME_DIR: process.env["XDG_RUNTIME_DIR"] ?? "", DBUS_SESSION_BUS_ADDRESS: process.env["DBUS_SESSION_BUS_ADDRESS"] ?? "" };
  const child = spawn("systemd-run", args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });

  let killedAt: number | null = null;
  let why: "deadline" | "cancelled" | "protocol" | null = null;
  const killScope = (reason: typeof why) => {
    if (why === null) why = reason;
    if (killedAt === null) killedAt = performance.now();
    spawnSync("systemctl", ["--user", "kill", "--signal=SIGKILL", unit]); // every descendant in the cgroup
    child.kill("SIGKILL");
  };
  active = { attempt, kill: () => killScope("cancelled") };
  const timer = setTimeout(() => killScope("deadline"), o.deadlineMs ?? 30_000);
  const onAbort = () => killScope("cancelled");
  o.signal?.addEventListener("abort", onAbort, { once: true });

  let cg: string | null = null;
  let oom = false;
  const sampler = setInterval(() => {
    cg ??= cgroupPath(unit);
    const peak = cg && read(`${cg}/memory.peak`);
    if (peak) m.peakMemoryBytes = Math.max(m.peakMemoryBytes ?? 0, Number(peak));
    const events = cg && read(`${cg}/memory.events`);
    if (events && Number(/(?:^|\n)oom_kill (\d+)/.exec(events)?.[1] ?? 0) > 0) oom = true;
  }, 25);

  const out: Buffer[] = [];
  const cap = 4 + PROTOCOL.maxHeaderBytes + PROTOCOL.maxBackupBytes;
  child.stdout.on("data", (c: Buffer) => {
    m.stdoutBytes += c.length;
    if (m.stdoutBytes > cap) killScope("protocol");
    else out.push(c);
  });
  // stderr is never surfaced (it may contain paths or source text). Only a bounded prefix is
  // scanned for V8's fixed heap-exhaustion marker.
  let errHead = "";
  child.stderr.on("data", (c: Buffer) => {
    if (errHead.length < 4096) errHead += c.toString("utf8").slice(0, 4096 - errHead.length);
  });
  child.stdin.on("error", () => undefined);
  child.stdin.end(frame({ v: 1, attempt, source, files: files.map((f) => ({ path: f.path, size: f.bytes.length })) }, concat(files.map((f) => f.bytes))));

  const exit = await new Promise<string>((resolve) => child.on("close", (code, sig) => resolve(sig ?? `exit ${code}`)));
  clearTimeout(timer);
  clearInterval(sampler);
  o.signal?.removeEventListener("abort", onAbort);
  if (cg && Number(/(?:^|\n)oom_kill (\d+)/.exec(read(`${cg}/memory.events`) ?? "")?.[1] ?? 0) > 0) oom = true;
  // The host is the only party that sends SIGKILL in this design (deadline, cancel, protocol).
  // An unrequested SIGKILL therefore comes from the kernel's cgroup OOM killer.
  if (exit === "SIGKILL" && why === null) oom = true;
  const heapExhausted = exit === "SIGABRT" && /heap out of memory|Reached heap limit/i.test(errHead);
  spawnSync("systemctl", ["--user", "kill", "--signal=SIGKILL", unit]); // reap any straggler
  spawnSync("systemctl", ["--user", "reset-failed", unit]); // killed scopes otherwise linger as "failed" records
  rmSync(cwd, { recursive: true, force: true });
  active = null;
  m.exit = exit;
  if (killedAt !== null) m.killLatencyMs = Math.round(performance.now() - killedAt);
  if (why === "cancelled") return done({ state: "cancelled", m });
  if (why === "deadline") return done({ state: "deadline", m });
  if (why === "protocol") return done({ state: "protocol", m });
  if (oom || heapExhausted) return done({ state: "memory", m });
  if (exit !== "exit 0") return done({ state: "crashed", m });

  const f = unframe(new Uint8Array(Buffer.concat(out)), PROTOCOL.maxBackupBytes);
  const h = f && checkResponse(f.header, attempt, f.payload.length);
  if (!f || !h) return done({ state: "protocol", m });
  if (h.state === "failed") return done({ state: "crashed", m });
  if (h.state === "rejected") return done({ state: "rejected", diagnostics: h.diagnostics, m });
  // Independent validation: the artifact is re-read by the host with the product's strict reader.
  const rb = await readBackup(f.payload);
  if (!rb.ok) return done({ state: "invalid-artifact", m });
  return done({ state: "ready", backup: f.payload, diagnostics: h.diagnostics, m });
}

export function cancelActive(): void {
  active?.kill();
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) (out.set(p, i), (i += p.length));
  return out;
}
