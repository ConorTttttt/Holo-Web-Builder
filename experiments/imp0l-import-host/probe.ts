/**
 * IMP-0L research prototype: exercise host.ts with the real importer and with hostile children.
 * Usage (inside the pinned flake): node experiments/imp0l-import-host/probe.ts <tmp-dir> [archive.zip document]
 * Prints one JSON report. Writes nothing except a fresh, then removed, empty cwd per run.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { writeZip } from "../../shared/zip.ts";
import { runImport, type HostOptions } from "./host.ts";

const [tmpRoot, archive, document] = process.argv.slice(2);
if (!tmpRoot) throw new Error("usage: probe.ts <tmp-dir> [archive.zip document]");
const R = path.resolve(import.meta.dirname, "../../ui/tests/fixtures");
const synthetic = [{ path: "synthetic.zip", bytes: writeZip([["index.html", "importing/site.html"], ["styles/site.css", "importing/site.css"], ["media/local.png", "images/landscape.png"]].map(([p, f]) => ({ path: p!, data: new Uint8Array(readFileSync(path.join(R, f!))) }))) }];
const hostile = path.join(import.meta.dirname, "hostile.ts");
const report: Record<string, unknown> = { node: process.version };
const summarise = (r: Awaited<ReturnType<typeof runImport>>) => ({
  state: r.state, ...r.m,
  peakMiB: r.m.peakMemoryBytes === null ? null : Math.round(r.m.peakMemoryBytes / 1048576),
  ...("diagnostics" in r ? { diagnostics: r.diagnostics.length, probe: r.diagnostics.filter((d) => d.code === "PROBE").map((d) => `${d.feature}: ${d.reason}`) } : {}),
  ...(r.state === "ready" ? { backupBytes: r.backup.length } : {}),
});
const run = async (name: string, files: typeof synthetic, source: string | null, o: Partial<HostOptions> = {}) => {
  report[name] = summarise(await runImport(files, source, { tmpRoot, ...o }));
  console.error(name, JSON.stringify(report[name]).slice(0, 300));
};
const fake = (mode: string) => [{ path: `${mode}.html`, bytes: new TextEncoder().encode("<p>x</p>") }];

await run("synthetic-ok", synthetic, "index.html");
await run("synthetic-ok-again", synthetic, "index.html");
if (archive && document) await run("private-archive", [{ path: path.basename(archive), bytes: new Uint8Array(readFileSync(archive)) }], document);
await run("input-over-budget", [{ path: "big.html", bytes: new Uint8Array(3 << 20) }], null);
await run("escape-attempts", fake("escape"), "escape.html", { childPath: hostile });
await run("deadline-spin", fake("spin"), "spin.html", { childPath: hostile, deadlineMs: 2_000 });
await run("memory-buffers", fake("alloc"), "alloc.html", { childPath: hostile, memoryMb: 256, deadlineMs: 20_000 });
await run("memory-js-heap", fake("heap"), "heap.html", { childPath: hostile, memoryMb: 512, heapMb: 128, deadlineMs: 20_000 });
await run("stdout-flood", fake("flood"), "flood.html", { childPath: hostile, deadlineMs: 20_000 });
await run("garbage-frame", fake("garbage"), "garbage.html", { childPath: hostile });
await run("stale-attempt", fake("stale"), "stale.html", { childPath: hostile });
await run("smuggled-fields", fake("smuggle"), "smuggle.html", { childPath: hostile });
await run("fake-backup", fake("fake-backup"), "fake-backup.html", { childPath: hostile });
await run("abort", fake("crash"), "crash.html", { childPath: hostile });
{
  // Grandchildren (detached, re-parented, disowned) must die with the scope on deadline.
  const { execFileSync } = await import("node:child_process");
  await run("descendants-deadline", fake("descendants"), "descendants.html", { childPath: hostile, nodePermission: false, deadlineMs: 2_000 });
  await new Promise((r) => setTimeout(r, 500));
  let left = "";
  try { left = execFileSync("pgrep", ["-af", "sleep 600[123]"], { encoding: "utf8" }); } catch { left = ""; }
  report["descendants-left-after-kill"] = left.trim() === "" ? 0 : left.trim().split("\n").length;
}
{
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 500);
  await run("cancel-during-run", fake("spin"), "spin.html", { childPath: hostile, signal: ac.signal, deadlineMs: 20_000 });
}
{
  const first = runImport(fake("spin"), "spin.html", { tmpRoot, childPath: hostile, deadlineMs: 1_500 });
  report["concurrent-second-request"] = summarise(await runImport(synthetic, "index.html", { tmpRoot }));
  report["concurrent-first-request"] = summarise(await first);
}
console.log(JSON.stringify(report, null, 2));
