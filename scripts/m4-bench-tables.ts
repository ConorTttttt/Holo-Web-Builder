/**
 * Render the M4 revision benchmark results (.dev/logs/m4/bench-<label>.json) as
 * Markdown tables, so report numbers come straight from the data.
 * Usage: node scripts/m4-bench-tables.ts final-n1 final-n10 final-n40 final-long
 */
import { readFileSync } from "node:fs";
import path from "node:path";

type Lat = { n: number; p50: number; p95: number; max: number };
type Io = { queries: number; queries_with_entries: number; actions_returned: number; entries_returned: number; entry_bytes_returned: number; host_entries_loaded: number; host_entry_bytes_loaded: number; gets: number; get_entry_bytes: number };
interface Impl {
  latency_ms: Record<string, Lat>;
  io: Record<string, Io>;
  memory_kb: { rss_before: number; peak_during_measured_ops: number };
}
interface Checkpoint {
  revisions_on_chain_at_start: number;
  implementations: Record<string, Impl>;
  storage: { db_bytes: number; payload_bytes: number };
  elapsed_s: number;
}

const ROOT = path.resolve(import.meta.dirname, "..");
const rows: Array<{ label: string; c: Checkpoint }> = [];
for (const label of process.argv.slice(2)) {
  const d = JSON.parse(readFileSync(path.join(ROOT, ".dev/logs/m4", `bench-${label}.json`), "utf8")) as { checkpoints: Checkpoint[] };
  for (const c of d.checkpoints) rows.push({ label, c });
}
const ms = (v: number): string => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v.toFixed(v < 10 ? 1 : 0)} ms`);
const mb = (b: number): string => (b === 0 ? "0" : b < 1e6 ? `${(b / 1e3).toFixed(0)} KB` : `${(b / 1e6).toFixed(1)} MB`);
const N = (r: { c: Checkpoint }): number => r.c.revisions_on_chain_at_start;

const ops: Array<[string, string]> = [
  ["save_A", "Save (website being edited)"],
  ["save_C_least_recent", "Save (least recently edited website)"],
  ["load_latest_A", "Retrieve latest revision (A)"],
  ["load_latest_C", "Retrieve latest revision (C)"],
  ["list_sites", "List websites"],
  ["get_site_A", "Website summary (A; editor open)"],
  ["list_revisions_A", "Revision history (A)"],
  ["list_revisions_C", "Revision history (C)"],
  ["get_asset", "Asset resolution: one image"],
  ["open_A_with_images", "Open A: latest + all 4 images"],
  ["put_asset_duplicate", "Image upload, duplicate (dedup)"],
];

console.log("### Latency, M3 (before) → M4 (after): p50 / p95 / max\n");
console.log(`| Operation | ${rows.map((r) => `${N(r)} rev.`).join(" | ")} |`);
console.log(`|---|${rows.map(() => "---").join("|")}|`);
for (const [k, name] of ops) {
  const cell = (r: { c: Checkpoint }): string => {
    const a = r.c.implementations["m3"]?.latency_ms[k];
    const b = r.c.implementations["m4"]?.latency_ms[k];
    if (a === undefined || b === undefined) return "—";
    return `${ms(a.p50)} / ${ms(a.p95)} / ${ms(a.max)} → **${ms(b.p50)}** / ${ms(b.p95)} / ${ms(b.max)}`;
  };
  console.log(`| ${name} | ${rows.map(cell).join(" | ")} |`);
}

console.log("\n### What one operation reads from the chain (instrumented builds), M3 → M4\n");
console.log("Host loaded = entries the conductor read for queries with entries (0.7.1 loads the whole chain). Returned = entries handed to the zome by queries. Gets = targeted local reads.\n");
console.log(`| Operation | Revisions | M3: entry queries · host loaded · returned | M4: entry queries · gets (bytes) · actions scanned |`);
console.log("|---|---|---|---|");
for (const [k, name] of ops.filter(([k]) => !k.startsWith("open"))) {
  for (const r of rows) {
    const a = r.c.implementations["m3"]?.io[k];
    const b = r.c.implementations["m4"]?.io[k];
    if (a === undefined || b === undefined) continue;
    console.log(`| ${name} | ${N(r)} | ${a.queries_with_entries} · ${a.host_entries_loaded} entries, ${mb(a.host_entry_bytes_loaded)} · ${a.entries_returned} entries, ${mb(a.entry_bytes_returned)} | ${b.queries_with_entries} · ${b.gets} (${mb(b.get_entry_bytes)}) · ${b.actions_returned} |`);
  }
}

console.log("\n### Memory (process peak RSS during each implementation's measured operations) and storage\n");
console.log("| Revisions | M3 peak RSS | M4 peak RSS | DB on disk (delta) | Logical payload | Ratio |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) {
  const s = r.c.storage;
  console.log(`| ${N(r)} | ${(r.c.implementations["m3"]!.memory_kb.peak_during_measured_ops / 1024).toFixed(0)} MB | ${(r.c.implementations["m4"]!.memory_kb.peak_during_measured_ops / 1024).toFixed(0)} MB | ${mb(s.db_bytes)} | ${mb(s.payload_bytes)} | ${(s.db_bytes / s.payload_bytes).toFixed(2)}× |`);
}
