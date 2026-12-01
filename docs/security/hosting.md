# Hosting security (Milestone 6)

**Scope:** the deployment utility, release store, static web server, OCI image, hosting
publishing peer, Edge Node lab use, and the HTTP verifier.

**Status:** development preview. **Public deployment is not approved.**

## 1. Threats and controls

| Threat | Control | Evidence |
|---|---|---|
| Untrusted package: traversal, absolute or drive paths, duplicates (also case-folded), symlinks, hard links*, bombs, encryption, ZIP64, overlapping or prepended data | strict in-memory ZIP reader (`shared/zip.ts`), refused **before** any filesystem write; exact layout allow-list | `package.test.ts`: every M4 hostile fixture (79) refused |
| Unexpected executable or active content (scripts, SVG, `.htaccess`, PHP, server code) | layout allow-list: html, css, manifest, `assets/<sha256>.<png|jpg|webp|gif>`; image bytes sniffed | `package.test.ts` |
| Hidden files exposed | refused in packages; Caddy returns 404 for any `.` segment | `package.test.ts`, `caddy.test.ts` |
| Directory listing | no `browse`; the verifier probes `/assets/` | `caddy.test.ts`, `hosted-verify.test.ts` |
| Cross-website access | one directory and one listener per label; label regex; per-label lock | `release-store.test.ts` |
| Filesystem escape through the web server | records, logs and locks live outside `sites/`; the container mounts only `sites/` read-only; traversal requests tested; planted symlinks fail at-rest verification | `caddy.test.ts`, `release-store.test.ts`, e2e "host never holds…" |
| Changes at rest (operator, malware) | rollback and retry re-verify bytes; an active mismatch is reported, never silently replaced | `release-store.test.ts` |
| Permission escalation | files 0444, dirs 0555/0755, host root 0700; container: uid 65532, `cap-drop ALL`, `no-new-privileges`, read-only root | e2e `securityProfile` assertions |
| Package claims an identity | packages carry none; the expectation comes from the operator, the evidence from the host's own peer | `package.ts` §authorisation |
| Forged or stale evidence | only `source: holochain-agent`, ≤ 15 min, same network | `package.test.ts` |
| Exposure of private project data | `.openweb` archives refused; the host peer has no website app; no seed, passphrase or project file on static hosts | e2e |
| Publisher credentials | never on the host side; the host peer has its own keys and only a read grant, revoked on stop | `publishing-peer.ts`, e2e `peer.stop() === true` |
| Admin endpoints | Caddy admin disabled; Edge Node admin port not published (container loopback only) | `caddy.test.ts` log check; `edgenode.ts` |
| SSRF / arbitrary fetching | allow-listed project test origins only; no redirects followed; size and time bounds | `hosted-verify.test.ts` |
| Resource exhaustion | package ≤ 6 MiB; responses ≤ 2 MiB; container memory/CPU/PID limits | tests; `static-host.ts` |
| Logs and diagnostics leaking secrets | no access logs; CLI prints fixed codes only; the artifact scanner runs over `.dev/logs` and test output (verify step) | `verify-m6.sh` |
| Concurrent or interrupted deployment | lock; staged + rename; atomic link swap; recovery | `hosting-faults.test.ts` |

\* ZIP has no hard-link entries. Hard links cannot arise from extraction, because the host
writes regular files with `O_EXCL` from verified bytes.

## 2. Edge Node (official image) findings

- **Unsafe defaults for OpenWeb's purposes.**
  - Public bootstrap and relay: `dev-test-bootstrap2.holochain.org`. The 0.6.x template
    also uses a public **n0 iroh relay**.
  - The admin interface uses `allowed_origins: '*'`.
  - The conductor starts on container launch.

  **Mitigation:** template replaced read-only, an internal network, no published ports.
- **Runs as root.** s6 init runs as root (chown `/data`); the conductor runs as
  `nonroot` via `gosu`.
- **`install_happ` trusts its config file.**
  - It builds `log-sender register-dna` arguments from `economics.*` and runs them with
    **`eval`**. A hostile config file can execute commands in the container.
  - It also downloads `happUrl` with `curl -L` (any scheme curl supports) and verifies
    SHA-256 only when `happSha256` is given.
  - **Treat config files as code.** The lab writes its own, with an empty `economics`
    block and `happSha256` set.
- **Advisories.** Every Edge Node conductor tested carries the same advisory exposure as
  OpenWeb's pinned conductor, or older:

  | Image | kitsune2 | iroh | noq-proto | SQLite |
  |---|---|---|---|---|
  | published | 0.4.0 | 0.96.1 | — | 3.46.1 |
  | 0.7.0 recipe | 0.5.0 | 1.0.3 | 1.1.0 | 3.46.1 |
  | 0.7.1 recipe | 0.5.1 | 1.1.0 | 1.2.0 | 3.46.1 |

  See `docs/security/advisory-assessment.md`. **Never expose it to untrusted networks.**
- **Other services.** log-sender, h2hc-linker and Caddy auto-start only when their
  environment variables are set. The lab sets none.

## 3. Static web server dependency

- **Caddy 2.11.4 from pinned nixpkgs** (Apache-2.0).
- **Advisories.** No advisory scan of Caddy's Go dependency tree was possible offline
  (`govulncheck` not installed). **Recheck before any public use.**
- **The system Caddy 2.6.2** (Ubuntu package, running as a system service) is **not
  used**. It is old (2022) and outside the project's control.
- **Recommended host headers** for the export are set in `caddy.ts`. The export itself
  never needs more than `'self'`.

## 4. Remaining risks (not resolved in M6)

- Public exposure would need:
  - TLS;
  - domain verification;
  - abuse handling;
  - rate limiting;
  - updated conductors (the advisories);
  - an owner decision.
- Hosts can serve different content to different visitors. Verification is
  per-observation.
- Exact clones verify as identical files (tested; `hosted-content-verification.md` §5).
- Rootless containers are not available on this machine (§5 of
  `virtual-hosting-laboratory.md`). The rootful Docker daemon is a host-level trust
  dependency.
