/**
 * Scan preserved artifacts (logs, reports, test outputs, documentation, source) for the
 * SHAPE of sensitive material: admin state dumps, capability-secret values, signing-key
 * fields, launch tokens, app tokens (docs/security/diagnostic-data.md).
 *
 * Usage: node scripts/scan-artifacts.ts [paths...]   (default: the project's artifacts)
 * Prints only categories, counts and file paths; never matched text. Exit 1 on findings.
 * Conductor databases and keystores (encrypted, expected to hold keys) are skipped.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { scanPaths } from "./lib/artifact-scan.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT = [".dev/logs", ".dev/t", ".dev/r", ".dev/playwright", ".dev/advisory-candidate", "docs", "experiments", "scripts", "shared", "ui/src", "ui/tests"];
const roots = (process.argv.length > 2 ? process.argv.slice(2) : DEFAULT).map((p) => path.resolve(ROOT, p)).filter((p) => existsSync(p));
const findings = scanPaths(roots);
for (const f of findings) console.log(`FINDING ${f.category} x${f.count} ${path.relative(ROOT, f.where)}`);
console.log(`scanned ${roots.length} root(s); ${findings.length} finding(s)`);
process.exit(findings.length === 0 ? 0 : 1);
