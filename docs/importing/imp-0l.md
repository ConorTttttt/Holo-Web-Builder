# IMP-0L · local acceptance and integration readiness

**Disposition** The importer's native candidates pass every live persistence, restart, revision,
fault, ownership and signed-release gate against the real pinned conductor and launcher. One
importer defect was found and fixed (editor key order). Four IMP-1A requirements follow from
the live evidence. **The real FORM & FIELD and Flowspace fixtures were not available on this
machine**, so every live gate is evidenced on synthetic candidates only. The suite accepts the
private fixtures unchanged (§4). The pinned `verify-m6.sh` run is **FAIL, 31 of 35 required
steps passed**; the four failures are explained in §3 and none is a product regression.
**Production external import remains disabled. Owner review is required.**

## 1. Baseline

| Reference | Commit / state |
| --- | --- |
| `origin/main` | `4374986ad34658ddcee8fab0186173a069bb8259` (M1) |
| `origin/milestone-6-holo-hosting` | `fe6319f6470cc6d0b09b6418067d7a4c7f7351ff` |
| `origin/claude/github-sync-docs` | `646991f32c3a800adf8e3ca02610868f05a6e009` |
| `origin/codex/de1-foundation` (Design Engine baseline) | `333e9d47e4fa3935aa4849e7734e307c8e005353` |
| `origin/codex/imp0-universal-import` (importer checkpoint) | `dd495ddbb046daf16db962ad488e1ab0e0b88f2d` |
| This assignment | `claude/imp0l-local-acceptance`, worktree `/mnt/holochain/ows-imp0l`, from `dd495dd`, sanitised history only. Upstream tracking unset, so nothing can land on another agent's branch. |
| Owner-local unsanitised checkout | `/mnt/holochain/openweb-studio`, `milestone-6-holo-hosting` at `41dda34`, clean. Its file list differs from sanitised `fe6319f` only by the seven local-only security documents (`docs/security/advisory-assessment.md`, `docs/upstream-drafts/*`). No newer development work. Not pushed, not modified. |
| Owner-local sanitised checkout | `/mnt/holochain/openweb-studio-canonical`, branch `integration/m6-with-collab-docs` at `29e0d06`. **One commit not on GitHub** (docs, CI workflow, secret scan; comment-only changes to `verify-m5/6.sh`). Not part of the importer branch. Left untouched for the owner. |
| Owner's running installation | Launcher PID 862104 (`--port 48080`), conductor PID 862227 and bootstrap PID 862204, all under `/mnt/holochain/openweb-studio/.dev`, running since 2026-12-01 22:01 UTC. **Never signalled or contacted.** |

## 2. Pinned environment

| Item | Observed |
| --- | --- |
| Host | Linux 7.0.0-44, 12 CPUs, 30 GiB RAM; `/mnt/holochain` had 596–612 GB free |
| Nix / flake | Nix 2.25.4; `nix develop` gives holochain 0.7.1, hc 0.7.1, Node 24.18.0 |
| Crates and npm | hdk `=0.7.1`, hdi `=0.8.1` (Cargo.lock unchanged since M6); `@holochain/client` 0.21.1; `npm ci` from the lockfile |
| Browser | System Google Chrome 153.0.8010.52 with its sandbox (Playwright 1.65.1, `channel: "chrome"`) |
| Caddy, `/usr/bin/time`, Docker lab images | Present (`/usr/bin/caddy`; `openweb-static-host:m6`, `openweb-lab/edgenode:*`). The system Caddy service was not touched; the tests start their own on loopback. |
| Peak use | Sweettest 4.5 GB RSS (cold build), Playwright ≤ 0.74 GB, isolated import child ≤ 51 MiB on the synthetic input. Minimum observed free memory during verification: ~20 GB. |

## 3. Regression verification (`VERIFY_REQUIRE_CLEAN=1 nix develop -c bash scripts/verify-m6.sh`)

Run `.dev/logs/verify-m6/20261202T110240Z-dd495ddbb046` on the clean `dd495dd` tree. The
result is **FAIL, 31 passed / 4 failed / 0 skipped required; 1 advisory finding**. The run
recorded `clean_at_end: no` because research files under `experiments/imp0l-import-host/` were
created in the worktree while the run was in progress. They are not part of any step's input.

| Step | Result | Counts / evidence |
| --- | --- | --- |
| 01 build, 02 DNA hashes, 03 reproducible, 34 final hashes | PASS | both hashes as approved (§7) |
| 04 Sweettest | PASS | **46 passed**, 0 failed (827 s cold) |
| 05 typecheck, 06 fmt, 07 clippy `-D warnings`, 09 fixtures stable, 10 UI build | PASS | |
| 08 Vitest | **FAIL** → environment | 603 passed, 1 failed, 1 skipped. `lab-bridge.test.ts` asserts launcher refusals but the launcher stops earlier with "ui/dist is missing": step 10 builds `ui/dist` *after* step 08. In a fresh worktree it does not exist yet. Rerun with `ui/dist` present: **13 tests, 12 passed, 1 skipped**. This is the "lab-bridge" Cloud group. |
| 11 Playwright host (M2–M5) | PASS | **67 passed, 3 skipped** (offline-only checks) |
| 12 contract + M4→M5 upgrade | PASS | 9 passed |
| 13–16 smoke ×4, auth regression ×2 | PASS | |
| 17–20 launcher / persistence / portability / publishing, network namespace | PASS | 10 / 13 / 11 / 12 passed |
| 21 feasibility and ordering | **FAIL** → environment | Rust feasibility 4/4 and ordering 4/4 passed. The real-conductor Vitest finished its scenario, then could not write `.dev/logs/m5/feasibility-real.json` (`ENOENT`): that directory is created by `verify-m5.sh` runs, which never happened in this fresh worktree. Rerun with the directory present: **1/1 passed**. |
| 22 verifier CLI on historical release fixtures | PASS | match exit 0; altered files exit 1 with a file issue |
| 23 M3 performance, 24 hosting suites offline (real Caddy) | PASS | hosting: **90 passed, 1 skipped** |
| 25 static host image (reproducible), 26 hosting lab (Docker, Edge Node) | PASS | lab: **17 passed** |
| 27 host CLI fixtures | **FAIL** → repository defect | `openweb-host: --package must be a regular file`. `ui/tests/fixtures/hosting/release-v1-website.zip` matches `.gitignore`'s `*.zip` and was **never committed**. The M5 verification ZIPs were force-added; this one was not. It exists only in the owner's original checkout. With that file copied in read-only (SHA-256 `13804bae…8a57`, not committed): **exit 0**. |
| 28 no lab objects left, 29 npm audit, 31 artifact scan, 32 git history scan | PASS | |
| 30 cargo audit (advisory) | ADVISORY | the same known advisories as M5/M6 (Cargo.lock unchanged). Not resolved. |
| 33 no processes left | **FAIL** → owner's process | The only match is PID 862227, `holochain --piped -c /mnt/holochain/openweb-studio/.dev/dna-1Png_QbXJTmE/c/conductor-config.yaml`. Its parent is the owner's launcher (`--port 48080`, cwd `/mnt/holochain/openweb-studio`), started 2026-12-01 22:01, 13 h before this run. No process from this worktree remained (`pgrep -af ows-imp0l`: none). **The assertion is unresolved by design: the owner's conductor was not stopped.** |

Comparison with the previous Cloud results (587 passed, 9 failed, 9 skipped, 1 unhandled
error): the Caddy (`ENOENT`) and `/usr/bin/time` groups do not occur here; both tools exist and
the hosting suite passed 90/1. The lab-bridge group is the step-08 ordering issue above. No
unhandled error occurred in this run.

**Proposed verification improvements (not applied; separate owner decision):**

- Step 33: scope the check to this checkout, e.g.
  `pgrep -af -- "$(pwd -P)/[.]dev/.*(conductor-config|caddy)"`. Additionally compare against
  the PIDs recorded in each run's `pids.json` files. The current pattern `openweb-studio/[.]dev`
  matches any checkout whose path contains `openweb-studio` (including the owner's live one),
  and misses worktrees whose path does not.
- Step 08: run `npm run build:ui` before Vitest, or make the lab-bridge test build or skip with an
  explicit reason.
- Step 21: have `real-conductor.test.ts` create `.dev/logs/m5/` (one `mkdirSync(..., { recursive: true })`).
- Step 27: commit the synthetic hosting fixture with a `.gitignore` exception, as was done for
  the verification fixtures, after a security review of its contents.

## 4. Live private persistence, restart, revisions and ownership

Opt-in Playwright project `import-live` ([spec](../../ui/tests/e2e/import-live.spec.ts)):

```sh
cd ui && OPENWEB_IMPORT_LIVE=1 npx playwright test --project=import-live
# private real fixtures (never committed):
OPENWEB_IMPORT_PRIVATE=/private/dir OPENWEB_IMPORT_LIVE=1 npx playwright test --project=import-live
#   /private/dir/manifest.json = [{ "name": "FORM & FIELD", "archive": "<zip>", "document": "<member.html>" }, …]
#   or [{ "name": …, "backup": "<verified-candidate>.openweb" }]
```

How the suite works:

- Candidates are produced in Node by the detached importer (`inspectFiles → convertDocument →
  buildBackup`).
- They enter the product only through the existing **Import project** restore (`put_asset` +
  `create_site`). No production route was added.
- It uses two installations with separate state directories, keystores and agents. They share
  only a synthetic publishing test network on a project-owned loopback bootstrap.
- Nothing is mocked.
- Evidence is written to `.dev/t/imp0l-*/evidence.json`, which stays local.

**Results on 2026-12-02:**

- **Host run: 14 passed, 1 skipped** (the offline-only network check) in 60 s.
- **Network namespace** (`unshare --user --map-root-user --net`, loopback only,
  `OPENWEB_EXPECT_OFFLINE=1`): **15 passed** in 1.0 min.
- Zero external requests, CSP violations, page errors or JS dialogs in either run (asserted
  after every test).

Earlier iterations of the suite failed on test defects, not product defects:

- a publishing seed the launcher correctly refuses;
- Node-side API calls ending the page's single session;
- a button that exists only with unsaved changes;
- the wrong DTO field for the asset locator.

They also surfaced the real defect in §6.

Synthetic candidates:

| Candidate | Image slots / stored / placeholders | Diagnostic codes | Static digest |
| --- | --- | --- | --- |
| `synthetic-complete` | 2 / 1 (two slots share one digest) / 0 | CSS_CONDITION, CSS_VALUE_UNSUPPORTED, FONT_FALLBACK, GRID_TO_COLUMNS, LANGUAGE_EXPORT_ONLY, LINK_STYLE_APPROXIMATED, RASTER_EXTRACTED | `54b8b017…6157` |
| `synthetic-missing-image` | 2 / 1 / **1** | the above + IMAGE_PLACEHOLDER, MISSING_LOCAL_RESOURCE | `c2a4a677…f1f0` |

| Gate | Result (both candidates) |
| --- | --- |
| New **private** website | One site record per import. `publish/state`: `publicSite = null`, 0 releases. |
| Native components editable | Heading text and selection edited through the real properties panel, then saved. |
| Validated images persisted | Canvas images with `data-asset` decode in the browser. Stored digests equal the candidate's. |
| Missing images identifiable | `[data-ow="image"]:not([data-asset])` count = candidate placeholders (1). `IMAGE_PLACEHOLDER` + `MISSING_LOCAL_RESOURCE` diagnostics. |
| No phantom changes after import | "All changes saved" immediately after import (required the fix in §6) |
| Save, reopen | The project read back from Holochain (exported editable backup) is **byte-identical** to the candidate project JSON |
| Launcher **and** conductor restart | Fresh browser, restarted launcher and conductor: both websites, two revisions each, identical canonical data and images |
| Second revision, restore earlier | History → restore the imported revision → third revision; heading back to the source text; project JSON **byte-identical** to the candidate; image digests equal |
| Deterministic static output | Restored revision's export digest = Node generation from the candidate. Two exports byte-identical. |
| Editable backup export → second installation | Agent B imports A's backup: canonical data equal, edit and save (2 revisions) |
| Independent ownership | B's site action hash and `siteId` differ from A's. Publisher keys differ. A unchanged (3 revisions). B loading A's site record: `NOT_FOUND`. B saw none of A's private websites. |

## 5. Interruption recovery and idempotency (all against the live conductor)

| Fault (injected on the launcher's typed endpoints, or SIGKILL of our own child) | Observed |
| --- | --- |
| `assets/put` connection reset | Dialog "did not finish". Try again → **exactly 1** website. |
| `sites/create` reset before reaching Holochain | Try again → **exactly 1** website |
| `sites/create` committed, **response lost** | Try again with the same attempt → **exactly 1** website, 1 revision (`create_site` is idempotent by `siteId`). **The UI said "No website was added" although one had been committed** (IMP-1A requirement). |
| Double activation of Confirm | 1 create request, **1** website |
| Abandoned import (images stored, create refused, Cancel) | 0 websites. The stored image entries remain readable in the agent's private chain; here deduplicated against identical earlier bytes. There is no listing or removal path for unreferenced images in the product (existing restore behaviour, documented in M4). |
| Conductor SIGKILL while storing images | Honest failure. After a full restart a fresh import adds **exactly 1**. All 7 existing websites keep their revision counts. |
| Launcher SIGKILL after the commit | After restart: **1** website ("1 saved version"). Retrying in the same dialog is refused because the session ended. It is not duplicated, but the text again says "No website was added" (IMP-1A requirement). Reloading and importing again is a new, deliberate copy (new attempt). |
| Other window with unsaved edits during all faults | The edits are kept through every restart. The window reports "Connection ended… Your changes are kept". It reconnects in place and saves (2 revisions). No duplicate website names anywhere. |

Finding: the launcher allows **one session at a time**. Any second window or API client ends
the first window's session. The import dialog must reconnect in place like the editor's Save
does (IMP-1A requirement).

## 6. Defect found and fixed in the detached importer

Imported websites opened as **"Unsaved changes"** and prompted on leave without any edit. The
converter wrote attributes as `{"id","data-ow",…}`, while the editor serialises
`{"data-ow",…,"id"}`. The validator preserves attribute key order, and the editor's dirty key
compares exact JSON. IMP-0R's `deepEqual` checks ignore key order and could not see this. The
fix is `editorKeyOrder` in `ui/src/importing/convert.ts`: `data-ow` first, `id` last, the rest
unchanged. The editor-loaded snapshot is now byte-identical to the candidate (4,537 bytes), and
the live suite asserts "All changes saved" after every import. The fix is in the detached
importer only; validator, editor, formats and DNAs are unchanged. The real fixtures must be
rechecked, since they may carry other attribute combinations.

## 7. Product DNAs (rebuilt, not inferred)

| DNA | Rebuilt here (step 01, 02, 34) | Approved (`scripts/verify-m6.sh`) | Reproducible (step 03) |
| --- | --- | --- | --- |
| Website | `uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I` | identical | identical from an independent clean rebuild |
| Publishing | `uhC0kWmDqBXtUB8gxlMFlWfhg-xXMtBThuhB1vLe7CE8iXS_ZGTDs` | identical | identical |

These were built in `/mnt/holochain/ows-imp0l`, a different path from the M6 build, which also
confirms ADR 0005's path independence. Reproduce:
`nix develop -c npm run build:happ && nix develop -c hc dna hash dnas/site_builder/workdir/site_builder.dna && nix develop -c hc dna hash dnas/publishing/workdir/openweb_publishing.dna && nix develop -c bash scripts/check-dna-reproducible.sh`.
No file under `dnas/`, `workdir/`, the Cargo lock or build flags changed in this branch.

## 8. Signed release

- An imported (restored) revision was released on the synthetic network by agent A.
- The release digest equals the candidate's deterministic static digest.
- Agent B retrieved it over the network and verified the exported files: `files-match-authorised-release`.
- All five verifiable properties were `verified`.
- B's evidence download contains no private name or text.
- Historical signed-release fixtures: step 22 passed, as did the verifier unit and fixture tests
  in step 08's 603. No release fixture or verification fixture changed (`git diff` empty).

## 9. Renderer and execution boundary

- [Renderer profile proposal](../adr/renderer-profile-proposal.md). Both "canvas follows v1"
  (Option A) and "profile 2 export" reach exact horizontal parity on the synthetic fixture at
  all six widths. v1 is unchanged: −16 / +32 px at ≥ 1,024 px. FORM & FIELD overflow needs
  the private fixtures.
- [Execution boundary](execution-boundary.md):
  - The browser worker fails at start-up.
  - The launcher-hosted isolated process prototype passed every hostile probe: no network, no
    env, no filesystem, kernel OOM, deadline, cancel, descendants, flood, stale and fake artifact.

## 10. Acceptance register

| Gate | Status |
| --- | --- |
| Reconciled local and remote baseline | **Verified** (§1) |
| Pinned environment incl. Caddy, `/usr/bin/time` | **Verified** (§2) |
| Baseline `verify-m6.sh` | **FAIL 31/35.** Three failures are fresh-checkout environment or repository defects, each passing when its precondition is supplied. Step 33 is the owner's conductor (unresolved by design). |
| Real FORM & FIELD / Flowspace fixtures | **Blocked**: `openweb-imp0l-private-fixtures.zip` not present on this machine (searched `/` and `/mnt/holochain`) |
| Live create (private), editable, images, placeholders | **Verified, synthetic** |
| Save, reopen, restart, second revision, restore | **Verified, synthetic** (byte-identical) |
| Backup export, second installation, independent ownership | **Verified, synthetic** |
| Faults: asset, create, response lost, double confirm, conductor, launcher | **Verified, synthetic.** No duplicates; wording defect recorded. |
| Unreferenced images after abandonment | **Documented** (remain private; no removal path) |
| Existing websites and unsaved work unaffected | **Verified** |
| Signed release, independent peer, historical fixtures | **Verified** |
| Both DNAs rebuilt and equal to approval | **Verified** |
| Renderer profile | **Proposed**; synthetic parity measured; real-fixture overflow pending |
| Production execution boundary | **Proposed**; Linux prototype measured; macOS/Windows designs untested |
| IMP-1A scope | **Proposed** ([plan](imp-1a-plan.md)) |
| Production external import | **Not enabled.** Awaiting owner review. |

## 11. Owner decisions and blockers

1. Supply `openweb-imp0l-private-fixtures.zip` on this machine (or name its path) so the live
   suite, the byte-exact round trip and the renderer harness can run on FORM & FIELD and
   Flowspace.
2. Approve or reject the step-33 / 08 / 21 / 27 verification fixes (§3).
3. Renderer: Option A now (no persistent change) and/or profile 2 with the DE-1 envelope (a DNA
   change), and the placeholder policy.
4. Execution boundary: approve the launcher-hosted process for IMP-1A; packaging (D03)
   determines the macOS/Windows adaptor.
5. IMP-1A scope and its four required fixes ([plan](imp-1a-plan.md)).
6. The unpushed local commit `29e0d06` in `openweb-studio-canonical`: push, merge or discard (not touched here).
