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
| D05 | Hosting implementation | PROVISIONAL | Portable static export and independent Caddy/test host first; no actual external hosting or purchase without approval. |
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

## B. Reversible engineering defaults (review at plan gate)
| ID | Decision | Default / rationale |
|---|---|---|
| T01 | Editor | GrapesJS core + React/TypeScript/Vite; JSON round-trip spike; no Studio SDK. |
| T02 | Holochain | Official compatible 0.7.1 family as verified 30 Nov 2026; recheck and pin coherent versions at setup. |
| T03 | Persistence | One DNA, one integrity/coordinator pair; private source-chain draft revisions and explicit immutable public owner/release records. |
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
