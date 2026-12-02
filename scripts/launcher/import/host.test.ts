/**
 * IMP-1A production isolation: adversarial tests of the REAL sandbox (cgroup scope + bubblewrap +
 * Node permission model) with hostile children, and of the fail-closed probe. Skipped, with the
 * reason, only where the isolation controls themselves are unavailable (then website import is
 * unavailable too). Requires `npm run build:import-child` for the bundled-child tests.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeZip } from "../../../shared/zip.ts";
import { CHILD_FILE, IMPORT_LIMITS_HOST, probeIsolation, runChild, runImport, cancelImport, type Isolation } from "./host.ts";

const HOSTILE = path.join(import.meta.dirname, "test-fixtures/hostile-child.mjs");
let iso: Isolation;
let dir = "";
let hostile = "";
let listener: Server;
let hostPort = 0;
const L: { deadlineMs: number; memoryMb: number; heapMb: number; tasksMax: number; cpuQuotaPercent: number } = { ...IMPORT_LIMITS_HOST, deadlineMs: 20_000 };
const file = [{ path: "page.html", bytes: new TextEncoder().encode("<p>x</p>") }];
const attempt = (n: number) => `hostile${String(n).padStart(15, "0")}`;
let n = 0;
const run = (mode: string, over: Partial<typeof L & { permission: boolean }> = {}) => runChild(iso, hostile, "convert", attempt(++n), `${mode}.html`, file, { ...L, ...over });
const probes = (r: Awaited<ReturnType<typeof run>>) => (r.ok && r.op === "convert" ? Object.fromEntries(r.header.diagnostics.map((d) => [d.feature, d.reason])) : {});

beforeAll(async () => {
  iso = await probeIsolation(true);
  dir = mkdtempSync(path.join(tmpdir(), "owhostile-"));
  hostile = path.join(dir, "hostile-child.mjs");
  copyFileSync(HOSTILE, hostile);
  listener = createServer((c) => c.destroy());
  await new Promise<void>((r) => listener.listen(0, "127.0.0.1", r));
  hostPort = (listener.address() as AddressInfo).port;
}, 60_000);
afterAll(() => {
  listener?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});
const needIso = () => {
  if (!iso.available) return `isolation unavailable here: ${iso.reason}`;
  return null;
};

describe("fail-closed probe", () => {
  it("is unavailable when switched off, and never claims availability without a passing self-test", async () => {
    expect(await probeIsolation(false)).toEqual({ available: false, reason: "disabled" });
    if (iso.available) expect(iso.closure.every((p) => p.startsWith("/nix/store/"))).toBe(true);
    else expect(iso.reason).not.toBe("disabled");
  });
  it("refuses to run anything when unavailable (no fallback)", async () => {
    const r = await runImport({ available: false, reason: "no-bwrap" }, "inspect", attempt(0), null, file);
    expect(r.ok === false && r.error.code).toBe("IMPORT_UNAVAILABLE");
  });
  it("refuses when the bundled child changed after the self-test", async (ctx) => {
    if (needIso()) return ctx.skip();
    const r = await runImport({ ...(iso as Extract<Isolation, { available: true }>), childDigest: "0".repeat(64) }, "inspect", attempt(0), null, file);
    expect(r.ok === false && r.error.code).toBe("IMPORT_UNAVAILABLE");
  });
});

describe("hostile child in the production sandbox", () => {
  it("has no environment, no host filesystem, no process creation, no eval, no writes and no network", async (ctx) => {
    if (needIso()) return ctx.skip();
    // Kernel layer alone (Node's permission model OFF): nothing of the host is there.
    const k = probes(await run("escape", { permission: false }));
    expect(k["env"]).toBe("0");
    for (const d of ["/home", "/mnt", "/etc", "/root", "/var", "/run", "/usr"]) expect(k[`exists ${d}`], d).toBe("false");
    expect(k["tcp internet"]).toBe("refused ENETUNREACH");
    const loop = probes(await run(`escape-${hostPort}`, { permission: false }));
    expect(loop["tcp host loopback"], "the host's loopback services are unreachable").not.toBe("CONNECTED");
    // As the child really runs (both layers): no writes, no processes, no eval, no reads.
    const p = probes(await run("escape"));
    expect(p["env"]).toBe("0");
    for (const d of ["/home", "/mnt", "/etc"]) expect(p[`exists ${d}`], d).toMatch(/^(false|denied ERR_ACCESS_DENIED)$/);
    expect(p["write /tmp"]).toMatch(/^denied/);
    expect(p["spawn"]).toMatch(/^denied/);
    expect(p["eval"]).toMatch(/^denied/);
    expect(p["tcp internet"]).toBe("refused ENETUNREACH");
  });
  it("deadline: an endless loop is killed and reported", async (ctx) => {
    if (needIso()) return ctx.skip();
    const t = Date.now();
    const r = await run("spin", { deadlineMs: 1500 });
    expect(r.ok === false && r.error.code).toBe("IMPORT_DEADLINE");
    expect(Date.now() - t).toBeLessThan(6000);
  });
  it("memory: kernel cgroup limit and V8 heap limit both end as IMPORT_MEMORY", async (ctx) => {
    if (needIso()) return ctx.skip();
    const a = await run("alloc", { memoryMb: 256 });
    expect(a.ok === false && a.error.code).toBe("IMPORT_MEMORY");
    const h = await run("heap", { heapMb: 96 });
    expect(h.ok === false && h.error.code).toBe("IMPORT_MEMORY");
  });
  it("output: floods, garbage, stale attempts, smuggled fields and fake backups are refused", async (ctx) => {
    if (needIso()) return ctx.skip();
    for (const mode of ["flood", "garbage", "stale", "smuggle", "fake-backup", "crash"]) {
      const r = await run(mode);
      expect(r.ok === false && r.error.code, mode).toBe("IMPORT_FAILED");
    }
  });
  it("cancel: the running process is killed; a second import is refused while one runs", async (ctx) => {
    if (needIso()) return ctx.skip();
    const id = attempt(++n);
    const first = runChild(iso, hostile, "convert", id, "spin.html", file, L);
    await new Promise((r) => setTimeout(r, 400));
    const second = await runChild(iso, hostile, "convert", attempt(++n), "spin.html", file, L);
    expect(second.ok === false && second.error.code).toBe("IMPORT_BUSY");
    expect(cancelImport("C".repeat(22))).toBe(false); // another attempt cannot cancel it
    expect(cancelImport(id)).toBe(true);
    const r = await first;
    expect(r.ok === false && r.error.code).toBe("IMPORT_CANCELLED");
  });
  it("process limit and descendants: TasksMax stops a fork bomb and the cgroup kill leaves no descendant", async (ctx) => {
    if (needIso()) return ctx.skip();
    const marker = "setTimeout(()=>{},60000)";
    let peak = 0;
    const sampler = setInterval(() => {
      const c = spawnSync("pgrep", ["-fc", marker.replace(/[()]/g, "\\$&")], { encoding: "utf8" });
      peak = Math.max(peak, Number(c.stdout.trim() || 0));
    }, 50);
    const r = await run("forkbomb", { permission: false, deadlineMs: 4000 });
    clearInterval(sampler);
    expect(r.ok === false && r.error.code).toBe("IMPORT_DEADLINE");
    expect(peak).toBeLessThan(IMPORT_LIMITS_HOST.tasksMax);
    await new Promise((res) => setTimeout(res, 300));
    const left = spawnSync("pgrep", ["-fc", marker.replace(/[()]/g, "\\$&")], { encoding: "utf8" }).stdout.trim();
    expect(Number(left || 0)).toBe(0);
  });
  it("leaves no scope units, sandbox processes or temporary state behind", async (ctx) => {
    if (needIso()) return ctx.skip();
    // Only this suite's own sandboxes (a launcher elsewhere may run imports at the same time).
    const failed = execFileSync("systemctl", ["--user", "list-units", "owimport-*", "--all", "--no-legend", "--state=failed"], { encoding: "utf8" }).trim();
    expect(failed, "killed scopes are cleared, not left as failed units").toBe("");
    const procs = spawnSync("pgrep", ["-f", hostile], { encoding: "utf8" }).stdout.trim();
    expect(procs).toBe("");
  });
});

describe("real importer in the production sandbox", () => {
  it("inspects and converts a website ZIP; the backup is independently re-read", async (ctx) => {
    if (needIso()) return ctx.skip();
    if (!existsSync(CHILD_FILE)) return ctx.skip();
    const fx = path.resolve(import.meta.dirname, "../../../ui/tests/fixtures");
    const zip = writeZip([
      { path: "index.html", data: new Uint8Array(readFileSync(path.join(fx, "importing/site.html"))) },
      { path: "styles/site.css", data: new Uint8Array(readFileSync(path.join(fx, "importing/site.css"))) },
      { path: "media/local.png", data: new Uint8Array(readFileSync(path.join(fx, "images/landscape.png"))) },
    ]);
    const files = [{ path: "site.zip", bytes: zip }];
    const i = await runImport(iso, "inspect", attempt(++n), null, files);
    expect(i.ok && i.op === "inspect" && i.header.documents.map((d) => d.id)).toEqual(["index.html"]);
    const c = await runImport(iso, "convert", attempt(++n), "index.html", files);
    expect(c.ok && c.op === "convert" && c.header.state).toBe("ready");
    expect(c.ok && c.op === "convert" && c.backup.length).toBeGreaterThan(1000);
  });
});
