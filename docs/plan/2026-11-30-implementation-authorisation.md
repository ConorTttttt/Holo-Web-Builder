# OpenWeb Studio — Implementation Authorisation (owner, 30 November 2026)

> Recorded verbatim from the project owner's instruction. This document amends
> `m0-technical-discovery-plan.md`. Where they differ, this document governs,
> and `DECISIONS.md` continues to govern owner decisions.

I have reviewed your Milestone 0 technical discovery report and implementation plan.

The technical discovery phase is approved. You are authorised to begin implementation, subject to the requirements below.

## 1. Approved decisions

I approve:

1. Using the existing Ubuntu development machine with a project-pinned Holonix main-0.7 Nix environment.
2. Installing the necessary project dependencies through the approved development environment.
3. Initialising a local Git repository with no remote.
4. The proposed proof-of-concept dependencies: React, React DOM, TypeScript, Vite, GrapesJS Core 0.23.9, @holochain/client 0.21.1, Vitest, Playwright, ESLint and fflate, together with the necessary compatible development dependencies.
5. Holochain 0.7.1 and its compatible development stack.
6. The headless Holochain scaffold with a React and TypeScript frontend.
7. Sweettest for Holochain integration testing.
8. The proposed single-DNA architecture with one integrity zome and one coordinator zome.
9. The proposed private draft and public release architecture, subject to validation.
10. The proposed static website export and independent Caddy hosting workflow.
11. The implementation plan described in sections 3–8 of your technical discovery report, subject to the amendments in this instruction.

Pin dependencies and record exact versions and licences.

## 2. Provisional engineering decisions

The following decisions are approved specifically for the proof of concept:

- Private Holochain AssetBlob entries for initial image storage.
- A development-only Node launcher.
- Session signing credentials held in memory, subject to strict security controls.
- PublishedSite hashes shared out of band.
- No global website directory.
- A 256 KiB draft revision limit.
- A 1 MiB individual image limit.
- A 5 MiB website export limit.
- A single-page website editor.

These are not permanent production architecture commitments.

Kangaroo Tauri is the preferred candidate for eventual desktop packaging, subject to compatibility, licensing and security assessment. Do not implement desktop packaging during the initial milestone.

## 3. Protect the existing development environment

There are other Holochain projects and services running on this machine.

Do not:

- Terminate unrelated processes.
- Modify globally installed Holochain binaries.
- Modify unrelated repositories.
- Modify existing conductor databases.
- Change system-level configuration.
- Use sudo.
- Disable AppArmor or browser sandbox protections.
- Perform global Nix garbage collection.
- Interfere with existing Caddy, bootstrap or relay services.

Use isolated project directories, unique ports, project-specific conductor instances and project-owned process management.

Monitor memory and disk usage during builds and integration tests. Limit build concurrency where necessary.

If resource pressure prevents safe implementation, report the issue and request approval before making changes outside the project.

## 4. Architecture requirements

Keep the architecture simple, modular and replaceable.

Introduce typed interfaces for:

- ProjectRepository
- ReleaseRepository
- AssetRepository
- WebsiteExporter

Implement only the adapters needed for the current proof of concept.

AssetRepository must allow a future migration from private Holochain asset entries to local filesystem or distributed object storage without requiring substantial editor changes.

Do not introduce unnecessary abstract frameworks or speculative future infrastructure.

Maintain a clear separation between:

- Visual editing
- Application state
- Holochain persistence
- Media storage
- Website generation
- Publishing
- Public website delivery

## 5. Holochain validation and privacy

Ensure the integrity zome provides meaningful protection against invalid public data and unauthorised release records.

Do not rely exclusively on frontend or coordinator-level checks.

Review validation rules carefully to distinguish:

- Locally available private entry content.
- Public action metadata.
- Public entry content available to distributed validators.

Do not write integrity rules that require remote validators to retrieve private entry content.

Test that another agent cannot retrieve unpublished project content or private assets.

Ensure no private site UUIDs, draft hashes, asset contents, signing credentials or other confidential information are unintentionally included in public release records.

Document the privacy limitations of public action metadata.

Do not claim that private entries provide anonymity or complete activity privacy.

## 6. Development launcher security

The development launcher is strictly a development-only component.

Requirements:

- Bind only to loopback interfaces.
- Restrict allowed origins.
- Never expose the Holochain administrative interface to the browser.
- Authenticate credential issuance and restrict it to the intended development session.
- Scope signing capabilities to the minimum necessary.
- Keep signing credentials out of persistent browser storage and logs.
- Revoke temporary authorisations where supported.
- Do not expose tokens or keys in error messages.
- Prevent unrelated websites from accessing privileged launcher functionality.

Never package the development launcher as the production desktop security architecture.

## 7. Editor security

All imported project data must be treated as untrusted.

Prevent:

- Arbitrary JavaScript execution.
- Script tags.
- Inline event handlers.
- Unsafe URLs.
- Unapproved custom HTML.
- Malicious SVG.
- CSS-based external resource loading.
- External tracking resources.
- Malicious archive paths.
- Archive decompression attacks.
- Oversized project imports.

Validate project data before loading it into GrapesJS, not only during export.

Apply defence-in-depth measures, including appropriate content security policies, sandboxing and explicit allowlists.

Test malicious fixtures automatically.

## 8. Local-first behaviour

The application must work without access to external internet services.

Demonstrate that a user can:

1. Create a website.
2. Edit its content.
3. Save the project to a real local Holochain conductor.
4. Close and reopen the project.
5. Continue editing while external network access is unavailable.
6. Restart the conductor and recover the saved project.
7. Export an editable project backup.
8. Export a complete static website.

Use a network-isolation approach that does not affect unrelated projects.

Stopping bootstrap servers alone must not be presented as conclusive proof of offline operation.

## 9. Publishing reliability

Implement a deterministic static website export with a content-addressed manifest.

The publishing workflow must distinguish:

- Saved locally.
- Exported successfully.
- Release committed locally.
- Release observed by another agent.
- Website successfully hosted.

Test interrupted publishing operations and retries, including failures between individual persistence steps.

Prevent duplicate releases during normal retry operations.

Document any remaining concurrency limitations.

A release record is evidence of a signed publication declaration; it is not proof that website content is available from a public server.

Do not publish real user content or expose test websites to the public internet.

## 10. User experience

The product is intended to become a professional website-building application accessible to non-technical users.

The initial proof should establish a simple but coherent design foundation.

Where practical within the milestone, provide:

- A website dashboard.
- A visual editor.
- A component library.
- Desktop, tablet and mobile preview controls.
- Undo and redo.
- Clear save status.
- Clear export and publishing controls.
- Keyboard-accessible functionality.
- Plain-language error messages.

Establish reusable design tokens and consistent UI components.

Do not spend disproportionate time on visual refinement before proving the architecture.

## 11. Documentation and version control

Preserve the four original specification documents.

Create and maintain:

- README.md
- CLAUDE.md
- docs/architecture.md
- docs/schema.md
- docs/dependency-inventory.md
- docs/adr/
- docs/milestone-reports/

Save the approved technical discovery plan and these amendments within the repository.

Record architecture decisions, assumptions, known limitations and verified results.

Create small, meaningful local Git commits at completed milestones.

Ensure private conductor data, credentials, build artifacts and temporary development files are excluded from Git.

Do not create a remote repository, push code or publish anything externally.

Do not select a project software licence.

## 12. Strategic decisions that remain open

The following are explicitly undecided:

- Primary target audience.
- Apache 2.0 versus AGPLv3 licensing.
- Compatibility and obligations arising from CAL-1.0 dependencies.
- Long-term ownership and governance.
- Production hosting architecture.
- Commercial pricing and monetisation.
- Final desktop packaging approach.
- Identity recovery and ownership transfer.
- Collaborative editing architecture.

Do not make irreversible decisions regarding these matters.

The confirmed product direction remains:

- Decentralised core.
- Optional managed services.
- Desktop first, browser later.
- Static websites first.
- Single-user editing first.
- Data portability.
- Local-first functionality.
- Independent website hosting.

## 13. Implementation process

Proceed with Milestone 1: Scaffold and Real Holochain Connectivity.

The first milestone must demonstrate:

1. A properly initialised local Git repository.
2. A pinned and reproducible development environment.
3. Verified Holochain 0.7.1 tooling.
4. A functioning Holochain application scaffold.
5. Successful Rust and WebAssembly compilation.
6. A successfully packaged hApp.
7. A real zome call.
8. A passing initial Sweettest.
9. Documented setup and execution commands.
10. A milestone report with actual test results.

Do not begin building the full visual editor until this foundation is demonstrated.

At the end of Milestone 1, stop and provide a review report containing:

- What has been implemented.
- Repository structure.
- Exact dependency versions.
- Commands executed.
- Test results.
- Known issues and limitations.
- Security considerations.
- Resource usage.
- Git commit summary.
- Recommended next milestone.

Report genuine failures rather than replacing required functionality with mocks.

Do not automatically proceed to subsequent milestones until I have reviewed the report.

You are authorised to begin Milestone 1 now.
