# Milestone 6 report: independent website hosting and Holo Hosting integration

- **Date:** 1 December 2026
- **Status:** complete; awaiting your review. **Milestone 7 has not been started.**
- **Checkout:** `/mnt/holochain/openweb-studio`.
  - **Branch `milestone-6-holo-hosting`:** local; not merged; nothing pushed.
  - **`main`:** the verified M5 commit `d65f668`, tag `m5-verifiable-publishing`.
- **Host:** Ubuntu 26.04.1, 12 cores, 30 GiB RAM, Docker 29.1.3 (rootful), Nix 2.25.4,
  Chrome (system, sandbox on).

## Status at a glance

| Item | Result |
|---|---|
| Independent conventional hosting | **Demonstrated** (Caddy host process, loopback) |
| OCI container hosting | **Demonstrated** (reproducible `static-host-image`, two hardened containers) |
| Official Edge Node compatibility | **Demonstrated for Holo's official 0.7.1 and 0.7.0 recipes** (built locally, unmodified). **Not compatible: the image Holo publishes** (0.6.1-rc.3); exact blocker in §6 |
| Native Holo static hosting integration | **Not demonstrated: not available.** Issue #101 closed *not planned*; no interface exists |
| Managed Holo Hosting deployment | **Not demonstrated.** Needs Holo access; no self-service interface; enquiry drafted, not sent |
| Simulated multiple-host operation | **Demonstrated** (two independent copies; no failover router) |
| Physical HoloPort compatibility | **Unverified** (no hardware) |
| Public network readiness | **Not approved** (advisories unresolved; no TLS, domains or abuse handling) |

## 1. Executive summary

**OpenWeb websites can now be hosted independently, and a host can check the website
against the publisher's signed release before serving it.**

**The flow, all real and isolated:**
1. A website is created in OpenWeb Studio, saved privately, exported, and released with
   a signature (the M5 flow).
2. The host operator runs its **own publishing peer**, an independent Holochain agent
   holding only public release records. It retrieves and validates the release.
3. The website package is untrusted. The host verifies it against that evidence and the
   operator's expectation (network, website, publisher, release).
4. The host stores it immutably and activates it atomically, serving it with Caddy on
   the machine or in a reproducible, hardened OCI container.
5. What visitors actually receive is verified over HTTP.

**The served website keeps working with:**
- the OpenWeb launcher and the authoring conductor stopped;
- the hosting peer stopped;
- a static-host restart;
- one of two hosts stopped.

Version 2 and rollback work. Tampered served content is detected. An exact clone on
another origin also matches, and this limitation is shown and stated.

**Holo, from source code and registries rather than announcements:**
- **No static website hosting.** Holo has no static website hosting product or
  deployment interface. The static-site issue was closed *not planned* on 2026-08-29, and
  the SquashFS/blob fragments have been dormant since 2025-08.
- **Edge Node runs OpenWeb's publishing app.** Holo's **official Edge Node recipes for
  Holochain 0.7.0 and 0.7.1** run OpenWeb's publishing hApp unchanged: same DNA hash,
  release retrieved in about 6 s, a host deployment authorised on the Edge Node's
  evidence.
- **The published image does not.** The image Holo actually **publishes**, and that Holo
  Nodes/HoloPorts run, is Holochain **0.6.1-rc.3**. It installs the bundle, but on a
  different DNA hash, and the hdk 0.7 WASM fails to load.
- **Managed hosting needs Holo's involvement.** It is arranged by "Start a conversation":
  no API, pricing or terms are public.

**M5 acceptance gate (M6A):**
- **The fault:** every `verify-*.sh` exited 0 regardless of failures.
- **The fix:** a shared harness (required / advisory / skipped / aborted) with 19 tests,
  mutation-checked.
- **Clean full M5 verification:** run 1 **FAIL** (my own test leaked an environment
  variable; reported correctly), then run 2 **PASS 30/30** from a clean tree.
- **Integration:** `main` fast-forwarded to exactly that commit; tag
  `m5-verifiable-publishing`.

**Approved cleanup:** 98 directories, 8,891 MB.

**Found and fixed during M6** (by my own tests):
1. Caddy `hide` hid sites stored under dot-directories.
2. The hosting peer granted capabilities before its cell had restarted.
3. `happ_config_file` rejects `properties` objects, contrary to USAGE.md.
4. Welcome-screen text had been false since M3.

**Found and not fixed:** publishing a second release can time out when previously seen
peers are offline. The UI's same-operation retry recovers. A fix would touch the
publishing DNA; §17.

## 2. Acceptance criteria

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | M5 harness reports failures | ✅ | `scripts/lib/verify-harness.sh`; 19 tests (`verify-harness.test.ts`), including the exact M5 pattern; with `verify_finish` forced to exit 0, 8 tests fail |
| 2 | Clean full M5 verification passes | ✅ | `.dev/logs/verify-m5/20261201T201730Z-d65f668191a3`: PASS 30/30, clean at start and end |
| 3 | M5 integrated into main | ✅ | fast-forward to `d65f668`; tag `m5-verifiable-publishing` |
| 4 | Both DNA hashes unchanged | ✅ | verify-m6 steps 02 and 34; reproducible (step 03) |
| 5 | Private data and signed history preserved | ✅ | no DNA, zome or format change; M4→M5 upgrade and preservation suites re-run (step 12) |
| 6 | Publication records valid | ✅ | publishing Sweettest (step 04); lab retrieval by three independent agents |
| 7 | `.openweb` archives compatible | ✅ | Vitest (step 08), fixtures byte-identical (step 09) |
| 8 | Static fingerprints deterministic | ✅ | step 09; export digest = release digest in the lab |
| 9 | Holo documentation investigated | ✅ | `research/holo-hosting-integration.md` (sources, revisions, statuses) |
| 10 | Native static hosting assessed from implementation evidence | ✅ | `research/holo-static-hosting.md` |
| 11 | Isolated virtual hosting lab exists | ✅ | `hosting/virtual-hosting-laboratory.md`; isolation asserted in every run |
| 12 | Standard static hosting workload operational | ✅ | `caddy.test.ts` (real Caddy), lab loopback hosts |
| 13 | Containerised hosting workload operational | ✅ | `static-host-image`; two containers in the lab |
| 14 | A host independently verifies an authorised release | ✅ | hosting peer and Edge Node evidence → `authoriseDeployment` |
| 15 | Invalid packages cannot be deployed | ✅ | `package.test.ts`; lab refusals |
| 16 | Valid packages can be deployed | ✅ | lab: two hosts |
| 17 | Ordinary browsers load the website | ✅ | Chrome (sandboxed) screenshots 03, 04, 05, 06; no external requests |
| 18 | Available after the authoring application stops | ✅ | lab: launcher + conductor stopped, both hosts verified |
| 19 | Available after the publishing peer stops | ✅ | lab: peer stopped (grant revoked), both hosts verified |
| 20 | Static host recovers after restart | ✅ | lab + `caddy.test.ts` |
| 21 | Interrupted deployment preserves the previous site | ✅ | `hosting-faults.test.ts`: 8 kill points + rollback |
| 22 | Retries are safe | ✅ | idempotent per digest; exactly one directory and one log entry |
| 23 | Rollback restores an earlier verified release | ✅ | unit + lab ("Older release hosted") |
| 24 | HTTP verification succeeds for authorised files | ✅ | `hosted-verify.test.ts`, `caddy.test.ts`, lab |
| 25 | Altered or missing files fail | ✅ | unit (HTML, CSS, image, missing) + lab (same-length tampering → `ALTERED_FILE`) |
| 26 | Unsafe destinations and redirects handled | ✅ | 8 refused destination classes, no request made; redirects never followed |
| 27 | Historical releases identified | ✅ | "Older release hosted" (host B after v2; host A after rollback) |
| 28 | Exact-clone limitation demonstrated | ✅ | lab: two isolated origins; the clone verifies |
| 29 | Host cannot access private data or credentials | ✅ | lab scan of host directories; container sees only `sites/` read-only; no `.openweb` |
| 30 | Edge Node test succeeds or blocker documented | ✅ | E3/E2 compatible; E1 blocker measured (§6) |
| 31 | Managed Holo requirements established as far as evidence permits | ✅ | `hosting/holo-managed-integration.md` |
| 32 | Provider architecture replaceable | ✅ | ADR 0018; `HostingProvider` |
| 33 | Hosting status reflects evidence | ✅ | `hosting/hosted-content-verification.md` §3–4; UI panel |
| 34 | Previous regression tests pass | ✅ | `verify-m6.sh` §19 |
| 35 | Security docs and inventories updated | ✅ | `security/hosting.md`, inventory |
| 36 | Unrelated projects and services unaffected | ✅ | §21 |

## 3. Current Holo Hosting capability assessment

The full map, with status per component, is in `docs/research/holo-hosting-integration.md`
§1.

| Implemented and public | Requires Holo access | Experimental | Dormant or deprecated | Not available |
|---|---|---|---|---|
| Edge Node tooling, Holo Node OS v1.6.2, Node Manager v6.2.6, `hc-http-gw` 0.4.x | managed hosting, "generalized container hosting", Cloud Console, DNS/gateway services | Edge Node images (pre-release), HWC, h2hc-linker, joining service, Unyt accounting | holo-host SquashFS/blob/Allograph code (since 2025-08), HolOS (buildroot) | static website hosting (#101 *not planned*) |

**Unverified:** HoloPort hardware.

## 4. Native static hosting research (owner brief §6)

All 14 questions are answered with evidence in `docs/research/holo-static-hosting.md` §2.

**In short:**
- no product;
- no upload path for outside users (a JWT-protected blob API in a dormant repository);
- SquashFS pack/unpack only;
- no API;
- no distributed storage;
- no HTTP serving;
- domains and TLS are unresolved.

**Format compatibility:** OpenWeb's export could be wrapped in SquashFS without touching a
signed byte. This is not done until a consumer exists.

## 5. Architecture comparison and recommendation

See ADR 0018 (**proposed**). The recommendation:
- **Now: A + C.**
  - Independent verified static hosting, which works everywhere.
  - The same server as a reproducible OCI image, ready for any container platform,
    including Holo's if it opens.
- **Holo's immediate role:** an Edge Node as an always-on **publishing peer**, once a
  0.7.x image is published.
- **B** (native static hosting) when, and only if, Holo ships it.
- **D** (content in Holochain + gateway) is not pursued.

## 6. Official Edge Node compatibility results

Details: `docs/hosting/edgenode-deployment.md`. Final run: step 26 of `verify-m6.sh`.

| | E3: official recipe, PR #152 `7d5ce5b` | E2: official `main` `ed76b36` | E1: **published** `ghcr.io/holo-host/edgenode@sha256:bd6336f1…` |
|---|---|---|---|
| Conductor | 0.7.1 (`0c147008…`) | 0.7.0 (`ffa40a0c…`) | 0.6.1-rc.3 (`8e56b2fe…`) |
| Config validate / `install_happ` | valid / installed | valid / installed | valid / installed |
| Same DNA hash as OpenWeb's network | **yes** | **yes** | **no** |
| hdk 0.7.1 WASM loads | yes | yes | **no**: `Error while importing "env"."__hc__get_init_properties_1": unknown import` |
| Retrieves and validates release v1 | **yes, 5.8 s** | **yes, 5.7 s** | no |
| Host deployment authorised on its evidence | yes | yes | no |
| Container restart: same agent, release retrievable | yes | yes | — |
| Memory (`docker stats`) | 79.7 MiB | 81.3 MiB | — |
| **Result** | **compatible** | **compatible** | **incompatible** |

**Isolation:**
- the image's public bootstrap/relay defaults are never run;
- the template is replaced read-only;
- the network is `--internal`;
- no ports are published;
- there is no economics section, so no log-sender.

**Upstream resolution:**
- Holo publishes a 0.7.x image (PR #152).
- Holo Nodes pick it up through Node Manager's image resolution.

**Not done:**
- OpenWeb was not downgraded;
- no conductor fork;
- E2/E3 were built from Holo's unmodified Dockerfiles for testing only.

## 7. Virtual hosting laboratory configuration

`docs/hosting/virtual-hosting-laboratory.md`:
- **Prerequisites inspected:** Docker rootful, no rootless runtime, KVM present, system
  Caddy left alone.
- **Isolation:**
  - a Docker `--internal` network;
  - the project bootstrap/relay bound to its gateway only;
  - `--lab-bridge` accepted only for a local `br-*` address together with a test seed (a
    development-only security boundary change, tested in `lab-bridge.test.ts`);
  - egress checked to fail in every run.

## 8. Container build and deployment evidence

- **Image** `openweb-static-host:m6`:
  - id `sha256:40737ae75e3eb730e2d2e0e9f2839ade0894d83446b70fc8086300b039dada5e`;
  - tarball sha256 `e236868a40644d9aaa7c06cf419fcb24f8e14d4da0c1f88c51d1468100804f19`,
    **identical with `nix build --rebuild`** (verify step 25);
  - 92.5 MB, uid 65532, created 1970-01-01 (fixed).
- **Effective profile** (`docker inspect`, asserted in the lab):
  - read-only root;
  - `cap-drop ALL`;
  - `no-new-privileges`;
  - user `65532:65532`;
  - 128 MiB, 64 PIDs;
  - no published ports;
  - mounts `/srv/sites` and the config, **both read-only**.
- **Health:** `healthy`. **Memory** about 11 MiB per container.

## 9. Independent static website hosting evidence

**Real Caddy 2.11.4** (`caddy.test.ts`, loopback; also offline in a namespace, step 24):
- correct MIME types;
- CSP, nosniff, Referrer-Policy, X-Frame-Options, CORP/COOP, Permissions-Policy;
- `no-cache` HTML/CSS, `immutable` assets;
- 405 for POST/PUT/DELETE;
- no listing;
- 9 traversal and hidden-path probes refused (host state never reachable);
- restart recovery;
- admin endpoint disabled, nothing persisted;
- dot-directory regression covered.

**Lab:** Chrome loads the website from both container hosts. The image renders (natural
width > 0), the stylesheet applies, and the page is responsive (screenshot 04, 375 px).
There are no external requests.

### Screenshots (real application and hosted website; lab run 10, `OPENWEB_CAPTURE=1`)

| | |
|---|---|
| ![Editor, saved privately](m6-screenshots/01-editor-saved.png) | ![Release recorded: not hosted yet](m6-screenshots/02-release-recorded.png) |
| 01: the website in OpenWeb Studio, saved privately | 02: release recorded; "Your website is not hosted yet" |
| ![Hosting options](m6-screenshots/02b-hosting-options.png) | ![Hosted on container host A](m6-screenshots/03-hosted-website-host-a.png) |
| 02b: hosting options with real statuses (disclosure opened by keyboard) | 03: the website served by static-host container A (Chrome) |
| ![Mobile](m6-screenshots/04-hosted-website-mobile.png) | ![Version 2](m6-screenshots/05-hosted-v2-host-a.png) |
| 04: the same, 375 px wide (columns stack) | 05: version 2 deployed to host A |
| ![Rolled back](m6-screenshots/06-rolled-back-host-a.png) | |
| 06: host A rolled back to version 1 | |

The paragraph "Tell visitors what makes your project special. Double-click any text to edit
it." is the example template's own text; the test did not replace it. It is exported as
written. This is example content, not a hosting defect.

## 10. Managed Holo Hosting integration findings

`docs/hosting/holo-managed-integration.md` §1 covers all 19 topics. Known:
- deployment is operator-driven (`install_happ` + config file);
- pricing is not public;
- accounts go through Holo;
- Edge Node accounting goes through log-sender/Unyt.

Unknown: the container hosting API, resource limits, TLS/domains for static content, and
the acceptable-use process.

**Next step:** the owner decides whether to send the draft enquiry (§23).

## 11. Hosted-content verification results

- **Unit tests** (`hosted-verify.test.ts`, 25):
  - authorised files verify;
  - altered HTML/CSS/image, a missing file and another version all → mismatch;
  - a wrong MIME type is a host issue even when the bytes match;
  - same-origin and cross-origin redirects are reported and never followed;
  - gzip is verified on the decoded bytes;
  - a listing and a catch-all are reported;
  - a root page different from `index.html` is reported;
  - time and size limits hold;
  - historical → "Older release hosted";
  - wrong publisher or site → mismatch;
  - unverified evidence → "Verification unavailable";
  - unreachable → "Host unreachable";
  - 8 refused destinations, with **zero** requests made.
- **Lab:** the statuses observed were "Hosted content verified", "Host unreachable" (host
  A stopped), "Older release hosted" (host B after v2; host A after rollback) and "Hosted
  content mismatch" (tampered origin).

## 12. Tampering and exact-clone results

| Origin (isolated, synthetic) | Served | Result |
|---|---|---|
| host A / host B containers | the authorised release | Hosted content verified (or Older release hosted) |
| loopback "tampered" | v2 with one character of `styles.css` changed, same size | **Hosted content mismatch**, `ALTERED_FILE styles.css` |
| loopback "clone" | exact copy of v2 | **Hosted content verified**: content integrity alone cannot tell a clone from the original. Only the **origin the visitor expects** can; domain binding is not implemented |

At deployment time, a clone published by **another key** is refused for the expected
website (`package.test.ts`).

The UI and CLI never show "secure", "phishing protected", "verified domain" or "verified
organisation" (the lab asserts this for the hosting panel).

## 13. Shutdown evidence

| Event | Website on host A / host B |
|---|---|
| OpenWeb launcher stopped (all its processes gone; authoring conductor stopped) | verified / verified |
| Hosting publishing peer stopped (read grant revoked: confirmed) | verified / verified (with the evidence observed earlier, within 15 min) |
| Host A container stopped | **Host unreachable** / verified |
| Host A restarted (same lab address) | verified / verified |
| Edge Nodes stopped and restarted | not involved in serving |

## 14. Host restart, rollback and the multiple-host experiment

- **v2 published:** 2 publish attempts (§17). The release was retrieved by the
  restarted hosting peer and deployed to host A → **verified**. Host B (still v1) →
  **Older release hosted**.
- **Rollback** of host A to v1: the stored bytes are re-verified, then `active` switches
  → **Older release hosted**. The publishing network still shows 2 releases, v2 latest:
  **history untouched**.
- **Two hosts** are two complete, independent copies. Stopping one leaves the other
  serving. **There is no automatic failover.** Visitors use one address, and nothing
  re-routes them. A production availability service would need routing (DNS, anycast or
  a gateway) and monitoring, which are not built.

## 15. Existing DNA and data preservation

| DNA | Hash | Change |
|---|---|---|
| website `site_builder` | `uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I` | **none** (steps 02, 34; reproducible, step 03) |
| publishing `openweb_publishing` | `uhC0kWmDqBXtUB8gxlMFlWfhg-xXMtBThuhB1vLe7CE8iXS_ZGTDs` | **none** |

No integrity, coordinator, DNA manifest, build-flag or format change in any M6 commit.
The M4→M5 upgrade/preservation suite and the publishing Sweettests ran again (steps 04
and 12).

## 16. Security advisory status

**Unchanged and unresolved.** The Edge Node conductors carry the same or older crates:
- noq-proto 1.1–1.2 (< 1.5);
- SQLite 3.46.1 in all three;
- iroh UDP wildcard bind.

Caddy's Go dependency tree was not scanned (no `govulncheck`). The other findings and
residual risks are in `docs/security/hosting.md`.

**Public networks remain prohibited.**

## 17. Failures and reruns (all kept)

**M5 verification:**
- **Run 1 (`20261201T200150Z-13f61d807749`): FAIL.** My harness test passed
  `VERIFY_REQUIRE_CLEAN` into its throwaway repositories. The harness reported it
  correctly. Fixed in `d65f668`.
- **Run 2: PASS.**
- The as-reported M5 logs are in `.dev/logs/verify-m5-as-reported/`.

**Hosting lab** (10 development runs; logs `.dev/logs/m6/hosting-e2e-run*.log`):
1. a wrong role name in the peer;
2. `hc client` is missing on 0.6 images;
3. **my assumption about E1 was wrong.** I expected the install to fail; it succeeds.
   The test now asserts the measured blocker;
4. the UI was rebuilt mid-run (exploratory run only);
5. a navigation helper waited for a missing link;
6. **publish timed out with offline authorities** (below);
7. **Caddy `hide` hid `.dev/…` sites** (product bug, fixed, with a regression test);
8. the **peer granted before its cell restarted** (product bug, fixed);
9. appended tampering is reported as `SIZE_MISMATCH` (the test now uses same-length
   changes);
10. the host-scan helper followed a symlink.

Run 10: 17/17.

**Other:**
- A first version of verify step 27 depended on the wall clock, and was blocked by a
  safety check for removing a directory held in a shell variable. It was rewritten to be
  deterministic and without any removal.
- `happ_config_file` rejected `properties: {}` (USAGE.md says any JSON value); it now
  uses the string form.

**Publish timeout (not fixed).**
- **What happened:** with the hosting peer and Edge Nodes stopped, the second `publish`
  timed out.
- **Cause, from the conductor log:** `must_get_valid_record` in **validation of the
  author's own release** tried an offline authority (`iroh connect timed out`).
- **Recovery:** the UI's "Check and try again" (same operation id) recovered. Recorded
  attempts for v2: 2 in run 6, 2 in the final run (v1: 1 both times).
- **Why not fixed:** a fix touches the publishing DNA (excluded) or needs always-on
  peers. `docs/security/known-limitations.md`.

## 18. Exact test commands

```bash
VERIFY_REQUIRE_CLEAN=1 nix develop -c bash scripts/verify-m5.sh   # M6A (run 2: PASS)
VERIFY_REQUIRE_CLEAN=1 nix develop -c bash scripts/verify-m6.sh   # final (§19)
cd ui && OPENWEB_HOSTING_LAB=1 OPENWEB_CAPTURE=1 nix develop -c npx playwright test --project=hosting  # screenshots + fixtures (run 10)
nix develop -c node scripts/clean-test-runs.ts --created-before 2026-12-01T15:09:24Z --expect-count 98 --evidence-dir .dev/logs/cleanup-m6
```

## 19. Actual verification outcomes (final run)

Run `.dev/logs/verify-m6/20261201T211353Z-e70f683e91b3`, HEAD `e70f683`, **clean at start
and end**.

**Result: PASS. 35 of 35 required steps passed, 0 failed, 0 skipped**, on the first final
run (18.5 min). Advisory: `cargo audit` reports the same known advisories as M5. A step
exiting 0 resolves no advisory.

| Step | Status | Wall | Peak RSS | Result |
|---|---|---|---|---|
| 01 build hApps | PASS | 1 s | 135 MB | built |
| 02 DNA hashes unchanged | PASS | 0 s | 18 MB | both as in M5 |
| 03 DNA reproducible | PASS | 17 s | 457 MB | both identical from a clean rebuild elsewhere |
| 04 Sweettest | PASS | 317 s | 4.5 GB | **46 passed**, 0 failed |
| 05 typecheck | PASS | 4 s | 546 MB | scripts + shared + ui strict |
| 06 cargo fmt | PASS | 0 s | 41 MB | clean |
| 07 clippy `-D warnings` | PASS | 2 s | 187 MB | 0 warnings |
| 08 Vitest | PASS | 10 s | 197 MB | **582 passed, 1 skipped** (lab-bridge positive case, no bridge up) in 23 files |
| 09 fixtures stable | PASS | 0 s | 96 MB | byte-identical |
| 10 UI build | PASS | 3 s | 540 MB | built |
| 11 Playwright (host, M2–M5 projects) | PASS | 106 s | 766 MB | **67 passed, 3 skipped** (offline-only checks) |
| 12 contract + M4→M5 upgrade | PASS | 46 s | 657 MB | 9 passed |
| 13 smoke host ×2 | PASS | 5–6 s | ≤ 456 MB | |
| 14 smoke netns ×2 | PASS | 6 s | ≤ 476 MB | |
| 15/16 auth regression host / netns | PASS | 39/40 s | 280 MB | |
| 17 launcher netns | PASS | 19 s | 667 MB | |
| 18/19/20 persistence / portability / publishing offline | PASS | 57/35/44 s | ≤ 696 MB | loopback only |
| 21 feasibility + ordering | PASS | 105 s | 3.0 GB | |
| 22 verifier CLI fixtures | PASS | 0 s | 84 MB | match; the altered fixture fails with a file issue |
| 23 M3 perf | PASS | 32 s | 457 MB | |
| **24 hosting suites offline (netns)** | PASS | 10 s | 140 MB | **90 passed, 1 skipped**: package, store, faults, Caddy, HTTP verifier, lab-bridge, harness |
| **25 static-host image** | PASS | 4 s | 242 MB | rebuilt with `--rebuild` (identical), loaded |
| **26 hosting lab end to end** | PASS | 192 s | 684 MB | **17 passed** (evidence `.dev/t/m6-532d74/lab-evidence.json`) |
| **27 deployment CLI on fixtures** | PASS | 1 s | 114 MB | inspect OK; `.openweb` refused; wrong publisher refused, nothing activated |
| **28 no lab objects left** | PASS | 0 s | 28 MB | no labelled containers, networks or volumes |
| 29 npm audit | PASS | 1 s | 101 MB | 0 vulnerabilities |
| 30 cargo audit (advisory) | ADVISORY | 0 s | 47 MB | the known advisories (not resolved) |
| 31 artifact scan | PASS | 1 s | 79 MB | 0 findings |
| 32 git history scan | PASS | 0 s | 84 MB | 0 findings |
| 33 no processes left | PASS | 0 s | 4 MB | none |
| 34 DNA hashes final | PASS | 0 s | 18 MB | unchanged |

**Lab figures (step 26):**
- the hosting peer retrieved v1 in 8.1 s;
- E3 retrieved it in 5.8 s (4.4 s after a container restart), E2 in 5.7 s (0.7 s);
- E1 incompatible (`unknown import`);
- static containers 11.3–11.8 MiB, healthy;
- tampered → `ALTERED_FILE`; clone → verified;
- publish attempts v1 = 1, v2 = 2;
- teardown removed 6 containers, 3 volumes and 1 network.

## 20. Skipped or blocked tests

- **Physical HoloPort:** no hardware.
- **Managed Holo deployment:** no supported interface or access.
- **Native Holo static hosting:** does not exist.
- **Rootless containers:** not installed; installing needs system packages.
- **`govulncheck` for Caddy:** not installed.
- **`lab-bridge.test.ts`** positive case: it runs only while a Docker bridge is up. In
  verify it is skipped (Vitest `skip`, not a pass). The lab itself exercises the
  acceptance path, because launcher A and the peer start with `--lab-bridge`.
- **Playwright offline variant of the lab:** impossible. The Docker daemon is not
  reachable from a user network namespace. The hosting suites run offline instead
  (step 24).

## 21. Resources, network use and host protection

- **Resources** (final run, `resources.log`): minimum available memory 17.3 GB of 30 GiB; peak step RSS 4.5 GB (Sweettest); disk free never below 627 GB.
- **Lab containers:**
  - static host about 11 MiB;
  - Edge Node about 79 MiB;
  - Caddy host process 49.8 MB RSS after 200 requests (measured separately; container figures are cgroup memory, a different metric).
- **Disk:** the cleanup freed 8.9 GB; `.dev` is 11 GB after the final run, mostly class C test conductors from this milestone's runs (eligible after acceptance).
- **Network use:**
  - public reads of GitHub repositories, the GHCR registry API, holo.host and
    developer.holochain.org;
  - pulling the published Edge Node image;
  - building the two official recipes, which downloaded wolfi packages, Holochain
    release binaries, s6, the linker and log-sender, and wdocker from npm;
  - nix cache downloads (Caddy).

  Nothing about the project was sent anywhere.
- **Host protection:**
  - **Docker:** only objects labelled `openweb.lab` were created, and all were removed
    (verify step 28). Pre-existing containers: none. The probe network was removed.
  - **Not touched:** the system Caddy service, other conductors, system configuration,
    `sudo`, global GC.
  - **Kept:** the Downloads copy.
  - **Retained Docker images** (needed to rerun the lab; ≈ 3.5 GB in Docker's storage;
    removal is your decision):
    - `ghcr.io/holo-host/edgenode@sha256:bd6336f1…` (1.36 GB);
    - `openweb-lab/edgenode:main-ed76b36-hc0.7.0` and `:pr152-7d5ce5b-hc0.7.1` (970 MB
      each);
    - `openweb-static-host:m6` (189 MB as stored).
  - **No processes left** (verify step 33).

## 22. Dependency changes

- **npm / Rust:** none.
- **Nix (dev shell):** Caddy 2.11.4, plus the `static-host-image` output (Caddy +
  BusyBox, GPL-2.0: a licence note for D07 if the image is ever distributed).
- **Test-only images:** see `docs/dependency-inventory.md`.

## 23. Git commits (branch `milestone-6-holo-hosting`, after `main` = `d65f668`)

- `20d7fd9` Lab bridge: opt-in bootstrap/relay on a local Docker lab bridge (M6 hosting lab only)
- `527e73d` Cleanup: enforce every class C retention rule, scoped by creation time and expected count
- `4608c06` Hosting: verified static deployment, immutable release store, Caddy, hosted-content verification
- `48b83c3` UI: hosting options stated honestly after a release; welcome copy corrected
- `3c699b0` Lab: OCI static host image, Edge Node + static-host drivers, end-to-end hosting lab
- `29e0e54` Verification: verify-m6.sh
- `7949211` Verification: deterministic CLI fixture check (step 27) without any removal
- `e70f683` Docs: research, ADR 0018 (proposed), hosting specs, security, inventory (**verified commit**)
- (this report, plus a measured correction of one ADR 0018 figure): docs only, after verification

**On `milestone-5-publishing` before integration:**
- `13f61d8` the harness;
- `d65f668` the harness-test fix.

**No commit changes a DNA**, so none is marked [DNA HASH CHANGE].

## 24. Known limitations

- **Mixed versions within one page view during an activation** (measured).
  Release-specific URLs would fix it, which is an owner decision.
- **The publish timeout** with offline authorities (§17).
- **Exact clones verify;** there is no domain binding.
- **No TLS or public exposure.**
- **Rootful Docker.**
- **The hosting CLI is development-only:** no UI deployment. The UI states this.
- **Hosting peer and Edge Node evidence are only as current as their network view;**
  "latest" means latest known.
- **Advisories unresolved.**

## 25. Outstanding owner decisions

1. **ADR 0018** (hosting architecture, provider interface): approve, amend or reject.
2. **Send the Holo enquiry** (draft in `docs/hosting/holo-managed-integration.md` §5)?
   Who signs it?
3. **Browser-level consistency:** release-specific URLs (`/r/<digest>/…` with a redirect,
   or release-scoped asset names). Changes visible URLs or the export format.
4. **Who operates** a production publishing bootstrap/relay and always-on peers (Holo
   Edge Nodes, the owner's own, or both)?
5. **Lab-bridge allowance** (development only): keep as is?
6. **BusyBox (GPL-2.0)** in the image, versus a different health check, before any image
   distribution (with D07).
7. **Public deployment, domains, TLS, abuse handling:** remain closed until the advisories
   are resolved.
8. **Cleanup:** M6 test data (class C) created by this milestone's runs is eligible after
   you accept this report.

## 26. Answers to the twelve questions

1. **Can OpenWeb websites now be hosted independently?** Yes.
   - Any static web server works.
   - With the M6 tooling, the host also verifies the package against the signed release
     first, and checks what it serves.
   - Development preview, command line.
2. **Can they run inside an OCI-compatible hosting workload?** Yes. The reproducible,
   hardened `static-host-image` was tested with two containers, restarts and rollback.
3. **Can the official Holo Edge Node run the existing publishing hApp?**
   - **Holo's official 0.7.1 and 0.7.0 recipes:** yes, unchanged, same network.
   - **The image Holo publishes today (0.6.1-rc.3):** no. It ends up on another DNA
     hash, and the WASM imports are missing.
4. **Can a Holo node independently verify an OpenWeb website release?** Yes, with a 0.7.x
   Edge Node.
   - It retrieves the signed release through its own agent.
   - A host authorised a deployment on that evidence.
   - It cannot verify the website files themselves: it is a Holochain node, not a web
     server. The host's tooling does that.
5. **Is native Holo static website deployment currently available?** No. Closed as not
   planned; no interface.
6. **Can OpenWeb integrate with it using its existing export format?** If it ever
   exists, yes. A SquashFS wrapper of the same files keeps the signed manifest
   unchanged. Nothing to integrate with today.
7. **What remains necessary to deploy to managed Holo Hosting?**
   - Holo's answer on container hosting (API, account, limits, TLS/domains, pricing,
     acceptable use);
   - a published 0.7.x Edge Node image;
   - a provider adapter;
   - owner approval of accounts, costs and public exposure;
   - the advisory fixes.
8. **What remains necessary to validate a physical HoloPort?**
   - the hardware with Holo Node OS;
   - a 0.7.x Edge Node image, or approval to load a locally built one;
   - an isolated LAN segment with a project bootstrap/relay (conflicts with the device's
     auto-updates: an owner decision);
   - permission to run the static-host container under Podman;
   - the evidence list in `research/holoport-compatibility.md` §3.
9. **What remains necessary for one-click hosting inside OpenWeb Studio?**
   - a chosen provider with an API;
   - credential custody outside the browser (the ADR 0007 pattern);
   - launcher endpoints for prepare, deploy, status and rollback, plus hosted
     verification limited to the provider's origins;
   - DNS/TLS;
   - UX for "deployed" vs "hosted (verified at …)";
   - owner decisions on hosting and pricing.
10. **What prevents safe public deployment?**
    - unresolved conductor advisories;
    - no TLS, domains or domain verification;
    - no abuse or takedown process;
    - no rate limiting;
    - rootful lab tooling;
    - no decision on who operates bootstrap/relay;
    - the publish-timeout behaviour with offline authorities;
    - licence (D07) and governance decisions.
11. **Which functionality can be reused rather than built ourselves?**
    - Edge Node (always-on peer), Holo Node OS + Node Manager (fleet);
    - `kitsune2-bootstrap-srv` (bootstrap/relay);
    - Caddy (serving);
    - `hc-http-gw` (optional read-only lookups, untrusted).

    Not reusable, because nothing equivalent exists upstream: release verification and
    the deployment policy, which are OpenWeb's own.
12. **What should be the next development milestone?** A proposal, for your decision:
    - **"Hosted preview inside the app".** Launcher-side deployment to the local
      provider and verified status in the UI, with no new trust protocol.
    - **Alongside:** Holo's answer to the enquiry, and a 0.7.x Edge Node image if Holo
      publishes one.
    - **Fold in** the release-URL consistency decision.

    Public hosting stays out until the advisories are resolved.
