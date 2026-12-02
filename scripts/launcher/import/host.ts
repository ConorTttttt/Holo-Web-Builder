/**
 * Website import (IMP-1A): run the importer in a short-lived ISOLATED process and validate what
 * comes back. Linux only; FAIL CLOSED: if any required control is missing or its self-test does
 * not prove the expected isolation, website import is unavailable. There is no fallback to an
 * unsandboxed child and the converter never runs in the launcher process.
 *
 * Isolation stack (outermost first), all project-owned, no system configuration change:
 *   systemd-run --user --scope   cgroup v2 limits: MemoryMax, MemorySwapMax=0, TasksMax, CPUQuota.
 *                                 Deadline / cancel / protocol violations SIGKILL the whole scope.
 *   bwrap                        new user, PID, network, IPC, UTS and cgroup namespaces; no network
 *                                 interface; cleared environment; all capabilities dropped; dies
 *                                 with the launcher; read-only mounts of ONLY the Node runtime's
 *                                 Nix closure and the bundled child file; private /tmp, /dev, /proc.
 *   node --permission            second layer: may read only the child file; no writes, no child
 *                                 processes, no workers, no addons; no eval; V8 heap cap.
 * Input and output are length-framed bytes on stdin/stdout (shared/import-protocol.ts), both capped.
 * The returned native backup is re-read with the product's strict reader before anyone sees it.
 * IMP-1B: convert replies' unresolved-image records are checked against that re-read project
 * (checkImageReferences); optimise replies are checked structurally and by digest here
 * (validateOptimiseReply), independently of the child's own self-check.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import path from "node:path";
import { appError, type AppError, type Operation } from "../../../shared/app-errors.ts";
import { ATTEMPT_PATTERN, checkResponse, frame, IMPORT_PROTOCOL, unframe, type ConvertResponseHeader, type ImportOp, type InspectResponseHeader } from "../../../shared/import-protocol.ts";
import { checkOptimiseResponse, OPT, type OptimiseFields, type OptimiseResponseHeader } from "../../../shared/optimise-protocol.ts";
import { checkImageReferences } from "../../../shared/unresolved-images.ts";
import { IMAGE_LIMITS, sniffImage } from "../../../shared/image-sniff.ts";
import { inspectRaster } from "./optimise-container.ts";
import { checkInputSizes } from "../../../ui/src/importing/isolated.ts";
import { readBackup } from "../../../ui/src/portable/backup.ts";

const ROOT = path.resolve(import.meta.dirname, "../../..");
export const CHILD_FILE = path.join(ROOT, "scripts/launcher/.build/import-child.mjs");

export const IMPORT_LIMITS_HOST = {
  deadlineMs: 30_000,
  memoryMb: 512,
  heapMb: 256,
  tasksMax: 16,
  cpuQuotaPercent: 100,
} as const;

export type IsolationReason =
  | "not-linux" | "disabled" | "no-systemd-run" | "no-user-manager" | "no-cgroup-delegation" | "no-bwrap"
  | "no-runtime-closure" | "no-child-bundle" | "child-digest-mismatch" | "self-test-failed";
export type Isolation = { available: true; closure: string[]; childDigest: string } | { available: false; reason: IsolationReason; detail?: string };

const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { encoding: "utf8", timeout: 20_000 });
const has = (cmd: string) => run("sh", ["-c", `command -v ${cmd}`]).status === 0;

/**
 * Establish (once, at launcher start) whether every required control is present AND works,
 * by running a self-test through the exact sandbox. Never throws.
 */
export async function probeIsolation(enabled: boolean): Promise<Isolation> {
  if (!enabled) return { available: false, reason: "disabled" };
  if (process.platform !== "linux") return { available: false, reason: "not-linux" };
  if (!has("systemd-run") || !has("systemctl")) return { available: false, reason: "no-systemd-run" };
  const state = run("systemctl", ["--user", "is-system-running"]).stdout.trim();
  if (!["running", "degraded"].includes(state)) return { available: false, reason: "no-user-manager" };
  const uid = process.getuid?.() ?? -1;
  const ctl = `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/cgroup.subtree_control`;
  const controllers = existsSync(ctl) ? readFileSync(ctl, "utf8").trim().split(/\s+/) : [];
  if (!["cpu", "memory", "pids"].every((c) => controllers.includes(c))) return { available: false, reason: "no-cgroup-delegation" };
  if (!has("bwrap")) return { available: false, reason: "no-bwrap" };
  let closure: string[];
  try {
    const node = execFileSync("readlink", ["-f", process.execPath], { encoding: "utf8" }).trim();
    if (!node.startsWith("/nix/store/")) return { available: false, reason: "no-runtime-closure" };
    closure = execFileSync("nix-store", ["--query", "--requisites", node], { encoding: "utf8", timeout: 20_000 }).trim().split("\n").filter((p) => /^\/nix\/store\/[a-z0-9]{32}-[^/]+$/.test(p));
    if (closure.length === 0) return { available: false, reason: "no-runtime-closure" };
  } catch {
    return { available: false, reason: "no-runtime-closure" };
  }
  if (!existsSync(CHILD_FILE) || !existsSync(`${CHILD_FILE}.sha256`)) return { available: false, reason: "no-child-bundle" };
  const childDigest = createHash("sha256").update(readFileSync(CHILD_FILE)).digest("hex");
  if (readFileSync(`${CHILD_FILE}.sha256`, "utf8").trim() !== childDigest) return { available: false, reason: "child-digest-mismatch" };
  // A real listener on the HOST loopback: the sandbox must not be able to reach it (bwrap gives the
  // sandbox its own, empty loopback). The kernel completes TCP handshakes even while this event
  // loop is blocked in spawnSync, so a shared network namespace WOULD connect.
  const listener = createServer((c) => c.destroy());
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const hostPort = (listener.address() as AddressInfo).port;
  try {
    return selfTest(closure, childDigest, hostPort);
  } finally {
    listener.close();
  }
}

function selfTest(closure: string[], childDigest: string, hostPort: number): Isolation {
  // Self-test THROUGH the real sandbox, each layer on its own so neither masks the other.
  // 1. Kernel layer (Node's permission model OFF): empty environment, host paths absent from the
  //    mount namespace, no network interface, no shell to execute, child file readable.
  const kernel = [
    "const fs=require('fs'),net=require('net');const fail=(m)=>{process.stdout.write('FAIL '+m);process.exit(3)};",
    // bwrap itself sets PWD=/tmp (from --chdir); nothing else may be present.
    "if(Object.keys(process.env).some((k)=>k!=='PWD')||(process.env.PWD!==undefined&&process.env.PWD!=='/tmp'))fail('env');",
    "for(const p of ['/home','/mnt','/etc','/root','/var','/run','/usr','/bin','/srv','/opt'])if(fs.existsSync(p))fail('fs '+p);",
    "fs.readFileSync('/app/import-child.mjs');",
    "if(require('child_process').spawnSync('/bin/sh',['-c','true']).error?.code!=='ENOENT')fail('shell');",
    `const s=net.connect({host:'127.0.0.1',port:${hostPort}});s.on('connect',()=>fail('host loopback reachable'));`,
    "s.on('error',(e)=>{if(e.code!=='ECONNREFUSED'&&e.code!=='ENETUNREACH')fail('loopback '+e.code);",
    "const x=net.connect({host:'1.1.1.1',port:443});x.on('connect',()=>fail('internet reachable'));",
    "x.on('error',(e)=>{if(e.code!=='ENETUNREACH')fail('internet '+e.code);process.stdout.write('OK');process.exit(0)})});",
  ].join("");
  // 2. Node layer (permission model ON, as the child runs): no process creation, no file writes.
  const node = [
    "const fs=require('fs');const fail=(m)=>{process.stdout.write('FAIL '+m);process.exit(3)};",
    "try{require('child_process').spawnSync('/bin/sh');fail('spawn')}catch(e){if(e.code!=='ERR_ACCESS_DENIED')fail('spawn '+e.code)}",
    "try{fs.writeFileSync('/tmp/x','x');fail('write')}catch(e){if(e.code!=='ERR_ACCESS_DENIED')fail('write '+e.code)}",
    "fs.readFileSync('/app/import-child.mjs');process.stdout.write('OK');",
  ].join("");
  for (const [code, permission] of [[kernel, false], [node, true]] as const) {
    const r = spawnSync("systemd-run", [...scopeArgs(`owimport-selftest-${randomBytes(6).toString("hex")}`), ...sandboxArgs(closure, ["-e", code], { permission, evalAllowed: true })], { encoding: "utf8", timeout: 20_000, env: hostEnv() });
    if (r.status !== 0 || r.stdout.trim() !== "OK") {
      // Only the self-test's own fixed "FAIL <check>" words are kept (never other output).
      const m = /^FAIL ([a-z/ _A-Z-]{1,40})$/.exec(r.stdout.trim());
      return { available: false, reason: "self-test-failed", detail: `${permission ? "node" : "kernel"} layer: ${m ? m[1] : `exit ${r.status ?? r.signal}`}` };
    }
  }
  return { available: true, closure, childDigest };
}

const hostEnv = () => ({ PATH: process.env["PATH"] ?? "/usr/bin:/bin", XDG_RUNTIME_DIR: process.env["XDG_RUNTIME_DIR"] ?? "", DBUS_SESSION_BUS_ADDRESS: process.env["DBUS_SESSION_BUS_ADDRESS"] ?? "" });

type Limits = { deadlineMs: number; memoryMb: number; heapMb: number; tasksMax: number; cpuQuotaPercent: number };
function scopeArgs(unit: string, L: Limits = IMPORT_LIMITS_HOST): string[] {
  return ["--user", "--scope", "--quiet", "--collect", `--unit=${unit}`,
    // OOMPolicy=kill: on a cgroup out-of-memory event systemd SIGKILLs the whole scope (its default,
    // "stop", sends SIGTERM, indistinguishable from other stops). The host never sends an
    // unrequested SIGKILL itself, so SIGKILL/137 without a host kill means "out of memory".
    "-p", `MemoryMax=${L.memoryMb}M`, "-p", "MemorySwapMax=0", "-p", "OOMPolicy=kill", "-p", `TasksMax=${L.tasksMax}`, "-p", `CPUQuota=${L.cpuQuotaPercent}%`, "--"];
}
function sandboxArgs(closure: readonly string[], nodeArgs: string[], o: { permission: boolean; evalAllowed: boolean; childFile?: string; heapMb?: number } = { permission: true, evalAllowed: false }): string[] {
  const childFile = o.childFile ?? CHILD_FILE;
  const binds = closure.flatMap((p) => ["--ro-bind", p, p]);
  const node = execFileSync("readlink", ["-f", process.execPath], { encoding: "utf8" }).trim();
  return [
    "bwrap", "--unshare-all", "--die-with-parent", "--new-session", "--clearenv", "--cap-drop", "ALL",
    ...binds, "--ro-bind", path.dirname(childFile), "/app", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--chdir", "/tmp", "--",
    node, ...(o.permission ? ["--permission", `--allow-fs-read=/app/${path.basename(childFile)}`] : []), `--max-old-space-size=${o.heapMb ?? IMPORT_LIMITS_HOST.heapMb}`,
    // No --disable-proto=throw: a bundled dependency on the Tailwind path touches __proto__ and the
    // real Stitch archives then fail (IMP-0L measurement). The importer itself refuses
    // __proto__/prototype/constructor keys in all parsed data (model.ts blockedKey).
    ...(o.evalAllowed ? [] : ["--disallow-code-generation-from-strings"]), ...nodeArgs,
  ];
}

export interface FileBytes { path: string; bytes: Uint8Array }
export type HostOutcome =
  | { ok: true; op: "inspect"; header: InspectResponseHeader }
  | { ok: true; op: "convert"; header: ConvertResponseHeader; backup: Uint8Array }
  | { ok: true; op: "optimise"; header: OptimiseResponseHeader; original: Uint8Array; candidate: Uint8Array }
  | { ok: false; error: AppError };

const operationOf = (op: ImportOp): Operation => (op === "inspect" ? "import.inspect" : op === "convert" ? "import.convert" : "import.optimise");
const digestOf = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/**
 * Independent launcher check of an optimise reply (the child already self-checked): binding,
 * digests of BOTH images, strict container facts equal to the report, native sniff of the
 * proposal (≤ 1 MiB, one frame, same type and size). The host does not decode pixels; pixel
 * equality is the isolated child's measurement and is labelled as such.
 */
export function validateOptimiseReply(header: OptimiseResponseHeader, original: Uint8Array, candidate: Uint8Array): boolean {
  if (header.state !== "ready") return original.length === 0 && candidate.length === 0;
  const p = header.proposal;
  try {
    if (digestOf(original) !== header.originalSha256 || digestOf(candidate) !== p.sha256) return false;
    if (candidate.length > OPT.assetBytes || candidate.length > IMAGE_LIMITS.maxBytes) return false;
    const a = inspectRaster(Buffer.from(original));
    const c = inspectRaster(Buffer.from(candidate), OPT.assetBytes);
    const sniff = sniffImage(candidate);
    if (!sniff.ok || sniff.info.frames !== 1 || sniff.info.mime !== `image/${p.proposed.format}` || sniff.info.width !== p.proposed.width || sniff.info.height !== p.proposed.height) return false;
    if (c.format !== p.proposed.format || c.width !== p.proposed.width || c.height !== p.proposed.height || c.metadata || c.colourProfile) return false;
    return a.format === p.original.format && a.width === p.original.width && a.height === p.original.height && a.metadata === p.original.metadata && a.colourProfile === p.original.colourProfile;
  } catch {
    return false;
  }
}

/** One import at a time per launcher. */
let active: { attempt: string; kill: () => void } | null = null;

export function cancelImport(attempt: string): boolean {
  if (active === null || active.attempt !== attempt) return false;
  active.kill();
  return true;
}
export function cancelAnyImport(): void {
  active?.kill();
}

export async function runImport(iso: Isolation, op: ImportOp, attempt: string, source: string | null, files: FileBytes[], deadlineMs: number = IMPORT_LIMITS_HOST.deadlineMs, optimise?: OptimiseFields): Promise<HostOutcome> {
  const operation = operationOf(op);
  if (!iso.available) return { ok: false, error: appError("IMPORT_UNAVAILABLE", { operation }) };
  // The bundled child must still be the one that passed the startup self-test.
  let digest = "";
  try {
    digest = createHash("sha256").update(readFileSync(CHILD_FILE)).digest("hex");
  } catch {
    digest = "";
  }
  if (digest !== iso.childDigest) return { ok: false, error: appError("IMPORT_UNAVAILABLE", { operation }) };
  return runChild(iso, CHILD_FILE, op, attempt, source, files, { ...IMPORT_LIMITS_HOST, deadlineMs }, optimise);
}

/**
 * @internal The isolated run itself. Production calls it only through runImport() with the
 * verified bundled child and the fixed limits; tests call it with hostile children. Not reachable
 * from any launcher endpoint.
 */
export async function runChild(iso: Isolation, childFile: string, op: ImportOp, attempt: string, source: string | null, files: FileBytes[], L: Limits & { permission?: boolean }, optimise?: OptimiseFields): Promise<HostOutcome> {
  const operation = operationOf(op);
  const deadlineMs = L.deadlineMs;
  if (!iso.available) return { ok: false, error: appError("IMPORT_UNAVAILABLE", { operation }) };
  if (!ATTEMPT_PATTERN.test(attempt) || (op === "inspect") !== (source === null) || (op === "optimise") !== (optimise !== undefined)) return { ok: false, error: appError("INVALID_INPUT", { operation }) };
  if (!checkInputSizes(files.map((f) => ({ path: f.path, size: f.bytes.length })))) return { ok: false, error: appError("OVERSIZED", { operation }) };
  if (active !== null) return { ok: false, error: appError("IMPORT_BUSY", { operation }) };
  const unit = `owimport-${randomBytes(9).toString("hex")}.scope`;
  const child = spawn("systemd-run", [...scopeArgs(unit, L), ...sandboxArgs(iso.closure, [`/app/${path.basename(childFile)}`], { permission: L.permission ?? true, evalAllowed: false, childFile, heapMb: L.heapMb })], { stdio: ["pipe", "pipe", "pipe"], env: hostEnv() });
  let why: "cancelled" | "deadline" | "protocol" | null = null;
  const kill = (reason: NonNullable<typeof why>) => {
    why ??= reason;
    spawnSync("systemctl", ["--user", "kill", "--signal=SIGKILL", unit], { timeout: 5_000 }); // every descendant
    child.kill("SIGKILL");
  };
  active = { attempt, kill: () => kill("cancelled") };
  const timer = setTimeout(() => kill("deadline"), deadlineMs);
  const out: Buffer[] = [];
  let outBytes = 0;
  const cap = 4 + IMPORT_PROTOCOL.maxHeaderBytes + IMPORT_PROTOCOL.maxBackupBytes;
  child.stdout.on("data", (c: Buffer) => {
    outBytes += c.length;
    if (outBytes > cap) kill("protocol");
    else out.push(c);
  });
  // stderr is never logged or returned (it may contain source text); only V8's fixed
  // heap-exhaustion marker is looked for in a bounded prefix.
  let errHead = "";
  child.stderr.on("data", (c: Buffer) => {
    if (errHead.length < 4096) errHead += c.toString("utf8").slice(0, 4096 - errHead.length);
  });
  child.stdin.on("error", () => undefined);
  const total = files.reduce((n, f) => n + f.bytes.length, 0);
  const payload = new Uint8Array(total);
  let at = 0;
  for (const f of files) (payload.set(f.bytes, at), (at += f.bytes.length));
  const fields = optimise === undefined ? {} : { resourceId: optimise.resourceId, originalSha256: optimise.originalSha256, mode: optimise.mode, maxSide: optimise.maxSide, quality: optimise.quality };
  child.stdin.end(frame({ v: IMPORT_PROTOCOL.version, op, attempt, source, files: files.map((f) => ({ path: f.path, size: f.bytes.length })), ...fields }, payload));
  const exit = await new Promise<string>((resolve) => child.on("close", (code, sig) => resolve(sig ?? `exit ${code}`)));
  clearTimeout(timer);
  spawnSync("systemctl", ["--user", "kill", "--signal=SIGKILL", unit], { timeout: 5_000 });
  spawnSync("systemctl", ["--user", "reset-failed", unit], { timeout: 5_000 });
  active = null;
  if (why === "cancelled") return { ok: false, error: appError("IMPORT_CANCELLED", { operation }) };
  if (why === "deadline") return { ok: false, error: appError("IMPORT_DEADLINE", { operation }) };
  if (why === "protocol") return { ok: false, error: appError("IMPORT_FAILED", { operation }) };
  // Only the host sends SIGKILL in this design; an unrequested one is the kernel's cgroup OOM kill.
  // Inside bubblewrap the killed process is Node, and bwrap then exits with 128+signal
  // (137 = SIGKILL, 134 = SIGABRT for V8's fatal heap-exhaustion abort).
  const killed = exit === "SIGKILL" || exit === "exit 137";
  const aborted = exit === "SIGABRT" || exit === "exit 134";
  if (killed || (aborted && /heap out of memory|Reached heap limit/i.test(errHead))) return { ok: false, error: appError("IMPORT_MEMORY", { operation }) };
  if (exit !== "exit 0") return { ok: false, error: appError("IMPORT_FAILED", { operation }) };
  if (op === "optimise") {
    const f = unframe(new Uint8Array(Buffer.concat(out)), IMPORT_PROTOCOL.maxOptimiseBytes);
    const h = f && checkOptimiseResponse(f.header, { attempt, ...optimise! }, f.payload.length);
    if (!f || !h || h.state === "failed") return { ok: false, error: appError("IMPORT_FAILED", { operation }) };
    const original = f.payload.slice(0, h.originalBytes);
    const candidate = f.payload.slice(h.originalBytes, h.originalBytes + h.candidateBytes);
    if (!validateOptimiseReply(h, original, candidate)) return { ok: false, error: appError("IMPORT_FAILED", { operation }) };
    return { ok: true, op: "optimise", header: h, original, candidate };
  }
  const f = unframe(new Uint8Array(Buffer.concat(out)), IMPORT_PROTOCOL.maxBackupBytes);
  const h = f && checkResponse(f.header, { attempt, op, ...(source === null ? {} : { source }) }, f.payload.length);
  if (!f || !h) return { ok: false, error: appError("IMPORT_FAILED", { operation }) };
  if (h.state === "failed") return { ok: false, error: appError("IMPORT_FAILED", { operation }) };
  if (h.op === "inspect") return { ok: true, op: "inspect", header: h };
  if (h.state === "ready") {
    // Independent validation with the product's strict backup reader (structure, project, images).
    const rb = await readBackup(f.payload);
    if (!rb.ok) return { ok: false, error: appError("IMPORT_FAILED", { operation }) };
    // IMP-1B: every image record must match the candidate that was just independently re-read.
    if (h.review === null || !checkImageReferences(h.unresolvedImages, rb.content.project.data, h.review.placeholders)) return { ok: false, error: appError("IMPORT_FAILED", { operation }) };
  }
  return { ok: true, op: "convert", header: h, backup: f.payload.slice() };
}
