# OpenWeb Studio — Milestone 5 Architecture Approval and Implementation Authorisation (owner, 1 December 2026)

> Recorded verbatim from the project owner's instruction. It accepts the Milestone 5
> architecture gate (`docs/milestone-reports/m5-architecture-gate.md`), approves ADR 0014
> and the publishing schema, approves ADR 0015 in principle, and authorises the remainder
> of Milestone 5. It adds to, and does not replace, the original authorisation
> (`2026-12-01-milestone-5-authorisation.md`). Where they differ, this text takes precedence.

---

OpenWeb Studio — Milestone 5 architecture approval and implementation authorisation

1. Architecture gate acceptance

I have reviewed the Milestone 5 architecture gate report.

The architecture feasibility phase is accepted based on the reported 13-step verification, repeated feasibility tests, preservation of existing signed website history, atomic publication tests, integrity validation and independent peer verification.

You are authorised to proceed with the remainder of Milestone 5, subject to the requirements below.

Read and retain all previous Milestone 5 instructions, including the supplementary website authenticity and anti-phishing requirements.

2. Approved architecture decisions

ADR 0014 — Separate publishing application

Approved.

Preserve the existing Milestone 4 website DNA exactly as it is.

Introduce a separate publishing DNA in its own Holochain application, installed alongside the website application under the same agent key.

Preserve:

- Existing website DNA hash.
- Existing private website network seeds.
- Existing agent identities.
- Complete signed website revision histories.
- Private assets.
- Existing application compatibility.

Do not move private website authoring data onto the shared publishing network.

Document the privacy implications of using the same agent key across multiple networks. Do not claim that separate networks provide cryptographic identity unlinkability.

Publishing schema

The proposed minimal publishing schema is approved.

Do not include a display name in the public site record.

Do not include a hosting locator in release records.

Keep domain associations, organisation credentials, hosting arrangements and security assessments outside the initial publishing schema.

Define explicit protocol and schema versions.

Document the exact verification context required to identify the publishing network, DNA, public website and release.

ADR 0015 — Website authenticity and trust

Approved in principle.

Future trust and threat intelligence records should use independently versioned protocols and separate DNAs where appropriate.

Preserve the ability for independent verification applications and hosting providers to participate without accessing private website-authoring networks.

Do not implement speculative trust, reputation or identity entry types during Milestone 5.

The verifier must report individual verified properties rather than a generic trust or safety score.

3. Repository and existing work

Continue in:

"/mnt/holochain/openweb-studio"

Inspect:

- Current Git status.
- Current branch.
- The three architecture gate commits.
- ADRs 0014 and 0015.
- The complete architecture gate report.
- Existing milestone reports.
- Current architecture documentation.
- Current security documentation.
- Latest approved design documentation.
- Any newer work from parallel agents.

Continue on milestone-5-publishing unless reconciliation with newer approved work requires another non-destructive approach.

Preserve the completed M4 tag and all existing functionality.

Keep feasibility experiment code clearly separated from production-intended application code.

Do not push anything externally.

4. Release ordering investigation

Before finalising the publishing integrity schema, prototype the stricter release ordering rule.

Investigate deterministic source-chain validation using the supported Holochain 0.7.1 APIs, including must_get_agent_activity where appropriate.

Determine whether the integrity layer can reject a second release referencing an already superseded predecessor on the same valid source-chain branch.

Test:

- First release creation.
- Multiple attempted first releases.
- Correct sequential releases.
- Duplicate predecessor references.
- Stale predecessor references.
- Cross-site references.
- Interleaved releases for multiple websites.
- Modified coordinators bypassing normal checks.
- Missing or delayed validation dependencies.
- Missing publication links.
- Conflicting release histories.
- Large publication histories.

Do not use mutable global network state, arbitrary wall-clock decisions or nondeterministic DHT queries as integrity validation requirements.

Distinguish application-level release branching from actual Holochain source-chain forks.

Measure validation latency, memory use, dependency retrieval and network propagation costs at representative publication-history sizes.

Do not introduce unbounded historical scans without documenting their resource implications.

If stronger validation is reliable and reasonably scalable, implement it before finalising the publishing DNA.

Otherwise retain the simpler documented model:

- Linear release history under the official coordinator.
- Conflicting releases detectable by verifiers.
- No claim of globally guaranteed linearity.

Record the decision and evidence in an ADR.

Do not introduce materially different ownership semantics or additional integrity entry types without approval.

5. Independent verification semantics

The verification protocol is a foundation for future OpenWeb Trust functionality.

It must distinguish:

1. Files match the supplied manifest.
2. The manifest matches the expected release digest.
3. The release is a valid Holochain record.
4. The release belongs to the expected public website identity.
5. The author is the expected cryptographic publisher.
6. The release is historical or the latest currently known release.
7. Conflicting release histories have or have not been observed.
8. The verifier has sufficient current evidence to reach its conclusion.

Properties such as domain control, real-world identity, credential status, revocation and website safety remain unimplemented unless explicitly supported by evidence.

Do not display them as verified.

Never describe the latest observed release as the guaranteed globally latest release.

A valid signed release from an unknown publisher must not be presented as a verified legitimate organisation.

A copied verification badge must provide no independent evidence of authenticity.

6. Verification security tests

Extend the verifier tests to cover:

- Website files altered after publication.
- Manifest manipulation.
- Unexpected files.
- Missing files.
- Files copied onto an unauthorised website.
- A second publisher creating an identical static website.
- A valid signed release from an unexpected publisher.
- A release from the wrong public website.
- A release from the wrong publishing network.
- Unsupported protocol versions.
- Older valid releases presented as current.
- Conflicting releases with the same predecessor.
- Incomplete network visibility.
- Unavailable verification dependencies.
- Untrusted or malformed gateway responses.

For properties requiring future domain verification, test that the current verifier accurately reports the property as unverified rather than inventing a successful result.

Ensure identical website content published by different agents does not establish identical website identity.

Document why content integrity alone is insufficient to prevent phishing.

7. Publication transaction and recovery

Preserve the demonstrated publication transaction model.

The existing website application should remain read-only during publication.

All publication writes that must succeed together should remain within the verified atomic operation in the publishing cell.

Retest interruptions at every relevant operation boundary.

Retain stable operation identifiers and reconcile ambiguous responses before retrying.

Ensure a repeated request with the same operation ID but different publication content cannot silently replay or replace an unrelated result.

Bind explicit user confirmation to:

- Selected saved website revision.
- Exact generated website manifest.
- Exact manifest digest.
- Intended public website identity.

Do not create public records when a user merely previews or exports a website.

Test concurrent publication from multiple editor windows.

Verify that old releases remain immutable.

8. Application installation and rollback

Implement a non-destructive lifecycle for installing the publishing application alongside an existing M4 installation.

Never uninstall the existing website application as part of installation, migration, recovery or rollback.

The demonstrated finding that uninstalling an application removes its databases must be prominently documented.

Use disable/enable or other verified non-destructive lifecycle operations where appropriate.

Test:

- Existing M4 installation upgraded with publishing functionality.
- Existing website records preserved byte-for-byte.
- Existing assets and revisions accessible.
- Repeated application installation attempts.
- Unexpected installation interruption.
- Publishing application disabled.
- Publishing application re-enabled.
- Launcher restart.
- Conductor restart.
- Original M4 launcher compatibility.
- Recovery from partial installation.

Do not automatically delete or reset any existing user database.

Ensure access to the private website editor remains available if publishing functionality is unavailable.

9. Publishing network privacy

Maintain the existing isolated personal authoring networks.

Use a separate explicitly configured shared publishing network for synthetic tests.

Do not automatically connect real users or developer projects to public Holochain infrastructure.

Clearly explain that publishing makes selected records available to peers on the publishing network.

Keep the private publication binding confidential.

Review whether predictable private entry hashes or public manifest digests could reveal information through known-content confirmation attacks.

Document the residual privacy properties of public action metadata, timestamps and publisher identifiers.

Do not promise anonymity or permanent removal of public release records.

10. Launcher security

Extend the existing authenticated launcher to support the two applications without weakening its trust boundaries.

Requirements:

- Explicit application and cell allowlists.
- Minimum necessary signing permissions.
- Strict request validation.
- No browser access to Holochain credentials.
- No arbitrary zome-call endpoints.
- No unrestricted administrative endpoints.
- Safe structured errors.
- Correct capability revocation.
- Crash recovery.
- Separation of private authoring operations and public publication operations.

Test that browser requests cannot substitute an unexpected cell ID, agent identity or zome function.

Maintain existing loopback, origin and session security controls.

11. Sensitive administrative diagnostics

The reported dumpFullState incident requires a documented security follow-up.

Confirm the affected credential was synthetic and revoked.

Review relevant Git history, test artifacts and logs for unintended credential persistence without reproducing sensitive values in reports.

Do not claim secure deletion solely because a log file was removed.

Administrative responses containing secrets must remain within trusted processes.

Persist only allowlisted diagnostic fields.

Add regression tests using synthetic secret values to demonstrate that:

- Administrative dumps are not written to disk.
- Capability secrets do not reach logs.
- Error responses contain no signing information.
- Failed diagnostic operations do not print raw responses.
- Preserved test artifacts contain no sensitive credentials.

Create or update the diagnostic-data security documentation.

12. Conductor security decisions

Retain the official pinned Holochain 0.7.1 environment for isolated development.

Do not adopt the self-built candidate as the default conductor.

Retain its reproducible build instructions, dependency information, binary fingerprints and regression results.

Wait for an official stable release before proposing an upgrade.

When a suitable stable release becomes available, assess:

- Actual compiled networking dependency versions.
- noq-proto advisory resolution.
- SQLite advisory status.
- UDP listener behaviour.
- Database compatibility.
- Existing DNA compatibility.
- Full regression results.
- Non-destructive rollback.

Do not rely on the conductor version string alone to identify the binary used in tests.

Do not introduce an unsupported permanent conductor fork.

Public and untrusted network use remains prohibited.

Present the revised upstream draft 05 for human review.

Do not send it or publish vulnerability reproduction details without explicit approval.

13. Retention and cleanup

The test-data retention policy is approved subject to the following boundaries:

- Only positively identified disposable project-owned test data may be automatically removed.
- Preserve meaningful failure evidence.
- Preserve benchmark results, patches, scripts and representative fixtures.
- Never automatically remove developer-created website databases.
- Never remove active conductor data.
- Reject unexpected resolved paths and symbolic links.
- Do not delete the Downloads recovery copy.

Removal of .dev/m3-baseline is approved after verifying that the baseline can be reconstructed from the M4 benchmark instructions, committed M3 tag and instrumentation patch.

Confirm that the worktree has no unique uncommitted changes.

Remove it using the appropriate Git worktree management procedure.

Document the cleanup and recovered disk space.

14. User interface implementation

Follow the latest approved OpenWeb Studio design system and design-agent findings.

Integrate:

- Publication review dialog.
- Explicit confirmation.
- Release fingerprint.
- Public data disclosure explanation.
- Publication progress.
- Local release commitment status.
- Peer verification status.
- Release history.
- Independent verification results.
- Recoverable error states.
- Conflict warnings where supported.

Keep the experience approachable for non-technical users.

Use plain-language status descriptions such as:

"Release recorded."

"Waiting for another peer to receive this release."

"Website files match the authorised release."

"Publisher identity has not been independently verified."

"Your website is not hosted yet."

Do not display "Website secure", "Phishing protected" or "Verified business" based solely on a signed release.

Do not use a successful local publication as evidence of public website availability.

15. OpenWeb Trust strategic requirements

Retain the completed authenticity threat model and research documents.

Make any necessary updates arising from the final publishing implementation.

The public publishing protocol should be sufficiently documented that a future independent application could verify releases without depending on the OpenWeb Studio editor.

Document future integration points for:

- Domain control attestations.
- W3C Verifiable Credentials.
- Organisation identity.
- Key rotation.
- Ownership transfer.
- Revocation.
- Compromise recovery.
- Credential expiry.
- Browser verification.
- Distributed threat intelligence.

Do not implement these future systems now.

Avoid speculative schema expansion.

Website authenticity is a strategic architectural principle, not an instruction to expand the current implementation scope.

16. Final verification

Complete every previously approved Milestone 5 acceptance criterion.

In addition, demonstrate:

- Preservation of the exact M4 website DNA.
- Preservation of complete signed website history.
- Correct operation of the separate publishing application.
- Non-destructive installation and rollback.
- Safe publication transaction recovery.
- Tested release ordering semantics.
- Detection and accurate reporting of conflicting histories.
- Correct independent verification context.
- Rejection of unexpected publishers and website identities.
- Accurate treatment of valid but historical releases.
- No false claims of phishing protection.
- Safe administrative diagnostic handling.
- Continued isolation from public networking infrastructure.

Run all relevant previous milestone regression tests.

Record actual commands, binary fingerprints, test outcomes, failures, warnings and skipped tests.

Do not count advisory findings as resolved merely because an overall verification script exits successfully.

Preserve representative synthetic release records and verification fixtures.

17. Documentation and completion report

Update all relevant project documentation, architecture decision records, security documents and dependency inventories.

The final Milestone 5 report must include:

- Final publishing architecture.
- Approved ADRs.
- Product and publishing DNA hashes.
- Evidence of existing data preservation.
- Final schema.
- Release ordering investigation and performance results.
- Publication transaction and recovery tests.
- Independent peer verification results.
- Website authenticity and anti-phishing limitations.
- Adversarial verifier tests.
- Diagnostic-data security regression tests.
- Conductor advisory status.
- Resource usage.
- Screenshots of the running application.
- Local Git commit summary.
- Outstanding owner decisions.
- Recommended Milestone 6 implementation plan.

Do not expand into hosting, domain verification, browser extensions, reputation systems or production deployment.

Stop at the completion of Milestone 5.

If a material architectural blocker emerges, report it before making an irreversible decision. Routine reversible engineering decisions may proceed without another approval gate.

You are authorised to complete Milestone 5 now.
