# Diagnostic data security (Milestone 5)

_1 December 2026. Owner instruction: M5 implementation authorisation §11._

## 1. Rules

1. **Administrative responses that can contain secrets stay inside trusted processes.**
   - This covers `dumpFullState`, `dumpState`, capability-grant listings and app tokens.
   - They are never written to disk, logged, printed or sent to the browser.
   - No production code path calls a dump API. A test enforces this
     (`scripts/lib/artifact-scan.test.ts`).
2. **Only allowlisted diagnostic fields are persisted:**
   - error codes, operation names and known error names (`shared/app-errors.ts`);
   - counts, hash prefixes and timings.
   Raw conductor or client text is never persisted (CLAUDE.md, ADR 0007).
3. **Launcher stdout is for the terminal only.**
   - It prints the single-use `LAUNCH_URL` (a session secret).
   - Tests read it in memory, and `LauncherProcess.safeLog()` removes it.
   - **Never redirect launcher stdout into a preserved log.**
4. **Every verification run scans preserved artifacts** with `scripts/scan-artifacts.ts`.
   - It covers logs, reports, Playwright output, docs and sources.
   - It looks for the *shape* of credentials: dump structures, 64-byte secret fields,
     signing-key fields, launch tokens and app tokens.
   - It prints only category, count and path, never the matched text.
   - It never follows symbolic links, and it skips encrypted conductor databases and
     keystores.

## 2. Incident 1: `dumpFullState` output written to a log (gate phase)

**What happened.**
- The first version of the real-process feasibility test wrote two admin dumps
  (`.dev/logs/m5/chain-before.json`, `chain-after.json`) to compare website chains.
- The dumps included one `CapGrant` entry, whose secret is part of the entry.
- The files were deleted within the same step. They were never committed: `.dev/` is
  git-ignored.

**Follow-up (implementation phase).**

| Check | Result |
|---|---|
| Was the credential synthetic? | **Yes.** It was the M4 launcher's session grant in a synthetic test data directory (`.dev/t/…`), created by the feasibility test. No developer or real data. |
| Was it revoked? | **Yes.** A revocation check reopened the affected test directories and compared every `CapGrant` with the `Delete` actions on the same chain. Every website-app session grant had a matching `Delete`: the M4 launcher revokes on stop, and that happened *before* the dump. Results: `.dev/logs/m5/grant-revocation-check.txt` (counts and hash prefixes only). |
| Was it usable anyway? | No. The grant is `Assigned` to a signing key that existed only in the stopped launcher's memory, and the conductor was stopped. |
| Git history (all refs, every patch) | 0 findings (scanner over `git log -p --all`) |
| Logs and test artifacts (`.dev/logs`, `.dev/t`, `.dev/r`, `.dev/playwright`, `.dev/advisory-candidate`) | 0 dump structures, 0 secret values (after incident 2 below was handled) |

**Related finding.** The same check showed that the feasibility test's own
`authorizeSigningCredentials` grant on the experimental publishing app was **not**
revoked. It too was synthetic, assigned to an in-memory key, and the conductor was
stopped. The test now revokes it and asserts 0 remaining grants.

**Not claimed.** Deleting a file is not secure deletion: blocks may remain on disk
until overwritten. The data was synthetic and revoked, so no further action was taken.
Real data would need disk-level measures that are outside this project's control.

## 3. Incident 2: a launch secret captured in a log (implementation phase)

**What happened.**
- A manual smoke check redirected launcher stdout to `.dev/logs/m5/launcher-smoke.out`.
- That captured one `LAUNCH_URL`, a single-use session secret of a synthetic test
  launcher.
- The new artifact scanner reported it (`launch-token x1`).

**Assessment.**
- The secret expires 120 s after issue and is single-use.
- The launcher had stopped, so it grants nothing.

**Action.**
- File removed.
- A copy with the secret replaced by `<redacted>` was kept as evidence.
- Recorded in `.dev/logs/m5/diagnostic-findings.txt`.
- Rule 3 above added.
- A rescan found 0 findings.

## 4. Regression tests (`scripts/lib/artifact-scan.test.ts`, synthetic values only)

| Requirement | Test |
|---|---|
| Admin dumps are not written to disk | No launcher, shared or UI source calls `dumpFullState`, `dumpState`, `dumpConductorState`, `dumpNetworkMetrics` or `dumpNetworkStats`. The artifact scan finds no dump structure anywhere. |
| Capability secrets do not reach logs | Publishing guest errors carrying a synthetic 64-byte cap secret and a signing key (bytes, hex, base64) map to `STALE_RELEASE`, `SITE_MISMATCH` and `OP_ID_CONFLICT`. Neither the JSON response nor `formatForLog` contains any encoding of either value. |
| Error responses contain no signing information | An untrusted error response carrying a synthetic secret in its message and diagnostics is rebuilt from the catalogue with no trace of the secret (`parseAppError`) |
| Failed diagnostics do not print raw responses | The scanner returns category, count and location only, and is asserted not to echo any encoding of the synthetic secret. The scan CLI prints no matched text. |
| Preserved test artifacts contain no credentials | `scanPaths` over `.dev/logs`, `.dev/playwright`, docs, experiments, scripts, shared and UI: 0 findings. Positive controls for every category. Symbolic links are not followed. |

The M2/M3 checks still apply:
- smoke tests assert that no secret encoding appears in conductor logs;
- auth-regression probes;
- `shared/app-errors.test.ts`.
