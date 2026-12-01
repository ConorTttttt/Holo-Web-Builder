# Milestone 5: architecture approval gate

- **Date:** 1 December 2026
- **Status:** **stopped at the architecture gate. Your approval is needed** before the
  final publishing integrity schema is committed or any user database is touched (§9).
  No product DNA, zome, hApp, UI or user data has changed.
- **Checkout:** `/mnt/holochain/openweb-studio`.
  - `main` = M4 (tag `m4-portability-and-export`).
  - Gate work on branch `milestone-5-publishing` (local; nothing pushed).

## 1. Executive summary

**Recommendation: option B.** Keep the M4 website DNA exactly as it is. Add a **separate
publishing DNA, in its own app, under the same agent key** (ADR 0014).

**Why A (extend the website DNA) does not work here:**
- **History.** A new integrity type makes a new DNA, hence a new cell and an **empty
  chain**. The signed M4 history could not move with it; only the latest content
  could, via a backup.
- **Visibility.** Each installation's website DNA already has its **own random network
  seed**: a network of one. Releases written there would reach nobody.
- **Privacy.** Fixing that needs a shared seed. Everyone's private draft *activity
  metadata* (who, when, which type, how many) would then go to a shared network, hosting
  providers included.

**Why B works — measured on synthetic data:**
- **History preserved.** The full signed M4 chain is byte-identical: every action hash,
  signature, action and entry, through:
  - adding the publishing app;
  - publishing;
  - restarts;
  - disable/enable rollback;
  - reopening with the **unmodified M4 launcher**.
  This holds in Sweettest **and** on a real data directory created by the real M4
  launcher and the pinned binary.
- **Atomic.** One publication is **one atomic commit** in the publishing cell. The
  website cell is only read. Interrupting at any stage commits nothing. Retries replay.
  A stale previous release is refused. Two simultaneous attempts: exactly one commits.
- **Integrity layer.** It refuses forged or malformed releases, cross-site and
  cross-owner references and links, and updates and deletes, with the coordinator
  bypassed.
- **Two agents.** A second agent retrieves the release in about 4 s, with the correct
  author and digest. It finds **no** website records, and **no** private binding content.

**Also done:**
- M4 re-verified (27/27), merged into `main` (fast-forward) and tagged.
- The 52 approved test directories removed (3,281 MB).
- The authenticity threat model, the three research documents and ADR 0015 written.
- A patched 0.7.x conductor candidate (`noq-proto` 1.5.0) built from official source and
  regression-tested in isolation. **Not adopted.**

**Findings worth your attention:**
1. **Rollback must never be an uninstall.** In 0.7.1, uninstalling an app deletes its
   cell databases. Disable is safe (tested).
2. **Holochain 0.7.2-rc.0 exists** (29 Nov). Its lockfile carries `noq-proto` 1.5.0, but
   it is a release candidate, so it was not used. No 0.7.x fixes the SQLite advisory.
3. **The admin `dumpFullState` API returns capability secrets.** My first comparison
   wrote a dump containing a synthetic, revoked session secret to a git-ignored log. I
   deleted it immediately, and the test now keeps dumps in memory only.
4. **Linearity of release history is not globally enforceable by default.** An
   alternative coordinator could branch it. I propose an agent-activity rule to test
   after approval (ADR 0014 §7); until it is proven, the limitation is documented.

## 2. Integration and owner decisions applied

| Item | Action | Evidence |
|---|---|---|
| Baseline | Branch `milestone-4-portability`, clean. `main` (`30149f9`) a strict ancestor (8 behind, 0 ahead). Worktree `.dev/m3-baseline` only. No design or frontend agent work found | `git status`, `git worktree list` |
| Verification before merge | `verify-m4.sh`: **27/27 steps exit 0**. Sweettest 36; Playwright 56 passed + 2 skipped; Vitest 405; contract 7; smoke ×6; auth ×2; offline suites | `.dev/logs/verify-m4-premerge-m5/` (M4's own logs preserved as `verify-m4-as-reported/`) |
| Integration | `git merge --ff-only`, annotated tag **`m4-portability-and-export`** on `a26318d`; nothing pushed | `git tag` |
| Authorisation | Recorded verbatim: `docs/plan/2026-12-01-milestone-5-authorisation.md` | |
| Decisions | Recorded: `DECISIONS.md` §A2 | |
| Formats | No change | |
| Revision index | Not implemented. Listing performance work **not started**: it would distract from the gate (baseline and linear scaling remain as in M4 §11) | |

## 3. Cleanup (approved scope only)

**Checks before deletion:**
- The current set was **exactly 52** directories `.dev/{r,t}/*/c`: the 20 pre-merge
  directories from the M4 report, plus 32 later ones. None of them was in the earlier
  approved 45.
- Every resolved real path matched `/mnt/holochain/openweb-studio/.dev/{r,t}/<id>/c`.
- **No symbolic links**, at the top level or inside.
- **No process** referenced them, by command line, working directory or open files.
  No holochain or lair process was running.

**Contents:**
- 44 conductor directories (`conductor-config.yaml`, `conductor.log`, `databases`, `ks`);
- 8 synthetic placeholders written by `ui/tests/e2e/transition.spec.ts` ("previous
  milestone data (synthetic)").

**Preserved first** in `.dev/logs/cleanup-m5/` (444 KB):
- 88 conductor logs and configs;
- the exact list (`approved-52.txt`), sizes, and a file inventory.
`launcher.log` and `state.json` beside each directory were kept.

**Removed:** 52 directories, **3,281 MB**. Disk went from 642 to 645 GB free.

**Not touched:**
- the Downloads recovery copy;
- developer databases (none exist in this checkout);
- `.dev/m3-baseline`.

**Proposed retention policy:** `docs/test-data-retention.md`.
- Seven data classes.
- A standing rule, for your approval, for disposable test conductors after each accepted
  milestone. It keeps the same checks, and logs are preserved first.

## 4. The architecture decision (ADR 0014; for approval)

| Question in the brief (§5) | Finding |
|---|---|
| Multiple DNA roles within the hApp | Supported for **new** installs. Roles are fixed after install (no add-role API) |
| Adding a publishing role to an existing installation | **Not possible in place.** The two-role reinstall deletes data (uninstall deletes the DBs). `UseExisting` is deprecated in 0.7. **A second app works additively** |
| Reusing the existing private website cell | Yes: it stays where it is, unchanged; publishing only reads it, through the existing M4 functions |
| Agent identity across roles | `installApp(agent_key = existing)`: same key, measured. Only an identical cell is refused |
| Database compatibility | Per-DNA stores. The website database is never written by publishing. Real data directory: 14 signed records identical |
| Installation and upgrade | Additive install of `openweb_publishing` at first M5 start. No migration or reset |
| Rollback | **Disable** the publishing app (tested; persists across restart). The unmodified M4 launcher reopens the directory (tested). Never uninstall |
| Public site ownership | `PublishedSite` author = owner. Releases and links must have the same author (integrity, tested) |
| Private workspace-to-public-site binding | Private `PublishBinding` in the publishing cell, with a 256-bit nonce against known-content confirmation. It survives restarts and drives recovery |
| Cross-cell coordination | Read the website cell, then **one** write call to the publishing cell. No cross-cell transaction is needed. The failure points are analysed in ADR 0014 §5 |
| Failure recovery | Interruption at any stage: nothing committed (tested at 4 points). Lost response: same `op_id` replays (tested) |
| Network isolation | Website DNA keeps a per-installation seed. The publishing DNA uses one shared seed (test seed only). B never joins A's website network (tested) |
| Hosting providers (later) | Join the publishing DNA only; they never see any draft metadata |

**Proposed final schema** (ADR 0014 §7; **not committed**):

| Record | Visibility | Fields |
|---|---|---|
| `PublishedSite` | public | `schema_version` |
| `Release` | public | site, previous, manifest format, digest algorithm, 32-byte SHA-256 manifest digest; **no locator** |
| `PublishBinding` | private | nonce, op id, private website id, private revision, public site, release |
| `SiteReleases` | public link | — |

The `CapGrant` self-delete rule (ADR 0004) is kept.

The ADR separates **distributed invariants** from **coordinator policies**: deduplication,
one site per website, stale detection, and no publishing of an unconfirmed revision.

## 5. Feasibility evidence

The DNA is **synthetic** (not the final schema). Website DNA unchanged:
`uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I`. Feasibility DNA:
`uhC0kls171ATWzO0jEx9dUOKOHAByvUL08GeIlqGV3kiiJaTsmQB0`.

**Gate verification:** `nix develop -c bash scripts/verify-m5-gate.sh`. **13/13 steps exit
0.** Each feasibility suite ran 3 times.

| Step | Exit | Wall | Peak RSS |
|---|---|---|---|
| 01 build hApp | 0 | 2 s | 260 MB |
| 02 website DNA hash unchanged | 0 | 0 s | 18 MB |
| 03 feasibility build | 0 | 1 s | 220 MB |
| 04 fmt / 05 clippy (`-D warnings`) | 0 / 0 | 0 / 1 s | — |
| 06 Sweettest ×3 (4 tests each) | 0, 0, 0 | 57 / 44 / 45 s | 3.0 / 2.5 / 2.5 GB |
| 07 real launcher + conductor ×3 | 0, 0, 0 | 12 / 11 / 11 s | ≤ 479 MB |
| 08 website DNA hash final / 09 product tree untouched | 0 / 0 | 0 s | — |

What each test proves is in ADR 0014 §6. The key numbers:

| Measurement | Value |
|---|---|
| Real M4 data directory (pinned binary) | 14 signed website records identical; publishing chain 9 records; data directory 127 MB |
| Same, with the publishing phase run by the advisory candidate binary | identical; pinned M4 launcher reopens afterwards |
| Records per first publication | 4 in one commit (site, release, link, binding); later publications 3 |
| Second agent sees the release | 3.95–4.15 s after commit (4 runs) |
| Simultaneous publications | 1 committed, 1 refused (`HeadMoved`); 3 runs |

**Not covered by the feasibility work** (planned after approval):
- the final schema and its full adversarial suite;
- agent-activity linearity;
- launcher endpoints, UI and the verifier;
- offline publication in the network namespace;
- Playwright.

## 6. Conductor advisories (`security/advisory-assessment.md` §6)

- **Upstream.**
  - 0.7.1 is the latest stable release.
  - **0.7.2-rc.0** (29 Nov) is a release candidate. Its branch lockfile has
    `noq-proto` 1.5.0 and still rusqlite 0.37.
  - It was not used.
- **Candidate.**
  - Built from the **unmodified** official 0.7.1 crate (268 files verified) with our
    lockfile. **Not a fork; not adopted.**
  - Binary contents: `noq-proto` **1.5.0**, iroh 1.5.0, kitsune2 0.5.4. SQLite is still
    3.46.1. UDP still binds all interfaces.
- **Regression with the candidate:**
  - smoke, host and namespace: pass;
  - auth regression: pass;
  - contract: 7/7;
  - Playwright launcher, persistence and portability: 32 passed, 2 skipped;
  - database round trip, pinned → candidate → pinned: pass.
- **Recommendation.**
  - Wait for **0.7.2 stable**, then re-assess.
  - The candidate is viable only with your approval of a self-built conductor.
  - Public networks stay prohibited.
- **Upstream draft 05** has been revised for your review. It contains no reproduction
  details and **has not been sent**.

## 7. M3 benchmark worktree

- `.dev/m3-baseline` is at `30149f9` = tag `m3-private-persistence`.
- Its patch is byte-identical to the committed `scripts/m4-baseline-instrumentation.patch`.
- `scripts/m4-revision-bench.sh` re-creates the worktree when it is absent.
- **Reproducibility is therefore recorded.** It is **kept** as you instructed. Removal
  (5.7 MB, plus a rebuildable 526 MB target) is proposed.

## 8. Authenticity research (supplementary requirement)

| Deliverable | Content |
|---|---|
| `docs/security/website-authenticity-threat-model.md` | 22 threats: what M5 mitigates (signed attribution, file integrity, no silent rewrite, no cross-owner release, no private leak) and what needs later capabilities |
| `docs/research/openweb-trust.md` | Established standards (sources read 1 Dec 2026: VC 2.0 and Bitstring Status List, RFC 8555/8657/9162/4033, WebAuthn L3, SRI, Rekor, Safe Browsing v5) vs OpenWeb proposals |
| `docs/research/domain-verification.md` | ACME-style challenges bound to site and key; independent verifiers; time-limited VC attestations; no network in validation; expiry, reassignment, DNS compromise |
| `docs/research/decentralised-threat-intelligence.md` | Sybil, false-report and privacy constraints; hash-prefix lookups; no global score; recommendation to defer |
| ADR 0015 | Future trust records live in separate DNA(s) and reference the `PublishedSite`. **No speculative fields in M5.** The verifier reports 8 properties separately and establishes only the 3 that M5 can prove |

**Other findings:**
- The pages read show no DPKI or Deepkey for Holochain 0.7; key rotation must not be
  assumed.
- Holochain issues warrants for invalid data, but automatic blocking is documented as a
  future feature.

## 9. Decisions requested at this gate

1. **Approve ADR 0014** (option B1: separate publishing DNA and app, same agent).
   This replaces the single-DNA default T03 for publishing.
2. **Approve the proposed final schema** (ADR 0014 §7), including:
   - no display name in `PublishedSite`;
   - no locator in `Release`.
3. **Approve ADR 0015:** the boundary for future trust DNAs, and the verifier's
   property-by-property output.
4. **Linearity:** prototype the agent-activity rule (and keep it only if proven), or
   accept "linear under the official coordinator; branches detectable" as the M5
   guarantee.
5. **Publishing network seed for development:** a random test seed per test run, and one
   fixed seed for a developer's local multi-agent demo (both loopback-only).
6. **Retention policy** (`docs/test-data-retention.md`) and removal of `.dev/m3-baseline`.
7. **Advisories:**
   - wait for 0.7.2 stable (recommended), or approve the self-built candidate for
     isolated use;
   - approve or amend upstream draft 05 (not sent).
8. **Still open:**
   - audience (D01);
   - licence (D07);
   - governance (D09);
   - identity recovery and rotation (it blocks trust work);
   - encryption at rest;
   - packaging.

## 10. Plan after approval (rest of Milestone 5)

1. `dnas/publishing/` integrity zome with the approved schema, in its own commit marked
   **[NEW DNA]**. Record its hash. The website DNA hash is asserted unchanged.
2. Coordinator, plus the Sweettest suite: the list in brief §17, built from the
   feasibility tests and including restart, two-agent, adversarial and concurrency
   cases.
3. Launcher:
   - additive install of `openweb_publishing`, with a separate state binding;
   - narrowly listed grant functions;
   - typed endpoints with payload limits;
   - typed errors.
4. Verifier: `openweb-release-verification/1` as a CLI and library, independent of the
   editor. Vitest covers altered, missing and unexpected files, and invalid digests.
5. UI, following the design system:
   - review dialog bound to revision and digest;
   - privacy explanation;
   - progress and errors;
   - release history;
   - the distinct states (saved / exported / committed locally / observed by a peer /
     hosted).
6. Playwright: two real agents, offline commit in the namespace, interruption and
   recovery, keyboard access.
7. Full regression run (M1–M4); final report.

## 11. Resource usage and host safety

**Resources:**
- **Peak memory:** Sweettest about 3.0 GB; real-process tests under 0.5 GB; candidate
  build 2.1 GB (`CARGO_BUILD_JOBS=6`). System memory was not sampled continuously during the gate run. After it, 23.5 GB of 30.5 GB was available.
- **Disk:**
  - `target/` 17 GB (+1 GB: feasibility test builds);
  - `.dev/t` 2.5 GB, from today's verification runs (new disposable data, class C);
  - candidate binary 96 MB;
  - candidate build tree in the session scratchpad (outside the repository; temporary).
  - Free: 638 GB.
- **Network:** two web lookups and fetches of public upstream pages (Holochain release
  PR and changelog, standards specifications), with no project data sent. No
  downloads; offline cargo builds only.

**Host safety:**
- Only project processes were started. None remain (`pgrep holochain`: none).
- No sudo, no system configuration change, no global GC.
- Nothing pushed; no upstream contact.

## 12. Git commits (branch `milestone-5-publishing`)

| Commit | Content |
|---|---|
| (1) | Docs: M5 authorisation recorded verbatim |
| (2) | Experiment: synthetic publishing feasibility DNA, Sweettest and real-process tests, `verify-m5-gate.sh` (**no product DNA change**) |
| (3) | Docs: ADRs 0014–0015, threat model, research, retention policy, advisory §6, upstream draft 05 rev. 2, DECISIONS, CLAUDE, architecture and schema pointers, inventory, this report |
