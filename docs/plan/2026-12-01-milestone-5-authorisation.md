# OpenWeb Studio — Milestone 5 Authorisation (owner, 1 December 2026)

> Recorded verbatim from the project owner's instruction: the Milestone 5 authorisation
> followed by its supplementary requirement (website authenticity and anti-phishing
> architecture). It accepts Milestone 4 and authorises Milestone 5 subject to the
> architecture approval gate (§5). Where it differs from earlier plan text (including the
> Milestone 5 plan in section 20 of the Milestone 4 report), this authorisation takes
> precedence. Gate evidence: `docs/milestone-reports/m5-architecture-gate.md`.

---

# OpenWeb Studio — Milestone 5: Verifiable Decentralised Publishing

## 1. Milestone 4 acceptance

I have reviewed your Milestone 4 completion report.

Milestone 4 is accepted based on the reported completion of all 25 acceptance criteria, the 27-step verification suite, cross-agent portability testing, offline operation, deterministic exports, hostile archive tests and performance benchmarks.

The coordinator-only performance improvements are approved.

Preserve all existing functionality, security controls, data formats, design refinements and regression tests.

You are authorised to begin Milestone 5 subject to the architectural review gate below.

## 2. Repository and baseline

The active repository is:

`/mnt/holochain/openweb-studio`

Inspect the current branch, working tree, Git history, milestone reports, architecture documentation, decision records and approved design documentation.

The repository may contain newer work from parallel design and frontend agents.

Do not overwrite unrelated work or revert approved design improvements.

The milestone-4-portability branch is approved for local integration into main after verification.

Use a non-destructive integration strategy.

Create a local tag identifying the completed Milestone 4 state, preferably m4-portability-and-export.

Do not push anything externally.

## 3. Owner decisions

### Project format

The .openweb file extension and existing versioned portable project format are approved.

Preserve backwards compatibility.

Do not make unnecessary format changes during Milestone 5.

Document any future format evolution requirements.

### Cleanup

I approve removing the 52 disposable M4 test-data directories identified in your report, totalling approximately 3.3 GB.

Before deleting:

- Inspect the exact resolved paths.
- Confirm the directories contain only disposable test data.
- Confirm no active process uses them.
- Preserve reports, logs, configurations and representative fixtures.
- Reject unexpected paths and symbolic links.

Do not delete additional directories outside this approved scope.

Retain the Downloads recovery copy and existing developer databases.

Retain the M3 benchmark worktree until reproducibility has been confirmed and its required patches and instructions are securely recorded.

Propose a safe test-data retention policy.

### Revision index

Do not implement the proposed private revision index entry yet.

The current save and project-opening performance is sufficient for the prototype.

Investigate lightweight non-destructive improvements to dashboard listing performance only if they do not distract from this milestone.

Retain the measured performance baseline and document remaining linear scaling.

A new integrity entry type requires separate approval.

### Holochain security advisories

Continue using the current pinned conductor for isolated development.

Investigate whether a compatible 0.7.x conductor with noq-proto 1.5 or a suitable later patched version can resolve the reported networking concerns.

An experimental candidate may be evaluated in a separate isolated environment without changing the project's production-intended dependency pins.

Assess:

- Upstream release availability.
- Dependency compatibility.
- Actual binary contents.
- Supported Holochain networking behaviour.
- DNA and database compatibility.
- Regression test results.
- Maintenance implications.

Do not adopt an unofficial conductor fork or unstable Holochain release without approval.

Prepare the upstream disclosure draft for my review.

Do not publicly disclose vulnerability reproduction details or contact external developers without approval.

Public and untrusted network use remains prohibited.

## 4. Milestone objective

Implement a verifiable decentralised publication mechanism for existing static website exports.

A user must be able to select a saved website revision, generate its deterministic static export, review the intended publication and explicitly authorise creation of a signed public release record.

A second independent Holochain agent must be able to retrieve and validate that record.

The second agent must also be able to verify whether separately supplied website files match the declared manifest fingerprint.

Do not implement public website hosting yet.

## 5. Architecture review gate

Our original architecture used a single DNA.

Before modifying any existing integrity zome, evaluate two alternatives:

A. Extend the existing website DNA with publishing entry types.

B. Preserve the current website DNA and introduce a separate publishing DNA.

I provisionally favour option B because it may preserve existing private website data, identities and signed revision history while allowing independent evolution of the publishing protocol.

Investigate:

- Multiple DNA roles within the hApp.
- Adding a publishing role to an existing installation.
- Reusing the existing private website cell.
- Agent identity consistency across roles.
- Database compatibility.
- Installation and upgrade behaviour.
- Public site ownership.
- Private workspace-to-public-site bindings.
- Cross-cell operation coordination.
- Failure recovery.
- Network isolation.
- Long-term hosting provider participation.

Demonstrate the preferred approach with a minimal isolated feasibility test using synthetic data.

Prove that existing Milestone 4 projects and their complete signed revision history remain accessible.

A private project archive containing one revision is not equivalent to preserving an entire signed source chain.

Produce an ADR explaining both alternatives, the measured feasibility results and the recommended architecture.

Stop for my approval at this architectural gate before committing the final publishing integrity schema or altering existing user databases.

Do not silently change the previously approved single-DNA architecture.

Reversible implementation planning, test development and advisory research may proceed.

## 6. Data preservation

Regardless of the selected architecture:

- Preserve the existing M4 DNA and conductor data.
- Preserve all existing website content.
- Preserve complete revision history where technically possible.
- Preserve asset references.
- Preserve existing agent identity.
- Record old and new DNA hashes.
- Verify upgrade and rollback behaviour.
- Never automatically delete or reset a database.

Use separate synthetic test databases for experiments.

Do not treat content-only restoration as complete identity or history migration.

## 7. Proposed publishing records

Evaluate the following initial records:

- PublishedSite — public.
- Release — public.
- PublishBinding — private.
- SiteReleases — public link.

Keep the schema as small as practical.

PublishedSite should represent a stable public website identity owned by its validated author.

Release should contain:

- Public site reference.
- Schema version.
- Previous release reference, where applicable.
- Supported manifest format.
- Digest algorithm.
- Canonical manifest digest.
- Optional public locator only if genuinely required.

A locator is not necessary for the initial release mechanism because hosting is deferred to M6.

Do not introduce speculative marketplace, payment, hosting-contract or collaborative publishing fields.

## 8. Ownership and integrity validation

Derive ownership from validated Holochain action authorship.

Do not trust caller-supplied owner identifiers.

Integrity validation must independently enforce:

- Correct public entry types.
- Valid site references.
- Release ownership.
- Previous-release ownership.
- Previous-release membership in the same site.
- Valid link base and target.
- Link authorisation.
- Supported schema versions.
- Supported digest algorithms.
- Correct digest lengths.
- Immutability of published records.

Do not require distributed validators to retrieve private draft entries.

Do not rely exclusively on the coordinator or frontend to reject invalid public records.

Distinguish enforceable distributed invariants from coordinator-level policies such as retry deduplication and preferred linear release history.

If an alternative coordinator can create valid branches, document that limitation rather than claiming globally enforced linearity.

## 9. Private-to-public boundary

Public records must not expose:

- Private site UUIDs.
- Private revision action hashes.
- Private project JSON.
- Asset salts.
- Private asset bytes.
- Unpublished website names unless explicitly authorised.
- Private local paths.
- Signing credentials.
- Capability secrets.
- Session tokens.

Private publication bindings must survive restarts and support recovery.

Review whether predictable private entry contents could permit known-content confirmation attacks.

Clearly document the public metadata and privacy implications of publishing.

Explain that publication records may remain available to peers even if the user later removes hosted website files.

## 10. Publication workflow

Implement publication as an explicit operation:

1. Identify the selected saved revision.
2. Validate its project content and assets.
3. Generate the deterministic static website files.
4. Generate the canonical manifest.
5. Calculate its SHA-256 digest.
6. Display the exact release summary.
7. Obtain explicit user confirmation.
8. Create or recover the public website identity.
9. Commit the signed release record.
10. Persist any necessary private binding.
11. Return the verified local publication result.

Bind the user's confirmation to the exact selected revision and manifest digest.

A changed revision must require renewed confirmation.

Do not silently save unsaved edits.

Do not create public records merely because a user exports or previews a website.

## 11. Reliability and concurrency

Design publication to tolerate interruptions.

Test failures after each relevant operation, including:

- Export generation.
- Public site creation.
- Private binding persistence.
- Release creation.
- Release link creation.
- Lost or timed-out responses.

Use appropriate stable operation identifiers, atomic source-chain operations or explicit recovery mechanisms.

Retries must not create unintended duplicate public sites or release records.

Test simultaneous publication attempts from multiple application windows.

Define and document behaviour when the expected previous release is stale.

Do not silently publish the wrong saved revision.

If multiple DNAs are used, explicitly account for the absence of an assumed atomic transaction spanning both cells.

## 12. Release history

Implement basic public release history.

Allow a user to:

- View previous releases.
- Inspect the release timestamp and fingerprint.
- Identify the latest known release.
- Export the files corresponding to a release, where the original content remains available.
- Distinguish website revision history from publication history.

Do not assume that a distributed peer always possesses the globally latest release.

Document eventual consistency and partial network visibility.

Releasing earlier website content should create a new publication record rather than rewrite an existing one.

Ownership transfer, delegated publishing and revocation protocols are deferred.

## 13. Independent verification

Implement a verification mechanism accepting:

- A validated public release record.
- Its expected manifest digest.
- The corresponding website files or website archive.

Recalculate the canonical manifest and verify each file.

Reject missing, altered, unexpected or invalid files according to the documented format.

Distinguish:

- A manifest matching a supplied digest.
- A digest obtained from a valid signed Holochain release.
- A known publisher identity.
- An independently reachable hosted website.

Do not describe an unsigned digest alone as proof of authorship.

Do not introduce a separate custom signature format unless it is necessary and has been reviewed.

Provide a documented verification utility usable independently of the GrapesJS editor.

## 14. User interface

Preserve the latest approved OpenWeb Studio design system.

Read the latest design-agent findings and frontend implementation before making UI changes.

Implement:

- Publication review dialog.
- Exact saved revision selection.
- Website preview or summary.
- Content fingerprint.
- Plain-language privacy explanation.
- Explicit confirmation.
- Publication progress and error states.
- Release history.
- Peer verification status where available.

Clearly distinguish:

- Saved privately.
- Exported.
- Release committed locally.
- Release observed by another agent.
- Hosted website.

Do not claim a website is live merely because a release record was created.

Do not implement a cosmetic publishing success state unsupported by the actual backend.

Use accessible keyboard interaction and clear error recovery.

## 15. Offline operation

A publication declaration may be committed locally while the internet is unavailable, if supported by the verified Holochain configuration.

Distinguish local commitment from peer receipt.

Demonstrate:

- Website editing and saving offline.
- Static export offline.
- Local release creation offline.
- Safe application restart.
- Release recovery.
- Synchronisation when a second isolated peer becomes available.

Do not describe a locally authored record as replicated until another agent has retrieved it.

Continue using isolated test networks.

## 16. Security requirements

Preserve all existing launcher security and credential isolation.

Expose only narrowly scoped authenticated publication operations.

Do not introduce arbitrary zome-call proxies.

Validate payloads and enforce resource limits.

Prevent raw conductor errors from reaching the browser or logs.

Maintain existing browser sandboxing, project validation, archive validation and external resource restrictions.

All publishing tests must use synthetic projects and isolated networks.

Do not publish real user websites or expose the application to untrusted peers.

## 17. Testing requirements

### Rust and Sweettest

Test:

- Public site creation.
- Valid release creation.
- Invalid entry rejection.
- Unauthorised releases.
- Forged ownership fields.
- Invalid parent references.
- Cross-site release references.
- Unauthorised links.
- Immutable release records.
- Duplicate operation handling.
- Interrupted publication.
- Simultaneous publication.
- Conductor restart recovery.
- Two-agent release replication.
- Private content isolation.

Use adversarial test paths that bypass ordinary coordinator checks where necessary to prove integrity-layer enforcement.

### TypeScript and Vitest

Test:

- Release repository contracts.
- Publication state transitions.
- Canonical manifest verification.
- Altered file rejection.
- Missing file rejection.
- Invalid digest rejection.
- Revision selection.
- Confirmation binding.
- Retry reconciliation.
- Structured error handling.
- Private information exclusion.

### Playwright

Test the running application against real conductors:

- Create and save a website.
- Review a publication.
- Cancel without creating public records.
- Confirm publication.
- View release history.
- Create a later release.
- Handle a failed publication.
- Recover from interrupted publication.
- Verify unsaved-change handling.
- Verify accurate publication status.
- Verify keyboard accessibility.
- Verify offline behaviour.

### Independent agent verification

Agent A creates a website and release.

Agent B receives the public site or release identifier.

Agent B retrieves the release from the isolated Holochain network.

Verify actual peer connectivity and record propagation.

Supply Agent B with the corresponding static website files separately.

Agent B must verify the manifest digest and file integrity.

Alter one exported file and prove that verification fails.

Agent B must remain unable to retrieve Agent A's private website drafts and assets.

### Regression testing

Run all relevant M1–M4 tests.

Confirm that existing .openweb archives remain importable.

Confirm that static export fingerprints remain deterministic.

Recheck representative M4 performance benchmarks.

Do not weaken tests to conceal regressions.

## 18. Documentation

Update:

- README.md
- CLAUDE.md
- DECISIONS.md
- docs/architecture.md
- docs/schema.md
- docs/dependency-inventory.md
- docs/adr/
- docs/milestone-reports/

Document:

- Publishing architecture decision.
- DNA and cell lifecycle.
- Public entry schema.
- Private publication bindings.
- Ownership validation.
- Release history.
- Manifest verification protocol.
- Privacy implications.
- Publication retry semantics.
- Concurrent publication behaviour.
- Offline publication semantics.
- Known limitations.
- Security advisory progress.

Maintain reproducible commands and small meaningful local Git commits.

## 19. Scope exclusions

Do not implement:

- Public website hosting.
- Custom domains.
- DNS integration.
- Hosting marketplaces.
- Global website discovery directories.
- Real-time collaboration.
- Delegated publishing.
- Ownership transfer.
- Payments.
- E-commerce.
- Production desktop packaging.
- Public beta distribution.
- Project licensing decisions.
- Custom encryption schemes.

These belong to later milestones.

## 20. Acceptance criteria

Milestone 5 is complete when:

1. The publishing architecture has been reviewed and approved.
2. M4 data and revision history are preserved.
3. Existing editable project archives remain compatible.
4. Existing deterministic website exports remain functional.
5. A user can explicitly create a signed public release.
6. Cancelling publication creates no public records.
7. Public site ownership is correctly established.
8. Unauthorised release creation fails integrity validation.
9. Invalid release references and links are rejected.
10. Published records cannot be silently rewritten.
11. Private content remains inaccessible to other agents.
12. Private identifiers and credentials are not disclosed.
13. A second connected agent can retrieve the release.
14. Independent website file verification succeeds.
15. Modified website files fail verification.
16. Publication retries are safe.
17. Interrupted publication has tested recovery behaviour.
18. Concurrent publication has documented and tested behaviour.
19. Local release creation and subsequent peer receipt are accurately distinguished.
20. Release history is available.
21. The user interface accurately distinguishes publishing from hosting.
22. Existing security controls remain effective.
23. Relevant regression tests pass.
24. Documentation and dependency inventories are updated.
25. Existing unrelated projects remain unaffected.

## 21. End-of-milestone review

Stop at the completion of Milestone 5.

Provide:

- Executive summary.
- Acceptance criteria and corresponding evidence.
- Publishing architecture and ADR.
- DNA hashes and data-preservation results.
- Final entry schemas.
- Two-agent verification evidence.
- Ownership and integrity validation results.
- Privacy findings.
- Offline publication results.
- Interrupted-operation and concurrency results.
- Performance measurements.
- Security advisory findings.
- Screenshots of the actual running application.
- Representative synthetic release records.
- Exact test commands and actual results.
- Known limitations.
- Resource usage.
- Git commit summary.
- Outstanding owner decisions.
- Recommended Milestone 6 plan.

Do not begin Milestone 6 automatically.

Do not push code, publish externally, deploy infrastructure, contact upstream developers or select a software licence.

Begin with the publishing architecture feasibility assessment and ADR. Stop at the architectural approval gate before finalising the new integrity schema.

---

# Milestone 5 supplementary requirement — Website authenticity and anti-phishing architecture

## 1. Strategic objective

OpenWeb Studio should establish the foundations for a future decentralised website authenticity, identity verification and anti-phishing ecosystem.

The provisional working name for this future capability is OpenWeb Trust.

The long-term objective is to help internet users distinguish authorised websites from impersonation, phishing and unauthorised content modification.

This must complement existing web security standards rather than replace them.

## 2. Research before finalising the publishing architecture

As part of the Milestone 5 architectural feasibility assessment, investigate:

- Persistent cryptographic website identities.
- Publisher identity and website ownership.
- Signed publication records.
- Independent website content verification.
- Domain ownership verification.
- DNS and HTTPS challenge mechanisms.
- W3C Verifiable Credentials 2.0.
- Credential expiry and revocation.
- Publisher key recovery and rotation.
- Authorised ownership transfers.
- Compromised publisher identities.
- Independent browser verification.
- Distributed phishing reporting.
- Sybil resistance.
- Privacy-preserving threat intelligence.

Read relevant official specifications and Holochain documentation.

Distinguish established technologies from proposed OpenWeb functionality.

## 3. Threat model

Produce a preliminary threat model covering:

- Website cloning.
- Lookalike domains.
- Organisation impersonation.
- Copied verification badges.
- Malicious website publishers.
- Compromised hosting providers.
- Compromised publisher signing keys.
- Domain ownership changes.
- Replayed or outdated publication records.
- Fraudulent credentials.
- False phishing reports.
- Sybil attacks.
- Malicious verification services.
- Partial network visibility.
- Stale revocation information.
- Dynamic content outside the signed manifest.

Identify which threats Milestone 5 can address and which require future capabilities.

## 4. Publishing protocol requirements

Ensure the proposed Milestone 5 publication architecture establishes:

- Stable public website identifiers.
- Cryptographically attributable publishers.
- Immutable authorised publication records.
- Explicit release ownership validation.
- Deterministic content manifests.
- Independent content verification.
- Documented public record schemas.
- Versioned verification protocols.

A verified release must not automatically imply that a website, publisher or organisation is trustworthy.

Do not claim that a Holochain agent public key proves real-world identity.

## 5. Future extensibility

Evaluate how future independently versioned protocols could associate the following with an existing public website identity:

- Verified domains.
- Organisation credentials.
- Independent identity attestations.
- Publisher key rotation.
- Ownership transfers.
- Revocation and compromise notices.
- Hosting verification.
- Security assessments.
- Threat intelligence.

Prefer independent, interoperable records over speculative fields added to the initial publishing schema.

Do not introduce unnecessary integrity entry types solely to anticipate hypothetical future functionality.

Evaluate whether separate publishing and trust DNAs would provide appropriate architectural boundaries.

## 6. Domain verification

Investigate an architecture based on established DNS or HTTPS verification challenges.

Do not perform live external network lookups inside deterministic Holochain integrity validation.

Evaluate signed, time-limited attestations produced by independent verifiers.

Distinguish domain control from organisation identity, brand ownership and legal ownership.

Consider domain expiration, reassignment and compromised DNS infrastructure.

Domain verification implementation is deferred until a subsequent approved milestone.

## 7. Independent verification

Design the Milestone 5 verification utility so it can operate independently of OpenWeb Studio's editor.

It must distinguish:

- File integrity.
- Valid signed publication.
- Recognised publisher identity.
- Verified domain association.
- Verified organisation identity.
- Current credential status.
- Website security.

Only implement the properties supported by actual Milestone 5 evidence.

Do not display misleading generic security badges.

Do not assume that an on-page verification badge provides independent protection.

## 8. Open standards

Investigate interoperability with:

- HTTPS and TLS.
- DNSSEC.
- ACME-style domain challenges.
- W3C Verifiable Credentials.
- WebAuthn and FIDO2.
- Existing phishing threat intelligence services.

Do not invent new cryptographic algorithms or authentication mechanisms.

## 9. Required architecture deliverables

Create:

- docs/security/website-authenticity-threat-model.md
- docs/research/openweb-trust.md
- docs/research/domain-verification.md
- docs/research/decentralised-threat-intelligence.md

Produce an ADR explaining how the proposed publishing architecture supports future website verification without requiring speculative implementation now.

Include these findings in the existing Milestone 5 architectural approval gate.

## 10. Scope restrictions

Do not implement during Milestone 5:

- A complete reputation system.
- A phishing reporting network.
- A browser extension.
- Organisation identity verification services.
- A global website trust score.
- A public domain registry.
- New authentication systems.
- Public network deployment.

Do not expand the milestone beyond the agreed signed publication and independent verification objectives.

Continue to use isolated development networks due to the outstanding conductor security advisories.

Stop at the existing architecture approval gate.

The immediate objective remains verifiable decentralised website publishing. The architecture must accommodate future anti-phishing capabilities without prematurely implementing them.
