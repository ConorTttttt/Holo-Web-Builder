# OpenWeb Studio — Milestone 4 Authorisation (owner, 30 November 2026)

> Recorded verbatim from the project owner's instruction. It accepts Milestone 3 and
> authorises Milestone 4. Where it differs from earlier plan text (including the
> Milestone 4 plan in section 20 of the Milestone 3 report), this authorisation takes
> precedence. Reconciliation: `docs/milestone-reports/m4-portability-and-export.md` §3.

---

# OpenWeb Studio — Milestone 4: Portable Projects and Static Website Export

## 1. Milestone 3 acceptance

I have reviewed the Milestone 3 completion report.

Milestone 3 is accepted based on the reported completion of all 21 acceptance criteria, the successful 19-step verification process, the isolated offline tests, concurrency tests, private data isolation tests and conductor restart tests.

Preserve all working functionality, existing security controls and regression tests.

You are authorised to begin Milestone 4, subject to these instructions.

## 2. Active repository

The active project directory is:

`/mnt/holochain/openweb-studio`

Verify the current repository, branch, Git status and latest commits before making changes.

Read:

- DESIGN_BRIEF.md
- DECISIONS.md
- CLAUDE.md
- Relevant architecture and schema documentation
- Existing architecture decision records
- All previous milestone reports
- The complete Milestone 3 report
- Current design system documentation and any approved design refinements

Do not overwrite unrelated work or revert newer design improvements.

Treat the latest approved product and design specifications as authoritative.

## 3. Owner decisions

### Additional schema fields

The AssetSalt entry and the restored_from and op_id revision fields are approved.

Document their implementation, purpose, privacy properties and limitations.

For AssetSalt, explain:

- Entropy and randomness.
- Scope and lifetime.
- Persistence.
- Deduplication behaviour.
- Resistance to known-content confirmation attacks.
- Remaining publicly visible metadata.
- Interaction with portable project import.

Do not expose private salts or signing credentials through project exports.

### Git branch

The milestone-3-private-persistence branch is approved for local integration into main.

Before merging:

- Inspect the working tree.
- Review branch differences.
- Preserve unrelated work.
- Verify the completed milestone.
- Use a non-destructive merge strategy.

If newer approved work has already diverged from this branch, reconcile it carefully rather than blindly merging or resetting.

Create an appropriate local milestone tag identifying the completed M3 state.

Do not push anything externally.

### Recovery copies

Retain the old Downloads recovery copy until I explicitly approve its deletion.

Do not delete previous conductor databases.

For the approximately 3 GB of throwaway test data, inspect the cleanup script and report exactly what it would remove.

Do not execute destructive cleanup commands without approval.

### Conductor security advisories

The currently pinned Holochain conductor may continue to be used for isolated development and synthetic testing.

Public network use is not approved.

Investigate all 11 reported advisories as a parallel workstream.

Identify:

- Advisory identifiers.
- Affected packages and versions.
- Whether affected code is included in the compiled conductor.
- Reachability of vulnerable code paths.
- Severity and exploitability.
- Upstream fixes.
- Availability of compatible Holochain releases.
- Recommended mitigations.

Distinguish confirmed vulnerabilities from dependency scanner findings.

Do not independently modify upstream dependency versions merely to suppress scanner warnings.

Do not upgrade the pinned Holochain stack without reviewing compatibility and documenting the proposed upgrade.

### Encryption at rest

Encryption at rest remains an open architectural decision.

Document the current limitations.

Do not introduce a custom encryption scheme during Milestone 4.

## 4. Milestone objective

Implement two distinct forms of website portability:

1. An editable OpenWeb Studio project backup and import format.
2. A standalone static website export.

The user must be able to retain their website independently of the original OpenWeb Studio installation.

The exported static website must operate without Holochain, GrapesJS, React, the development launcher or external application services.

Do not implement public release records or public hosting during this milestone.

## 5. Implementation order

Proceed in the following order:

### M4A — Portable project backup and restoration

Implement a working portable backup and import workflow against the existing Milestone 3 DNA.

### M4B — Revision performance investigation

Investigate and benchmark the reported historical revision scanning problem.

Introduce an index or other optimisation only where justified by evidence.

### M4C — Static website exporter

Implement deterministic HTML, CSS, asset and manifest generation.

### M4D — User experience and integration

Integrate project import, export, website preview and associated application states.

### M4E — Verification

Complete security, portability, offline, migration, performance and regression testing.

Do not introduce a DNA change before verifying that existing website content can be safely exported and restored.

## 6. Portable project format

Introduce a documented versioned project archive format.

The proposed file extension is .openweb.

Use a ZIP archive containing:

- manifest.json
- project.json
- assets/

Treat the precise file extension and internal naming conventions as reversible engineering decisions.

The project format must be independent of Holochain's internal database representation.

Include:

- Format identifier.
- Format version.
- Project schema version.
- Website name.
- Validated editable project data.
- Referenced assets.
- Asset media types.
- File sizes.
- SHA-256 checksums.

The archive must contain all assets required to reconstruct the selected saved revision.

Do not include:

- Holochain signing credentials.
- Private keys.
- Capability secrets.
- Launcher session credentials.
- Asset salts.
- Conductor databases.
- Internal authorisation records.
- Unrelated website content.
- Unreferenced assets.

Exporting a selected saved revision is sufficient for this milestone.

Full signed revision-history export is deferred.

Explain the difference between website content portability and complete Holochain identity recovery.

## 7. Project export requirements

Implement export of a saved website project.

Validate project data and referenced assets before export.

Ensure the archive contains a complete and consistent snapshot of the selected revision.

If the editor has unsaved changes, explicitly distinguish exporting the last saved revision from saving and exporting the current editor state.

Do not silently save changes.

Do not silently export an older version while implying that current changes are included.

Provide accurate error handling for missing or invalid assets.

The export operation must not create public DHT records.

## 8. Project import requirements

Implement importing of a valid portable project archive.

The importer must:

1. Safely inspect the archive.
2. Validate its structure.
3. Validate format and schema versions.
4. Verify file sizes and checksums.
5. Validate editable project data.
6. Validate all referenced assets.
7. Resolve asset references for the receiving owner.
8. Create a new private SiteDraft.
9. Persist the imported revision and assets.
10. Open the imported project.

An imported project must receive a new local website identity.

Do not overwrite an existing project automatically.

Support importing into a separate installation with a different Holochain agent identity.

Do not attempt to transfer signing credentials or impersonate the original project author.

Address interrupted imports and partial writes.

Use appropriate transaction boundaries, staged operations or recovery mechanisms to prevent incomplete projects from appearing as successfully imported.

Document any unavoidable orphaned records resulting from interrupted operations.

## 9. Archive security

Treat every imported file as untrusted.

Prevent:

- ZIP path traversal.
- Absolute file paths.
- Duplicate archive paths.
- Unexpected file types.
- Symbolic-link extraction.
- Nested archive abuse.
- ZIP decompression bombs.
- Excessive archive entry counts.
- Excessive compressed or decompressed size.
- Invalid checksums.
- Invalid image content.
- Malformed JSON.
- Prototype pollution.
- Malicious project schemas.
- Executable scripts.
- Inline event handlers.
- Unsafe URLs.
- Malicious SVG.
- External tracking resources.
- Malicious CSS.

Enforce resource limits before and during decompression wherever supported.

Avoid extracting untrusted archives directly into arbitrary filesystem locations.

Validate all data before passing it to GrapesJS.

Do not rely solely on archive metadata when enforcing decompression limits.

Use bounded processing and defence-in-depth.

Extend the existing malicious-input fixtures.

## 10. Revision performance investigation

Investigate the reported slowdown caused by scanning historical revisions.

First measure actual performance with representative projects containing:

- 1 revision.
- 10 revisions.
- 40 revisions.
- 100 revisions.
- 500 revisions.
- 1,000 revisions, where practical.

Measure:

- Saving.
- Retrieving the latest revision.
- Listing websites.
- Listing revision history.
- Asset reference resolution.
- Storage growth.

Distinguish measured results from extrapolations.

Investigate alternatives including:

- More efficient source-chain queries.
- Private index entries.
- Private checkpoint records.
- Rebuildable derived caches.
- Changes to revision lookup strategy.

Prefer the smallest effective optimisation.

Any index must preserve the authoritative role of Holochain records.

Do not introduce a conventional persistent database as a substitute for Holochain.

Ensure indexes and caches cannot cause stale saves, invalid ownership decisions or silent history loss.

If an additional entry type is justified, document its schema, validation, consistency model and failure recovery.

A DNA-changing optimisation must be supported by a verified project transition procedure.

## 11. DNA migration safeguards

If Milestone 4 requires a new DNA:

- Record the previous DNA hash.
- Preserve the previous conductor database.
- Verify project backups.
- Record the new DNA hash.
- Create a separate isolated development database.
- Demonstrate restoring representative existing website projects.
- Verify restored website content and assets.
- Document differences in project identities and revision history.

Do not silently reset existing user data.

Do not describe latest-revision restoration as a full migration if original signed history and identities are not preserved.

If a safe transition cannot be established, defer the DNA-changing optimisation.

Do not sacrifice working persistence merely to improve benchmark results.

## 12. Static website exporter

Implement the existing WebsiteExporter interface.

The output must include:

- index.html
- styles.css
- Required local assets
- A deterministic content manifest

Use standard web technologies.

The exported website must not depend on:

- Holochain.
- GrapesJS.
- React.
- OpenWeb Studio.
- The development launcher.
- External CDNs.
- Remote fonts.
- Application authentication.
- Managed services.

Ensure correct:

- Semantic HTML.
- Character encoding.
- Page title.
- Language declaration.
- Viewport metadata.
- Relative asset paths.
- Image alternative text where provided.
- Approved link destinations.
- CSS selectors.
- Responsive layouts.
- Local asset references.

Remove editor-specific controls and unnecessary internal editor markup where safely possible.

Do not include arbitrary JavaScript or custom executable code.

Preserve the appearance of supported editor components.

## 13. Deterministic export

Implement a canonical content manifest.

The manifest should contain:

- Format identifier and version.
- File paths.
- File sizes.
- SHA-256 digests.

Sort file entries deterministically.

Define the canonical JSON serialisation and encoding.

Do not include timestamps or machine-specific paths in deterministic content.

Do not include the manifest itself in its own file list.

Calculate a SHA-256 digest of the canonical manifest bytes.

Ensure the same validated saved revision, using the same exporter version, produces identical website file contents and manifest digest.

Test across:

- Repeated exports.
- Application restarts.
- Conductor restarts.
- Separate installation directories where practical.

Byte-identical ZIP archives are desirable but not required if the individual files and canonical manifest are deterministic.

Document any remaining sources of non-determinism.

This digest will support the signed release records introduced in Milestone 5.

Do not create those release records now.

## 14. Export size limits

Retain the existing provisional limits:

- 256 KiB encoded draft revision.
- 1 MiB individual image.
- 5 MiB generated static website export.

Define separate appropriate limits for portable backup archives.

Measure both compressed and decompressed sizes.

Reject oversized output cleanly without losing the user's saved project or unsaved changes.

Do not silently lower image quality or remove website content to satisfy size limits.

Document the limitations of these prototype restrictions.

## 15. Website preview

Implement a preview mode that accurately represents the generated website.

Prefer previewing the actual exported representation.

The preview must not expose the privileged launcher or editor application context to website content.

Use appropriate isolation, sandboxing and content security policies.

Preserve keyboard navigation and accessibility.

Do not allow untrusted website content to access editor state, signing credentials or privileged application APIs.

Verify desktop, tablet and mobile layouts using actual rendered output.

Viewport switching alone is not proof of responsive behaviour.

## 16. User interface integration

Preserve the latest approved OpenWeb Studio design system.

Add:

- Import project action to the dashboard.
- Export action to the editor.
- Choice between editable project backup and website files.
- Clear descriptions of both formats.
- Website preview.
- Progress and loading states where needed.
- Successful export confirmation.
- Recoverable import and export errors.
- Appropriate unsaved-change handling.

Use plain language suitable for non-technical users.

Do not expose technical implementation details unnecessarily.

Clearly distinguish:

- Saved privately.
- Exported as an editable project.
- Exported as website files.
- Previewed.
- Published.
- Hosted.

Publish must remain disabled or explicitly unavailable until the relevant milestone.

Do not undertake an unrelated visual redesign.

Integrate any existing approved design-agent refinements rather than reverting to an earlier interface.

## 17. Security and privacy

Preserve all previously implemented security controls.

Ensure exported files contain no:

- Signing credentials.
- Capability secrets.
- Private salts.
- Internal tokens.
- Raw conductor errors.
- Machine-specific private paths.
- Unintentionally disclosed Holochain metadata.
- Unrelated private website data.

Review both project archives and static exports for unintended disclosures.

Validate content before import and before generation.

Ensure exported websites cannot unintentionally load unapproved external resources.

Approved external hyperlink navigation should remain distinguishable from automatic external resource loading.

Continue using isolated development networking.

Do not publish synthetic or real websites to the public internet.

## 18. Testing requirements

### Rust and Sweettest

Where applicable, test:

- Imported project persistence.
- Ownership isolation.
- Asset deduplication.
- Invalid asset references.
- Interrupted imports.
- Any introduced index entries.
- Index consistency.
- Stale save protection.
- Concurrency regression.
- Conductor restart recovery.

### TypeScript and Vitest

Test:

- Project archive generation.
- Manifest serialisation.
- Archive import.
- SHA-256 verification.
- Format version handling.
- Asset reference rewriting.
- Missing asset rejection.
- Invalid checksum rejection.
- ZIP traversal attacks.
- Duplicate paths.
- Oversized archives.
- Decompression limits.
- Malformed project data.
- Malicious HTML and CSS.
- Deterministic static export.
- Relative asset paths.
- Sensitive data exclusion.
- Error-state handling.

### Playwright

Test complete user workflows:

1. Create and save a website.
2. Add local images and style components.
3. Export an editable project.
4. Import the archive into a new website.
5. Verify content, design and images are preserved.
6. Export static website files.
7. Inspect the generated website preview.
8. Verify supported responsive layouts.
9. Verify malformed archives are rejected.
10. Verify unsuccessful operations preserve existing data.
11. Verify Publish remains unavailable.
12. Verify keyboard accessibility.
13. Verify operation without external network access.

### Independent portability test

Export a project from Agent A.

Import it into a separate application installation using Agent B.

Agent B must be able to edit and save the imported website under their own identity.

Agent A's private source-chain history and credentials must remain private.

### Standalone website test

Generate a static website.

Serve it through a temporary isolated local HTTP server for testing.

Stop the OpenWeb Studio launcher and conductor.

Load the generated website in a fresh browser context.

Verify:

- Website content renders.
- Styles are applied.
- Images load.
- Local links and supported interactions behave correctly.
- No OpenWeb Studio runtime is needed.
- No external resource requests occur.

This is an independence test, not implementation of the production hosting milestone.

### Regression testing

Continue running all relevant M1, M2 and M3 tests.

Do not weaken existing security controls or alter tests merely to obtain passing results.

Record intentional behaviour changes and the reasons for corresponding test updates.

## 19. Documentation

Update:

- README.md
- CLAUDE.md
- DECISIONS.md
- docs/architecture.md
- docs/schema.md
- docs/dependency-inventory.md
- docs/adr/
- docs/milestone-reports/

Create or update documentation covering:

- Portable project format.
- Static website export format.
- Canonical content manifest.
- Import security model.
- Backup and restoration workflow.
- Revision performance findings.
- Any index or checkpoint architecture.
- Any DNA transition.
- Conductor security advisory assessment.
- Data ownership and portability limitations.

Document the project archive format sufficiently for a future independent implementation.

## 20. Scope exclusions

Do not implement:

- Public Holochain release records.
- Public website directories.
- Public hosting deployment.
- Production hosting infrastructure.
- Custom domains.
- Multi-page website management.
- Real-time collaboration.
- E-commerce.
- AI website generation.
- Distributed hosting marketplaces.
- Production desktop packaging.
- Custom cryptographic encryption.
- Complete agent identity recovery.
- Full signed revision-history migration.

Keep the current milestone focused on website portability.

## 21. Acceptance criteria

Milestone 4 is complete when:

1. All relevant previous regression tests pass.
2. The completed Milestone 3 work is safely integrated.
3. A saved website can be exported as an editable project.
4. The editable archive contains all required assets.
5. Project import creates a functioning new website.
6. A separate Holochain agent can import the project.
7. Imported content and images survive conductor restarts.
8. Import rejects malicious or malformed archives.
9. Imported projects cannot overwrite existing websites silently.
10. Failed or interrupted imports have documented recovery behaviour.
11. A website can be exported as standalone HTML and CSS.
12. Exported assets are referenced correctly.
13. The static website operates without OpenWeb Studio or Holochain.
14. Supported responsive layouts are verified.
15. Repeated exports produce deterministic website contents and manifest digests.
16. No private credentials or unnecessary private data appear in exports.
17. Import and export work without external internet access.
18. Preview accurately represents supported generated website content.
19. The reported revision performance issue is measured and assessed.
20. Any implemented performance optimisation preserves history and concurrency guarantees.
21. Any DNA transition is documented and non-destructive.
22. The conductor security advisories have been investigated and documented.
23. Save, export, preview and publish states remain clearly differentiated.
24. Documentation and dependency inventories are updated.
25. Existing unrelated projects remain unaffected.

If a performance optimisation or DNA change is deferred, provide evidence supporting that decision rather than implementing it solely to satisfy a checklist.

## 22. End-of-milestone report

Stop at the completion of Milestone 4.

Provide:

- Executive summary.
- Acceptance criteria with corresponding evidence.
- Implemented features.
- Screenshots of the actual running application.
- Example editable project archive structure.
- Example static website export structure.
- Portable format specification.
- Import and export security findings.
- Cross-agent portability results.
- Offline operation evidence.
- Standalone website verification.
- Deterministic export results.
- Performance benchmark results.
- Storage growth measurements.
- Any DNA changes and migration results.
- Security advisory assessment.
- Exact test commands and actual results.
- Known limitations.
- Resource usage.
- Dependency changes.
- Git commit summary.
- Outstanding decisions.
- Recommended Milestone 5 implementation plan.

Preserve representative synthetic export fixtures for independent review.

Do not automatically proceed to Milestone 5.

Do not push code, publish project information, contact upstream developers or select a software licence without approval.

You are authorised to begin Milestone 4.
