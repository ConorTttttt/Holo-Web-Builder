/**
 * Credential-structure scanner for preserved artifacts (logs, reports, test outputs,
 * committed files). It detects the SHAPE of sensitive material (admin state dumps,
 * capability-secret fields, signing-key fields, launch tokens), so it works without
 * knowing any secret value. It never returns or prints matched text: findings carry
 * only a category and a location (docs/security/diagnostic-data.md).
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export type FindingCategory =
  | "admin-state-dump"
  | "capability-secret-value"
  | "signing-key-field"
  | "launch-token"
  | "app-auth-token-value";

export interface Finding {
  category: FindingCategory;
  /** File path (or a label for non-file input). Never the matched text. */
  where: string;
  count: number;
}

const HEX64 = "[0-9a-fA-F]{128}";
const BYTES64 = "\\[\\s*(?:\\d{1,3}\\s*,\\s*){63}\\d{1,3}\\s*\\]";
const B64_64 = "[A-Za-z0-9+/_-]{85,86}={0,2}";

const RULES: { category: FindingCategory; re: RegExp }[] = [
  // FullStateDump / StateDump structure (admin API responses).
  { category: "admin-state-dump", re: /"(?:source_chain_dump|integration_dump|peer_dump)"\s*:/g },
  // A 64-byte value under a key that names a capability secret.
  { category: "capability-secret-value", re: new RegExp(`"(?:secret|cap_secret|capSecret)"\\s*:\\s*(?:"(?:${HEX64}|${B64_64})"|${BYTES64})`, "g") },
  { category: "capability-secret-value", re: new RegExp(`\\b(?:cap_secret|CapSecret)\\s*[:=(]\\s*(?:${BYTES64}|${HEX64})`, "g") },
  // Signing credentials serialized anywhere.
  { category: "signing-key-field", re: /"(?:signingKey|signing_key|keyPair|key_pair|privateKey|private_key|secretKey|secret_key)"\s*:\s*["[{]/g },
  // Dev launcher single-use session secrets in a launch URL.
  { category: "launch-token", re: /#launch=[A-Za-z0-9_-]{20,}/g },
  // App authentication token bytes.
  { category: "app-auth-token-value", re: new RegExp(`"token"\\s*:\\s*(?:${BYTES64}|"${B64_64}")`, "g") },
];

export function scanText(text: string, where: string): Finding[] {
  const out: Finding[] = [];
  for (const { category, re } of RULES) {
    re.lastIndex = 0;
    const n = text.match(re)?.length ?? 0;
    if (n > 0) {
      const prev = out.find((f) => f.category === category);
      if (prev) prev.count += n;
      else out.push({ category, where, count: n });
    }
  }
  return out;
}

const TEXT_EXT = /\.(log|txt|json|md|tsv|yaml|yml|out|ts|tsx|rs|html|css|csv|time)$/i;
const MAX_FILE = 64 * 1024 * 1024;

/**
 * Walk `roots` (files or directories), never following symbolic links, skipping
 * conductor databases and keystores (binary, encrypted, expected to hold keys).
 */
export function scanPaths(roots: string[], skipDirs: RegExp = /(^|\/)(databases|ks|node_modules|target|\.git)(\/|$)/): Finding[] {
  const findings: Finding[] = [];
  const visit = (p: string): void => {
    let st;
    try {
      st = lstatSync(p, { throwIfNoEntry: false });
    } catch {
      return;
    }
    if (st === undefined) return;
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      if (skipDirs.test(p)) return;
      for (const f of readdirSync(p)) visit(path.join(p, f));
      return;
    }
    if (!st.isFile() || st.size > MAX_FILE || !TEXT_EXT.test(p)) return;
    findings.push(...scanText(readFileSync(p, "utf8"), p));
  };
  for (const r of roots) visit(r);
  return findings;
}
