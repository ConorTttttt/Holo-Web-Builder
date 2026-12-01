/**
 * Remove disposable test-conductor data (class C, docs/test-data-retention.md §2):
 * `.dev/r/<id>/c` and `.dev/t/<id>/c` holding synthetic keys and databases.
 *
 * Every rule of §2 is enforced here:
 *  1. the resolved real path is exactly <repo>/.dev/{r,t}/<id>/c; no symbolic link in it;
 *  2. no process has it in its command line, working directory or open files;
 *  3. only directories CREATED BEFORE --created-before (the owner's approved scope);
 *  4. conductor.log + conductor-config.yaml are copied to --evidence-dir with an inventory;
 *  5. it looks like a conductor directory; anything else is reported, not removed.
 * --expect-count N refuses to remove anything unless exactly N directories qualify.
 *
 * Usage:
 *   node scripts/clean-test-runs.ts --created-before <ISO time> --expect-count <N> \
 *        --evidence-dir .dev/logs/cleanup-<milestone> [--dry-run]
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const argv = process.argv.slice(2);
const arg = (n: string): string | undefined => {
  const i = argv.indexOf(`--${n}`);
  return i === -1 ? undefined : argv[i + 1];
};
const dry = argv.includes("--dry-run");
const before = Date.parse(arg("created-before") ?? "");
const expect = Number(arg("expect-count") ?? "NaN");
const evidenceArg = arg("evidence-dir");
if (!Number.isFinite(before) || !Number.isSafeInteger(expect) || evidenceArg === undefined) {
  console.error("usage: clean-test-runs.ts --created-before <ISO> --expect-count <N> --evidence-dir .dev/logs/cleanup-<m> [--dry-run]");
  process.exit(2);
}
const evidenceDir = path.resolve(ROOT, evidenceArg);
if (!evidenceDir.startsWith(path.join(ROOT, ".dev", "logs") + path.sep)) {
  console.error("--evidence-dir must be under .dev/logs/");
  process.exit(2);
}

/** Rule 2: any process referencing the directory (cmdline, cwd, open files). */
function inUse(dir: string): boolean {
  for (const pid of readdirSync("/proc").filter((p) => /^\d+$/.test(p))) {
    try {
      if (readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(dir)) return true;
      if (readlinkSync(`/proc/${pid}/cwd`).startsWith(dir)) return true;
      for (const fd of readdirSync(`/proc/${pid}/fd`)) {
        try {
          if (readlinkSync(`/proc/${pid}/fd/${fd}`).startsWith(dir)) return true;
        } catch {
          /* fd closed */
        }
      }
    } catch {
      /* not ours to inspect, or vanished */
    }
  }
  return false;
}

/** Rule 1: no symbolic link anywhere inside; returns the size in bytes, or -1. */
function walk(p: string): number {
  const st = lstatSync(p);
  if (st.isSymbolicLink()) return -1;
  if (!st.isDirectory()) return st.size;
  let n = 0;
  for (const f of readdirSync(p)) {
    const s = walk(path.join(p, f));
    if (s < 0) return -1;
    n += s;
  }
  return n;
}

/**
 * Rule 5's "known synthetic transition fixture": EXACTLY what ui/tests/e2e/transition.spec.ts
 * writes (a placeholder file with its fixed synthetic text, plus an empty `ks` for the M2 case).
 */
function isTransitionFixture(c: string, names: string[]): boolean {
  const file = (n: string, text: string): boolean => lstatSync(path.join(c, n)).isFile() && readFileSync(path.join(c, n), "utf8") === text;
  const sorted = [...names].sort().join(",");
  if (sorted === "conductor-data-placeholder.sqlite3") return file("conductor-data-placeholder.sqlite3", "previous milestone data (synthetic)\n");
  if (sorted === "authored.sqlite3,ks") {
    return file("authored.sqlite3", "milestone 2 conductor database (synthetic)\n") && lstatSync(path.join(c, "ks")).isDirectory() && readdirSync(path.join(c, "ks")).length === 0;
  }
  return false;
}

/** Birth time (statx) when available, else the oldest of ctime/mtime. */
function created(p: string): number {
  const st = statSync(p, { bigint: false });
  return st.birthtimeMs > 0 ? st.birthtimeMs : Math.min(st.ctimeMs, st.mtimeMs);
}

interface Candidate {
  rel: string;
  abs: string;
  bytes: number;
  createdAt: number;
}
const qualifying: Candidate[] = [];
const reported: string[] = [];
for (const kind of ["r", "t"]) {
  const parent = path.join(ROOT, ".dev", kind);
  if (!existsSync(parent)) continue;
  for (const id of readdirSync(parent)) {
    const c = path.join(parent, id, "c");
    if (!existsSync(c)) continue;
    const rel = path.relative(ROOT, c);
    if (lstatSync(path.join(parent, id)).isSymbolicLink() || lstatSync(c).isSymbolicLink() || realpathSync(c) !== c) {
      reported.push(`${rel}: symbolic link in path (not removed)`);
      continue;
    }
    const createdAt = created(c);
    if (createdAt >= before) continue; // outside the approved scope (rule 3)
    const names = readdirSync(c);
    const looksLikeConductor = names.includes("conductor-config.yaml") && (names.includes("databases") || names.includes("ks"));
    if (!looksLikeConductor && !isTransitionFixture(c, names)) {
      reported.push(`${rel}: does not look like a test conductor (not removed): ${names.slice(0, 8).join(",")}`);
      continue;
    }
    if (inUse(c)) {
      reported.push(`${rel}: in use by a process (not removed)`);
      continue;
    }
    const bytes = walk(c);
    if (bytes < 0) {
      reported.push(`${rel}: contains a symbolic link (not removed)`);
      continue;
    }
    qualifying.push({ rel, abs: c, bytes, createdAt });
  }
}
const total = qualifying.reduce((n, q) => n + q.bytes, 0);
for (const r of reported) console.log(`REPORT ${r}`);
console.log(`${qualifying.length} directories qualify (${(total / 1e6).toFixed(0)} MB); expected ${expect}`);
if (qualifying.length !== expect) {
  console.error("count differs from the approved scope: nothing removed");
  process.exit(1);
}
if (dry) process.exit(0);

mkdirSync(path.join(evidenceDir, "conductor-logs"), { recursive: true });
writeFileSync(
  path.join(evidenceDir, `approved-${expect}-inventory.tsv`),
  "path\tbytes\tcreated_utc\n" + qualifying.map((q) => `${q.rel}\t${q.bytes}\t${new Date(q.createdAt).toISOString()}`).join("\n") + "\n",
);
for (const q of qualifying) {
  const tag = q.rel.replace(/[/.]/g, "_");
  for (const f of ["conductor.log", "conductor-config.yaml"]) {
    const src = path.join(q.abs, f);
    if (existsSync(src) && lstatSync(src).isFile()) copyFileSync(src, path.join(evidenceDir, "conductor-logs", `${tag}__${f}`));
  }
}
for (const q of qualifying) rmSync(q.abs, { recursive: true, force: true });
const left = qualifying.filter((q) => existsSync(q.abs)).length;
writeFileSync(path.join(evidenceDir, "done-at.txt"), `${new Date().toISOString()} removed ${qualifying.length - left} of ${expect} (${(total / 1e6).toFixed(0)} MB); ${left} left\n`);
console.log(`removed ${qualifying.length - left} directories (${(total / 1e6).toFixed(0)} MB); evidence in ${path.relative(ROOT, evidenceDir)}`);
process.exit(left === 0 ? 0 : 1);
