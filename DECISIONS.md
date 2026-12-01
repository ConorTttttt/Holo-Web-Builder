# OpenWeb Studio — decision register
Version 0.2 | 30 November 2026 | Owner decisions recorded; technical defaults subject to plan approval

This register supersedes the v0.1 decision questionnaire. Confirmed choices are constraints; provisional defaults are reversible proposals; open decisions are not delegated to Claude Code.

## A. Owner decisions
| ID | Topic | Status | Position / gate |
|---|---|---|---|
| D01 | Target audience | OPEN | General public was selected but explicitly qualified as undecided. Design for non-technical users; validate audience before MVP positioning, templates and onboarding specialisation. |
| D02 | Website capabilities | CONFIRMED | Static websites first; blogs/CMS, commerce, forms with server processing, accounts and dynamic apps later. |
| D03 | Delivery | CONFIRMED | Desktop first, browser later. Local browser-based dev UI is permitted; select first desktop OS and wrapper after proof. |
| D04 | Decentralisation | CONFIRMED | Decentralised core with optional managed services. No mandatory central provider/account for editing, backups or export. |
| D05 | Hosting implementation | PROVISIONAL | Portable static export and independent Caddy/test host first; no actual external hosting or purchase without approval. **M6:** independent verified hosting (Caddy, OCI) implemented as a development preview; Holo route in ADR 0018 (proposed). |
| D06 | Collaboration | CONFIRMED | Single-user editing first. Private drafts and explicit public release metadata are proposed technical defaults; no CRDT integration initially. |
| D07 | Software licence | OPEN | Shortlist Apache-2.0 and AGPL-3.0. Review compatibility, distribution and contribution policy before selecting; no public release until approved. |
| D08 | Development environment | OPEN | Claude inspects actual OS, toolchain, repo, disk, permissions and dependency/network access; propose supported setup, do not guess host. |
| D09 | Long-term ownership / governance | OPEN | No assumption of cooperative, foundation or commercial ownership. Decide before formal external contribution/governance or commercial commitments. |
| D10 | Working name | PROVISIONAL | OpenWeb Studio is a placeholder; no trademark or domain clearance performed. |

### A1. Owner decisions recorded in Milestone 4 (30 November – 1 December 2026)
| Topic | Decision |
|---|---|
| Schema additions | `AssetSalt`, `restored_from` and `op_id` **approved** (documented in security/private-data.md) |
| M3 branch | Approved for local integration: fast-forwarded into `main`, tag `m3-private-persistence`; nothing pushed |
| Recovery copies | Downloads recovery copy **retained** until explicitly approved for deletion; previous conductor databases kept |
| Test data cleanup | The 45 identified disposable test-conductor dirs (3,013 MB) **approved and removed** (logs and configs preserved); awaiting approval: 20 dirs (1,209 MB) from the M4 pre-merge verification and 32 (2,072 MB) from later M4 test runs |
| Conductor advisories | Pinned 0.7.1 allowed for isolated development and synthetic tests only; **no public network**; no 0.8 prereleases; no dependency changes to silence scanners (assessment: security/advisory-assessment.md) |
| Encryption at rest | **Open**; no custom encryption in M4 |
| Revision performance | Coordinator-only optimisation approved and preferred; **no new integrity entry type without further approval** |
| Formats | `.openweb` extension and internal names are reversible engineering decisions |

### A2. Owner decisions recorded in Milestone 5 (1 December 2026)
Verbatim authorisation: `docs/plan/2026-12-01-milestone-5-authorisation.md`.

| Topic | Decision | Applied |
|---|---|---|
| M4 | **Accepted.** Coordinator-only performance work approved. `milestone-4-portability` approved for local integration | `verify-m4.sh` 27/27 re-run, then fast-forward of `main`; tag `m4-portability-and-export`; nothing pushed |
| Project format | `.openweb` extension and versioned format **approved**. Keep backward compatibility; no unnecessary format change in M5 | No format change |
| Cleanup | The 52 disposable M4 test-conductor dirs (≈3.3 GB) **approved and removed** after the checks (paths, symlinks, processes, contents). Logs and configs preserved in `.dev/logs/cleanup-m5/` | Done: 52 dirs, 3,281 MB |
| Recovery copy, developer databases | **Retain** | Untouched |
| M3 benchmark worktree | **Retain** until reproducibility is confirmed and patches recorded | Kept. Reproducibility confirmed (gate report §7); release proposed |
| Revision index entry | **Not now.** A new integrity entry type needs separate approval | Not implemented |
| Conductor advisories | Pinned conductor for isolated dev only. Investigate a compatible 0.7.x with `noq-proto` ≥ 1.5 in a separate environment. **No unofficial fork, no unstable release, no upstream contact** without approval. Prepare the disclosure draft | Candidate evaluation (gate report §6); draft 05 revised, not sent |
| Publishing architecture | Option B provisionally favoured. **Gate: approval needed** before the final publishing integrity schema or any change to user databases | ADR 0014 **proposed**. T03 below is unchanged until approved |
| Website authenticity ("OpenWeb Trust") | Research and threat model only; no implementation beyond signed publication and verification | ADR 0015 **proposed**; research docs |

### A3. Owner decisions recorded in Milestone 5 implementation (1 December 2026)
Verbatim: `docs/plan/2026-12-01-milestone-5-implementation-authorisation.md`.

| Topic | Decision | Applied |
|---|---|---|
| ADR 0014 | **Approved:** separate publishing DNA in its own app, same agent key; website DNA, seeds, agents, history and assets preserved | Implemented (`dnas/publishing/`, app `openweb_publishing`). Supersedes T03 for publishing |
| Publishing schema | **Approved** minimal schema; no display name, no hosting locator; no domains, credentials, hosting or assessments | Implemented. Explicit `protocol` (DNA property) and `schema_version` |
| ADR 0015 | **Approved in principle:** future trust records in separate, versioned protocols and DNAs; verifier reports separate properties | ADR 0017; no trust or identity entry types |
| Release ordering | Prototype a stricter rule; adopt only if reliable and reasonably scalable | **Adopted** (ADR 0016) with measured costs and documented limits |
| Retention policy | **Approved** with boundaries (positively identified disposable data only; keep failure evidence, benchmarks, patches, fixtures; never developer databases, active conductor data or the Downloads copy) | `docs/test-data-retention.md` marked approved |
| `.dev/m3-baseline` | **Removal approved** after reconstruction check | Reconstruction verified; removed with `git worktree remove` (5.2 MB) |
| Conductor | Keep Holonix 0.7.1; **do not adopt** the self-built candidate; wait for an official stable release; draft 05 for human review, not sent | Candidate kept for evaluation only; advisory-assessment.md §6–7 |
| Diagnostics | Follow up the `dumpFullState` incident; allowlisted diagnostics only; regression tests | `docs/security/diagnostic-data.md`; scanner + tests |

**Reversible engineering decisions made in M5** (routine; listed for review):
- **Default publishing network:** local-only (private random seed per installation).
  Synthetic test networks need explicit flags.
- **Peer status** comes from signed validation receipts.
- **Confirmation tokens** live in launcher memory for 10 minutes, and are invalidated by
  a restart.
- **Publishing language:** not stored. The release-history export regenerates the files
  and checks the fingerprint, asking for the language if it differs.

### A4. Owner decisions recorded in Milestone 6 (1 December 2026)
Source: the owner's Milestone 6 brief given in the session. **It is not stored verbatim in
`docs/plan/`;** this table summarises its decisions.

| Topic | Decision | Applied |
|---|---|---|
| M5 | **Accepted in principle**, subject to fixing the verification harness and a clean full run; then integrate into `main` non-destructively, tag `m5-verifiable-publishing`, branch for M6; nothing pushed | Harness fixed (all verify scripts); run 1 FAIL (my test leak, reported), run 2 **PASS 30/30** clean at `d65f668`; `main` fast-forwarded to `d65f668`, tag created there; branch `milestone-6-holo-hosting` |
| Hardware | No physical HoloPort; a virtual lab on this machine; no purchases | Docker lab (`docs/hosting/virtual-hosting-laboratory.md`) |
| Hosting strategy | Holo Hosting is the preferred managed candidate; stay compatible with independent hosts and plain static servers; no lock-in | ADR 0018 (proposed) |
| Existing architecture | Both DNAs, agents, histories, formats, fingerprints, verifier and security controls preserved; **no new hosting DNA** | No DNA, zome or format change (DNA hashes asserted) |
| Media Core / MoQ | Deferred; not a dependency | Not used |
| Advisories | Keep the Holonix 0.7.1 pin; the self-built candidate is not the default; isolated networks only; draft 05 not sent | Unchanged |
| Cleanup | The 98 disposable M5 test dirs (~8.9 GB) **approved** under the retention policy; the Downloads copy is kept | **Done:** 98 of 98, 8,891 MB; evidence `.dev/logs/cleanup-m6/` |
| External services | No accounts, payments, public deployment, upstream contact | None. The Holo enquiry is drafted, **not sent** |

**Reversible engineering decisions made in M6** (routine; listed for review):
- Docker (rootful system daemon, the user is in the `docker` group) for the lab. Rootless
  runtimes are not installed and would need system packages.
- `--lab-bridge` / `allowLabBridge`: a local Docker lab-bridge gateway is accepted as a
  bootstrap/relay address in **development** only (security boundary note in the M6 report).
- Caddy 2.11.4 from pinned nixpkgs, added to the dev shell, and the `static-host-image`
  flake output (non-root, read-only).
- Edge Node 0.7.0/0.7.1 images **built locally** from Holo's unmodified official recipes
  for testing. They are not published and not a dependency.
- Hosting statuses and the provider catalogue (`shared/hosting-providers.ts`).

**Open (owner):**
- ADR 0018 approval.
- Whether to send the Holo enquiry.
- Whether to stabilise browser-level consistency during activation with release-specific
  URLs. That changes the hosting layout, or the export format.
- Who would operate a production publishing bootstrap/relay.
- Public deployment, domains and TLS (D05 stays PROVISIONAL).
- Whether to run extra containers on a Holo Node.

## B. Reversible engineering defaults (review at plan gate)
| ID | Decision | Default / rationale |
|---|---|---|
| T01 | Editor | GrapesJS core + React/TypeScript/Vite; JSON round-trip spike; no Studio SDK. |
| T02 | Holochain | Official compatible 0.7.1 family as verified 30 Nov 2026; recheck and pin coherent versions at setup. |
| T03 | Persistence | Private website data: one DNA, one integrity/coordinator pair (unchanged). **Public releases: a separate publishing DNA and app under the same agent (ADR 0014, approved M5).** |
| T04 | First public proof | Two real agents share only public release records; independent static server delivers files. |
| T05 | Assets | Local small image fixtures and portable archive; no IPFS/S3/cloud required. |
| T06 | Contracts | Typed adapters, stable IDs, bounded inputs, versioned editable backup and manifest. |
| T07 | Tests | Real conductor and multi-agent validation via compatible supported APIs/harness, plus unit/UI tests. No default Tryorama (no longer officially supported). |
| T08 | Repo | Preserve official scaffold and lockfiles; private/local development, no new service without reason. |
| T09 | Collaboration implementation | Single writer now; future CRDT investigation, not a proof dependency. |
| T10 | Packaging | Desktop-first after core proof; evaluate official packaging options, select OS with owner. |
| T11 | Privacy | Private by default, intentional publish, no mandatory telemetry; public metadata is not guaranteed erasable. |

## C. Licence review (decision deferred, not delegated)
| Criterion | Apache-2.0 | AGPL-3.0 |
|---|---|---|
| Approach | Permissive; allows proprietary derivatives under its conditions | Strong copyleft; covered distributed modifications must comply with source obligations |
| Network use | No additional source-offer obligation merely for hosting a modified version | Section 13 requires a modified network-interactive version to offer corresponding source to remote users |
| Commercial services | Permitted; lower integration friction | Permitted; does not prohibit charging for hosting or support |
| Ecosystem trade-off | Easier proprietary integrations; forks may remain closed | Encourages continued openness of covered modifications; some partners may avoid copyleft |
| Patent terms | Explicit contributor patent grant, subject to terms | GPLv3-family patent provisions |

Neither choice establishes community governance, protects the brand automatically, or determines the licence of all generated sites. Do not automatically apply the application licence to user content. Audit output templates, fonts, embedded runtime and third-party assets separately; users should be able to publish their own content under terms of their choice subject to applicable third-party rights.

Before public release or accepting external contributions: inventory direct/transitive and bundled dependencies; inspect scaffold licence defaults; preserve notices; check compatibility of Rust, JS, fonts/templates and packaging; document contributor rights and any component boundaries; obtain owner decision and legal review where warranted. Keep original project code private in the meantime; preserve existing third-party licences. Do not silently set an outbound project licence. This comparison is preliminary, not a completed legal audit.

Primary texts: https://www.apache.org/licenses/LICENSE-2.0.html ; https://www.gnu.org/licenses/agpl-3.0.html (checked 30 Nov 2026).

## D. Decisions by stage
| Gate | What needs deciding | Owner involvement |
|---|---|---|
| G0 — discovery | Read-only inspection, verify actual toolchain, repo and supported testing path; propose isolated test network, schema and implementation plan | Start discovery now. Approve concrete plan and any installations/privileged actions before coding. |
| G1 — prototype implementation | Compatible pinned dependencies; draft limits; public schema, network seed and trust boundaries | Review proposed engineering defaults at G0; escalate material deviations or privacy risks. |
| G2 — proof review | Real single-/two-agent tests, offline save, portable restore, independent hosting; resolve blockers | Review evidence before advancing; no mock-only success claim. |
| G3 — desktop MVP | Choose initial OS and packaging approach; user research and audience; onboarding, templates, backup/recovery and migration | Owner chooses OS and market direction; research may run alongside proof. |
| G4 — external beta/public distribution | Final licence, provenance and contributor policy, privacy, content abuse, deployment, distribution signing, identity recovery, retention and security | Explicit approval before public code/binaries, real user data or external infrastructure. |
| G5 — paid / collaborative ecosystem | Governance, monetisation, membership, encryption, CRDT, hosting marketplace and commercial obligations | Separate business and architecture review. |

## E. Later technical and product decisions
- Identity custody, recovery and migration: project backup restores content, not agent identity; ownership transfer and multi-device sync deferred. Define before real users rely on the app.
- Integrity-zome and DNA upgrades: schema changes can split the network; use isolated disposable test networks and record migration strategy before external peers.
- Collaboration: invitation/membership, revocation, encryption/key rotation, group DNA versus encrypted data, component identity and conflict semantics. Revocation does not erase previously copied plaintext.
- Public metadata: disclosure minimisation, opt-in discovery, deletion limitations, moderation and hosting takedown procedure.
- Publishing: provider adapter, authenticated upload, release activation and retries, DNS verification, TLS, rollback, uptime and bandwidth. Holo hosting compatibility not yet proven.
- Business model: pricing and operator obligations, no compulsory token; optional managed services must preserve portability.
- Dynamic features: forms, CMS, commerce and payments require separate privacy/security review.

## F. Audience discovery (not a coding prerequisite)
Test the same neutral prototype with novice creators, small organisations, community groups and general consumers. Observe first-page creation, ability to save and reopen, export and understanding of publishing/hosting. Identify recurring needs, willingness to install desktop software and willingness to pay for optional services. Choose initial segment after evidence, not by default. Do not collect personal data or run external recruitment without approval.
