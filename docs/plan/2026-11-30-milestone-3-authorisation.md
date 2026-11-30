# OpenWeb Studio — Milestone 3 Authorisation (owner, 30 November 2026)

> Recorded verbatim from the project owner's instruction. It accepts Milestone 2 and
> authorises Milestone 3. Where it differs from earlier plan text (including the
> Milestone 3 plan in section 16 of the Milestone 2 report), this authorisation takes
> precedence. Reconciliation: `docs/milestone-reports/m3-private-persistence.md` §3.

---

# OpenWeb Studio — Milestone 3: Private Holochain Persistence and Local-First Operation

## 1. Milestone 2 review

I have reviewed your Milestone 2 summary.

Milestone 2 is accepted based on the reported completion of all 16 acceptance criteria, the 19-step verification process and the successful unit, browser, launcher, Sweettest and conductor integration tests.

Preserve all existing functionality, security controls, documentation and regression tests.

You are authorised to begin Milestone 3, subject to the requirements below.

## 2. Owner decisions

### ADR 0007

The architectural change described in ADR 0007 is approved.

Holochain signing credentials must remain within the privileged local launcher and must not be transferred to the browser.

The browser must communicate through a narrowly scoped, authenticated application interface.

Do not expose:

- Holochain signing credentials.
- Capability secrets.
- Administrative interfaces.
- Raw conductor errors.
- Arbitrary zome-call functionality.
- Unrestricted local filesystem access.

Maintain explicit allowlists of permitted operations and validate request payloads.

The launcher remains development-only. Production desktop security architecture will be assessed separately.

### Project location

The confirmed permanent project directory is:

`/mnt/holochain/openweb-studio`

Continue all development in this directory.

Do not modify or delete the previous project folder in Downloads. Retain it as a temporary recovery copy until I explicitly approve its removal.

### Upstream reports

Retain the prepared upstream drafts.

Do not submit any reports, contact external developers or publish project information without my approval.

For the signing-secret issue, establish an appropriate private disclosure route before sharing reproduction details.

Respect Holochain's AI contribution policy and applicable disclosure requirements.

Do not duplicate existing upstream issues unnecessarily.

Upstream communication is not part of the Milestone 3 implementation scope.

## 3. Review the existing Milestone 3 plan

Read the complete Milestone 2 report, including its Milestone 3 implementation plan in section 16.

Reconcile that plan with these instructions.

Where the instructions conflict, follow this authorisation and document the difference.

Identify genuine architectural blockers before implementation.

Do not restart the entire project planning process or request approval for routine reversible engineering decisions.

## 4. Milestone objective

Implement genuine private website persistence using the existing Holochain application.

By the end of this milestone, a user must be able to:

1. Create a website.
2. Save its editable project data.
3. Close the editor.
4. Reopen the saved website.
5. Restart the conductor.
6. Recover the same website and associated assets.
7. Edit and save without external internet connectivity.
8. View previous saved revisions.
9. Restore a previous revision without destroying history.

The real Holochain source chain must be the authoritative persistent store for saved projects.

Do not substitute browser localStorage, IndexedDB, a centralised database, mock repositories or temporary filesystem JSON for the required Holochain persistence.

Temporary in-memory editor state is permitted for unsaved changes.

## 5. Confirmed product direction

Maintain the agreed principles:

- Decentralised core.
- Optional managed services.
- Desktop first, browser later.
- Static websites initially.
- Single-user editing initially.
- Local-first functionality.
- Data portability.
- Independent website hosting.
- Privacy by default.
- Accessibility for non-technical users.

The primary target audience, software licence, ownership model and governance remain undecided.

Do not make irreversible strategic decisions.

## 6. DNA and schema changes

Introduce the private entry types required for this milestone:

- SiteDraft.
- DraftRevision.
- AssetBlob.

Use the existing single-DNA architecture with one integrity zome and one coordinator zome.

Keep public website publishing entry types deferred until Milestone 5.

Document the schema before finalising its implementation.

Use explicit schema versions and stable project identifiers.

Record:

- Previous DNA hash.
- New DNA hash.
- Entry visibility.
- Entry fields.
- Validation rules.
- Coordinator responsibilities.
- Persistence assumptions.
- Future migration considerations.

Create a new isolated development data directory for the new DNA.

Preserve existing development conductor data.

Do not silently delete old databases or introduce automatic destructive reset behaviour.

Do not modify unrelated Holochain applications.

## 7. SiteDraft requirements

Each website must have a stable private identity.

Provide the functionality necessary to:

- Create a website.
- List the current owner's websites.
- Retrieve a website.
- Display its name.
- Display creation and latest-save information.
- Retrieve its current saved revision.

If renaming is implemented, define how the new name is recorded without rewriting historical data.

Do not use a public DHT directory for unpublished websites.

The dashboard must discover saved websites from the owner's actual Holochain source chain.

Website listings must survive application and conductor restarts.

## 8. DraftRevision requirements

Persist the validated editable GrapesJS project data.

Each revision should contain or reference:

- Website identity.
- Schema version.
- Parent revision where applicable.
- Editable project JSON.
- Referenced assets.
- Sufficient information to reconstruct the saved website.

Use an immutable revision history.

Enforce the provisional 256 KiB encoded revision limit.

Validate project structure and ownership.

Derive ownership from the authenticated agent and actual source-chain records rather than trusting caller-supplied ownership fields.

Prevent revisions from referencing another agent's private website.

Prevent invalid parent references and cross-project revision references.

Reject unsupported schema versions and invalid asset references.

Use deterministic, appropriate validation rules.

Do not require distributed validators to retrieve private entry contents.

Document which rules are enforceable during local authoring and which can be verified by remote validators using available public action information.

## 9. Save behaviour and concurrency

Implement explicit saving first.

Do not automatically create a source-chain entry for every editor change.

Track the difference between the current editor state and the most recently confirmed saved revision.

Avoid creating redundant revisions when the project has not changed.

Use an expected-parent or equivalent optimistic concurrency mechanism.

Prevent silent overwrites when multiple editor windows attempt to save the same website.

Use appropriate source-chain ordering and transaction semantics. Do not assume that an application-level latest-revision query alone guarantees concurrency safety.

Test concurrent saves and stale revision requests.

Address interrupted saves and ambiguous results.

If a save may have committed before a response was lost, reconcile the saved state before retrying.

Use a stable operation identifier or another documented idempotency mechanism where appropriate.

The editor must retain unsaved changes when a save fails.

Do not show a successful save until persistence has been confirmed.

## 10. AssetRepository implementation

Implement the approved AssetRepository interface using private Holochain entries.

Maintain the abstraction so alternative storage backends can be introduced later.

Initial supported formats:

- PNG.
- JPEG.
- WebP.
- GIF.

Reject SVG, arbitrary executable content and unsupported formats.

Use the provisional 1 MiB individual asset limit.

Validate:

- Actual encoded size.
- Declared media type.
- File signatures.
- Content integrity.
- SHA-256 digest.
- Reasonable decoded image dimensions.
- Resource consumption limits.

Deduplicate identical assets within the owner's repository.

Do not trust the original filename or MIME declaration.

Avoid embedding image bytes directly into saved project JSON.

Use stable asset references and resolve them through the approved local asset interface.

Ensure images remain available after browser, launcher and conductor restarts.

Prevent external image fetches and unintended remote resource loading.

Document append-only storage growth and the limitations of asset deletion.

## 11. Repository integration

Implement the real Holochain-backed ProjectRepository and AssetRepository adapters.

Maintain the existing typed repository boundaries.

Keep application state and GrapesJS components independent of direct Holochain transport details.

The launcher must expose only the necessary authenticated application operations.

Validate requests on both sides of the browser-to-launcher trust boundary.

Reject unexpected function names, unsupported arguments and excessive payloads.

Grant signing capabilities only for the required zome functions.

Never expose raw conductor exceptions.

Do not introduce generic arbitrary zome-call endpoints.

ReleaseRepository and WebsiteExporter may remain unimplemented where their functionality belongs to later milestones.

## 12. Dashboard improvements

Replace temporary demonstration project listings with real saved website listings.

Provide:

- Create website.
- Open website.
- Website name.
- Last saved information.
- Empty-state guidance.
- Loading states.
- Recoverable error states.

A newly created unsaved workspace must remain clearly distinguished from a persisted website.

Do not use fabricated saved-project records.

If deletion or archiving is not implemented, clearly disable or omit those operations.

Do not imply that removing a website from the dashboard physically erases its historical source-chain records.

## 13. Editor improvements

Connect the existing visual editor to real project persistence.

Enable:

- Save.
- Save keyboard shortcut.
- Reopening saved websites.
- Local image insertion.
- Unsaved-change warnings.
- Basic revision history.

Ensure the existing editor retains:

- All nine approved components.
- Styling controls.
- Undo and redo.
- Keyboard-accessible editing.
- Viewport switching.
- Project validation.

Validate loaded data before passing it into GrapesJS.

Preserve the current design system.

Do not undertake an extensive visual redesign during this milestone.

Export and Publish must remain disabled and accurately labelled as future functionality.

## 14. Revision history

Provide a basic interface for listing saved revisions.

Allow the owner to inspect or restore an earlier saved revision.

Restoration must create a new revision based on the earlier content, with the current latest revision as its parent.

Do not rewrite or remove previous records.

Ensure restored asset references remain valid.

Defer visual version comparisons and advanced branching.

## 15. Local-first behaviour

Demonstrate operation with external networking unavailable.

The user must be able to:

- Start or reopen the application.
- Create a website.
- Edit components.
- Insert local assets.
- Save.
- Close the editor.
- Reopen the saved website.
- Restart the conductor.
- Recover the saved project.

Use the existing isolated network namespace.

Do not modify system networking or interfere with unrelated services.

Do not merely stop bootstrap servers and describe that as comprehensive offline testing.

Distinguish external network unavailability from local conductor unavailability.

If the conductor becomes unavailable, preserve current in-memory edits and show an accurate error state.

Do not silently fall back to alternative persistent storage.

## 16. Privacy and security

Private website content and asset bytes must remain private Holochain entry data.

Test the visibility boundaries using two independent agents on the same isolated test network.

Agent B must be unable to retrieve Agent A's:

- Website draft content.
- Project JSON.
- Private images.
- Private revision content.

Verify that the peer has synchronised relevant public action metadata before concluding that private content is inaccessible.

Test both direct data-retrieval paths and application API access.

Do not assume that inability to retrieve data proves privacy if the agents have not successfully established network connectivity.

Document the visibility of action hashes, author identifiers, timestamps and other associated public metadata.

Do not claim complete anonymity, encryption at rest or secure deletion unless separately implemented and verified.

Maintain all existing launcher security controls and malicious-input protections.

Check that stored assets and project content cannot introduce executable behaviour or external tracking requests.

## 17. Performance and storage

Measure:

- Website creation time.
- Save latency.
- Project reopening time.
- Asset insertion time.
- Revision history retrieval time.
- Conductor restart recovery time.
- Source-chain growth across repeated saves.
- Asset deduplication effectiveness.

Use synthetic projects of representative sizes.

Do not introduce premature caching databases or additional infrastructure.

Report meaningful performance bottlenecks rather than hiding them.

## 18. Testing requirements

### Rust and Sweettest

Test:

- Creating private website drafts.
- Listing saved websites.
- Saving valid revisions.
- Rejecting malformed revisions.
- Rejecting invalid parent references.
- Rejecting cross-project references.
- Rejecting oversized entries.
- Rejecting stale and conflicting saves.
- Asset validation and deduplication.
- Revision restoration.
- Persistence across conductor restart.
- Private content isolation between agents.

### TypeScript and Vitest

Test:

- Repository contracts.
- Project serialisation.
- Schema validation.
- Asset references.
- Save-state transitions.
- Stale revision handling.
- Retry reconciliation.
- Structured error mapping.
- Malicious project data.
- Asset validation.

### Playwright

Test the real application against a real conductor:

- Create a website.
- Add and edit components.
- Insert a local image.
- Save the website.
- Return to the dashboard.
- Open the website again.
- Confirm the content and image remain intact.
- Restore an earlier revision.
- Detect unsaved changes.
- Recover from a failed save.
- Handle conductor unavailability.
- Detect concurrent editor changes.
- Reject malicious content.
- Operate with external networking unavailable.
- Recover after a full application and conductor restart.

Continue running all relevant Milestone 1 and Milestone 2 regression tests.

Do not weaken the browser sandbox, network isolation or authentication restrictions.

Record all actual results, failures, warnings and skipped tests.

## 19. Documentation and version control

Update:

- README.md.
- CLAUDE.md.
- docs/architecture.md.
- docs/schema.md.
- docs/dependency-inventory.md.
- docs/adr/.
- docs/milestone-reports/.

Document:

- Holochain persistence architecture.
- Private data boundaries.
- Repository implementation.
- Asset storage.
- Revision lifecycle.
- Save conflict handling.
- Database transition.
- Offline test methodology.
- Known storage limitations.
- Future migration considerations.

Maintain meaningful local Git commits.

Keep DNA-changing commits identifiable.

Do not create a remote repository, push code, publish project content or select a software licence.

## 20. Scope exclusions

Do not implement:

- Static website export.
- Portable project backup and import.
- Public release records.
- Public website hosting.
- Custom domains.
- Multiple pages.
- Real-time collaboration.
- E-commerce.
- AI website generation.
- Production desktop packaging.
- Distributed hosting marketplaces.
- External account services.

These belong to later milestones.

## 21. Acceptance criteria

Milestone 3 is complete when:

1. All relevant previous regression tests pass.
2. The new DNA builds reproducibly.
3. The database transition is documented and non-destructive.
4. A user can create and save a real website.
5. The dashboard retrieves saved websites from Holochain.
6. Saved website content survives editor reloads.
7. Saved content survives conductor restarts.
8. Local images are persisted and restored.
9. Identical assets are deduplicated.
10. Revision history is available.
11. Restoring a revision preserves history.
12. Invalid and oversized data is rejected.
13. Stale and concurrent saves cannot silently overwrite content.
14. Another agent cannot retrieve private draft or asset content.
15. External internet access is unnecessary for the tested editing workflow.
16. Failed saves preserve unsaved editor changes.
17. No signing credentials or raw conductor errors reach the browser.
18. Existing network-isolation protections remain effective.
19. Automated tests provide evidence of the implemented behaviour.
20. Documentation and dependency inventories are updated.
21. Existing unrelated projects remain unaffected.

## 22. End-of-milestone review

Stop when Milestone 3 is complete.

Provide a report containing:

- Executive summary.
- Acceptance criteria and corresponding test evidence.
- Implemented features.
- Screenshots of the actual application.
- Persistence architecture.
- Final entry schemas.
- Previous and new DNA hashes.
- Database transition details.
- Private data validation findings.
- Two-agent privacy test results.
- Offline operation evidence.
- Save concurrency and retry results.
- Asset storage and deduplication results.
- Performance measurements.
- Storage growth measurements.
- Security findings.
- Test commands and actual results.
- Known limitations.
- Resource usage.
- Git commit summary.
- Outstanding owner decisions.
- Recommended Milestone 4 plan.

Do not proceed automatically to Milestone 4.

Report failures accurately. Do not replace required Holochain functionality with mocks.

You are authorised to begin Milestone 3.
