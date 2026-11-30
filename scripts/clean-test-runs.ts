/**
 * Remove disposable test-conductor data (databases and Lair keystores holding
 * synthetic agent keys) from .dev/r/<run>/c and .dev/t/<run>/c. Run reports and
 * logs are kept as evidence. The persistent development conductor in
 * .dev/launcher is never touched. Refuses to run while any project-owned
 * conductor from those directories is still running.
 *
 * Usage: node scripts/clean-test-runs.ts [--dry-run]
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const dry = process.argv.includes("--dry-run");

function running(dir: string): boolean {
  for (const pid of readdirSync("/proc").filter((p) => /^\d+$/.test(p))) {
    try {
      if (readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(dir)) return true;
    } catch {
      /* process vanished */
    }
  }
  return false;
}

function sizeOf(p: string): number {
  const st = statSync(p);
  if (!st.isDirectory()) return st.size;
  return readdirSync(p).reduce((n, f) => n + sizeOf(path.join(p, f)), 0);
}

let removed = 0;
let bytes = 0;
for (const parent of ["r", "t"].map((d) => path.join(ROOT, ".dev", d))) {
  if (!existsSync(parent)) continue;
  for (const run of readdirSync(parent)) {
    const c = path.join(parent, run, "c");
    if (!existsSync(c)) continue;
    if (running(c)) {
      console.log(`skip ${path.relative(ROOT, c)} (a conductor is still running from it)`);
      continue;
    }
    bytes += sizeOf(c);
    removed++;
    if (!dry) rmSync(c, { recursive: true, force: true });
  }
}
console.log(`${dry ? "would remove" : "removed"} ${removed} disposable conductor data dirs (${(bytes / 1e6).toFixed(0)} MB); reports and logs kept`);
