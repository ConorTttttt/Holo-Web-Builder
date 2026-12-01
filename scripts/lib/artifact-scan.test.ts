/**
 * Diagnostic-data security regression tests (M5 implementation §11), with SYNTHETIC
 * secret values generated at run time (no real credential is ever used or stored):
 * - administrative dumps are not written to disk by any production code path;
 * - capability secrets and signing keys never reach logs or error responses;
 * - a failed diagnostic never prints raw responses (the scanner reports shapes only);
 * - preserved test artifacts contain no sensitive credentials.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appError, classifyError, formatForLog, parseAppError } from "../../shared/app-errors.ts";
import { scanPaths, scanText } from "./artifact-scan.ts";
import { secretEncodings } from "./secret-encodings.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");

/** A synthetic admin FullStateDump fragment holding a synthetic capability secret. */
function syntheticDump(secret: Buffer): string {
  return JSON.stringify({
    peer_dump: {},
    source_chain_dump: { records: [{ entry: { entry_type: "CapGrant", entry: { tag: "openweb-dev-launcher-session", constraint: { type: "assigned", value: { secret: secret.toString("hex"), assignees: ["x"] } } } } }] },
    integration_dump: {},
  });
}

describe("artifact scanner", () => {
  it("detects every credential shape (positive controls) and never echoes the value", () => {
    const secret = randomBytes(64);
    const cases: [string, string][] = [
      ["admin-state-dump", syntheticDump(secret)],
      ["capability-secret-value", `{"cap_secret": [${[...secret].join(", ")}]}`],
      ["capability-secret-value", JSON.stringify({ capSecret: secret.toString("base64") })],
      ["signing-key-field", JSON.stringify({ signingKey: [...randomBytes(32)] })],
      ["launch-token", `LAUNCH_URL http://127.0.0.1:1/#launch=${randomBytes(32).toString("base64url")}`],
      ["app-auth-token-value", JSON.stringify({ token: [...randomBytes(64)] })],
    ];
    for (const [category, text] of cases) {
      const f = scanText(text, "synthetic");
      expect(f.map((x) => x.category)).toContain(category);
      const out = JSON.stringify(f);
      for (const enc of secretEncodings(secret)) expect(out).not.toContain(enc);
    }
    expect(scanText("secret: [redacted]; dump: none; token: (not shown)", "benign")).toEqual([]);
  });

  it("does not follow symbolic links and skips keystores and databases", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ow-scan-"));
    const outside = mkdtempSync(path.join(tmpdir(), "ow-outside-"));
    try {
      writeFileSync(path.join(outside, "leak.json"), syntheticDump(randomBytes(64)));
      symlinkSync(path.join(outside, "leak.json"), path.join(dir, "link.json"));
      for (const sub of ["ks", "databases"]) {
        const d = path.join(dir, "c", sub);
        mkdirSync(d, { recursive: true });
        writeFileSync(path.join(d, "x.json"), syntheticDump(randomBytes(64)));
      }
      expect(scanPaths([dir])).toEqual([]);
      writeFileSync(path.join(dir, "real.log"), syntheticDump(randomBytes(64)));
      expect(scanPaths([dir]).map((f) => f.category)).toContain("admin-state-dump");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe("no administrative dump is written by production code", () => {
  it("launcher, shared and UI sources never call dump APIs", () => {
    const files: string[] = [];
    const walk = (d: string): void => {
      for (const n of readdirSync(d)) {
        const p = path.join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n)) files.push(p);
      }
    };
    for (const d of ["scripts/launcher", "scripts/lib", "shared", "ui/src"]) walk(path.join(ROOT, d));
    const offenders = files.filter((f) => /\bdump(FullState|State|ConductorState|NetworkMetrics|NetworkStats)\b/.test(readFileSync(f, "utf8")));
    expect(offenders.map((f) => path.relative(ROOT, f))).toEqual([]);
  });
});

describe("errors: no capability or signing information reaches logs or responses", () => {
  it.each(["STALE_RELEASE", "SITE_MISMATCH", "OP_ID_CONFLICT"])("a publishing guest error containing secrets maps to %s with no secret in the response or log", (code) => {
    const capSecret = randomBytes(64);
    const signingKey = randomBytes(32);
    const raw = { name: "ribosome_error", message: `Guest("${code}: x") cap_secret=[${[...capSecret].join(", ")}] signing_key=${signingKey.toString("hex")} ${capSecret.toString("base64")}` };
    const e = classifyError(raw, "zome.publish");
    expect(e.code).toBe(code);
    const response = JSON.stringify({ ok: false, error: e });
    const log = formatForLog(e);
    for (const s of [capSecret, signingKey]) for (const enc of secretEncodings(s)) {
      expect(response).not.toContain(enc);
      expect(log).not.toContain(enc);
    }
  });

  it("an untrusted error response cannot smuggle text or signing data into the UI", () => {
    const secret = randomBytes(64).toString("hex");
    const parsed = parseAppError({ code: "OP_ID_CONFLICT", message: `your key is ${secret}`, diagnostics: { operation: "zome.publish", errorName: `x${secret}` } });
    expect(JSON.stringify(parsed)).not.toContain(secret);
    expect(parsed.message).toBe(appError("OP_ID_CONFLICT").message);
  });
});

describe("preserved artifacts contain no sensitive credentials", () => {
  it("logs, reports, test outputs, docs and sources: zero findings", () => {
    const roots = [".dev/logs", ".dev/playwright", "docs", "experiments", "scripts", "shared", "ui/src", "ui/tests"].map((p) => path.join(ROOT, p));
    const findings = scanPaths(roots).map((f) => `${f.category} ${path.relative(ROOT, f.where)}`);
    expect(findings).toEqual([]);
  });
});
