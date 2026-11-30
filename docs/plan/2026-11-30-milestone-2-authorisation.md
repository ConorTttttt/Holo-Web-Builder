# OpenWeb Studio — Milestone 2 Authorisation (owner, 30 November 2026)

> Recorded verbatim from the project owner's instruction. It accepts Milestone 1 and
> authorises Milestone 2. Together with `2026-11-30-implementation-authorisation.md`, it
> amends `m0-technical-discovery-plan.md`. Where they differ, the most recent owner
> instruction governs, and `DECISIONS.md` continues to govern owner decisions.

# OpenWeb Studio — Milestone 2: Visual Editor Foundation

## 1. Milestone 1 review

I have reviewed your Milestone 1 report.

Milestone 1 is accepted, subject to the outstanding security and authentication follow-up actions described below.

The successful reproducible builds, real Holochain connectivity, Sweettest results, conductor restart tests and isolated networking tests establish a sufficient foundation to proceed.

Preserve all existing working functionality and regression tests.

You are authorised to begin Milestone 2.

## 2. Owner decisions

### Project location

I approve moving the project to an appropriate directory without spaces in its path, provided that:

- All Git history is preserved.
- All project documents are preserved.
- Necessary local development data is preserved.
- No unrelated projects or services are affected.
- Path-dependent configuration is reviewed.
- The relocated project builds and passes its tests.
- The original project directory is not deleted until the move has been verified.

Use an appropriate location on the existing project drive.

Remove the path workaround only after confirming that it is no longer required.

### Upstream Holochain findings

Prepare draft reports for the following findings:

- Sensitive signing information appearing in conductor error messages.
- UDP networking listeners binding to all interfaces.
- Public networking servers being configured by hc sandbox generate.
- Build-directory paths affecting DNA build reproducibility.

Investigate whether these issues are already known or fixed upstream.

Use disposable synthetic credentials and minimal reproductions.

Treat the signing-secret issue as a potential security vulnerability requiring private disclosure.

Do not submit reports, contact developers, publish issues or disclose project information externally until I have reviewed and approved the proposed communications.

These reports must not delay Milestone 2 unnecessarily.

## 3. Milestone objective

Build the initial OpenWeb Studio visual website editor and its application foundation.

The objective is a coherent, usable editor shell that demonstrates visual website editing and prepares the application for real Holochain project persistence in Milestone 3.

Do not attempt to build the complete commercial product.

## 4. Confirmed product principles

Maintain the existing product direction:

- Decentralised core powered by Holochain.
- Optional managed services.
- Desktop first, browser later.
- Static websites first.
- Single-user editing initially.
- Local-first operation.
- Data portability.
- Independent hosting.
- Accessibility for non-technical users.

The primary target audience remains undecided.

The software licence, ownership model and governance structure remain undecided.

Do not make irreversible decisions regarding these matters.

## 5. Security requirements

### Error handling

Implement a safe, structured error-handling layer.

Do not expose raw conductor errors to the browser, application UI, terminal output, logs or test reports.

Map internal errors to appropriate application error codes and safe human-readable messages.

Use allowlisted diagnostic information rather than relying exclusively on regular expressions to remove secrets.

Review existing development logs for potentially exposed credentials without reproducing those credentials in reports.

Revoke or replace affected disposable credentials where necessary.

Add automated tests demonstrating that sensitive values cannot pass through the error-handling boundary.

### Authentication regression

Investigate the intermittent token-reuse test failure.

Distinguish explicitly rejected authentication from timeouts, networking failures and conductor startup delays.

Do not treat a timeout as successful verification of an authentication restriction.

Repeat relevant tests across multiple conductor restarts and document actual outcomes.

### Network isolation

Continue using isolated project-owned networking infrastructure.

Do not use public bootstrap or relay services.

Use the demonstrated network sandbox where appropriate.

Do not change system security settings, use sudo, disable AppArmor or interfere with unrelated services.

## 6. Development launcher

Implement the development-only Node/TypeScript launcher described in the approved architecture.

Requirements:

- Loopback binding only.
- Explicit origin restrictions.
- Authenticated session establishment.
- Protection against cross-origin requests and DNS rebinding.
- No browser access to the Holochain administrative interface.
- Short-lived, single-use authentication tokens where supported.
- Minimum necessary signing permissions.
- Session credentials stored only in memory.
- Signing authorisation revocation on controlled shutdown.
- Safe error handling.
- Project-owned process lifecycle management.
- Persistent project-owned conductor data.
- No automatic connection to public network services.

Document remaining limitations, including behaviour following unexpected process termination.

The launcher must be clearly identified as development-only.

Do not treat it as the final desktop security architecture.

## 7. Frontend technology

Use the approved frontend stack:

- React.
- TypeScript with strict type checking.
- Vite.
- GrapesJS Core 0.23.9.
- Compatible Holochain JavaScript client.
- Vitest.
- Playwright.

Retain the pinned dependency environment.

Do not introduce proprietary GrapesJS Studio SDK dependencies.

Prefer existing framework capabilities over unnecessary third-party libraries.

Record any additional dependencies and their licences.

Keep essential fonts, icons and application resources local.

## 8. Application structure

Implement a basic application shell containing:

### Welcome screen

Provide a simple introduction and a way to enter the application.

Suggested introductory wording:

"Build something that's yours."

"Create websites that you own, control and can publish anywhere."

### Website dashboard

Provide a minimal project dashboard containing:

- OpenWeb Studio branding.
- Create website action.
- A demonstration or temporary project entry where appropriate.
- Basic settings navigation.
- Local connection status.

Do not imply that temporary demonstration projects are already permanently stored.

### Visual editor

Implement a three-panel editing environment:

- Top toolbar for project name, navigation, undo, redo, viewport controls and available actions.
- Left panel for components and layers.
- Central interactive GrapesJS canvas.
- Right panel for selected component properties and styling.
- Bottom status area for connection, changes and errors.

Avoid presenting the default GrapesJS interface as the final OpenWeb Studio experience.

Use GrapesJS as an editing engine within a coherent application interface.

## 9. Design system

Establish a small reusable design system.

Provisional visual direction:

- Modern and minimal.
- Professional rather than experimental.
- Neutral light backgrounds.
- White interface panels.
- Dark charcoal text.
- Restrained deep-teal accent colour.
- Consistent typography.
- Subtle borders.
- Moderate corner rounding.
- Consistent spacing.
- Clear focus states.
- Accessible controls.

Use CSS design tokens for colours, spacing, typography, borders and component states.

Avoid hard-coding inconsistent styles across components.

The visual identity is provisional and must remain easy to change.

Do not spend disproportionate time on decorative elements, marketing pages or branding.

## 10. Initial editing capabilities

Implement a single-page visual editor supporting:

- Adding approved components.
- Drag-and-drop component placement.
- Component selection.
- Component deletion.
- Component reordering.
- Editing headings and paragraphs.
- Editing approved link destinations.
- Basic typography controls.
- Basic colour controls.
- Basic layout and spacing controls.
- Undo and redo.
- Desktop, tablet and mobile viewport previews.
- Accessible alternatives to essential drag-and-drop operations.
- Editable GrapesJS project JSON round-trip.

Initial components:

- Section.
- Container.
- Heading.
- Paragraph.
- Image placeholder.
- Button.
- Columns.
- Spacer.
- Divider.

Defer permanent asset ingestion and persistence to the appropriate later milestone if necessary.

Ensure preview widths do not imply that the generated website is responsive unless responsive behaviour has actually been tested.

## 11. Typed application interfaces

Create the previously approved interfaces:

- ProjectRepository.
- ReleaseRepository.
- AssetRepository.
- WebsiteExporter.

Define clear TypeScript types for project data, project identifiers, revisions, assets, release metadata, export results and application errors.

Keep the interfaces independent of GrapesJS UI components.

Implement only the functionality required for Milestone 2.

Use test doubles only in automated tests.

A clearly labelled, temporary editor workspace may be used for the editing demonstration. It must not be presented as Holochain persistence or silently activated when the conductor is unavailable.

Continue demonstrating genuine Holochain connectivity through the development launcher.

Permanent project persistence belongs to Milestone 3.

## 12. Project data validation

Treat all incoming project data as untrusted.

Implement a project validation boundary before calling GrapesJS loadProjectData or equivalent methods.

Validate:

- Supported project schema.
- Allowed component types.
- Allowed attributes.
- URL schemes.
- Style properties and values.
- Project size.
- Component nesting depth.
- Component counts.
- Unexpected fields where security-relevant.

Prevent:

- Arbitrary scripts.
- Inline event handlers.
- Unsafe URLs.
- Unapproved custom HTML.
- Malicious SVG.
- CSS imports and unapproved external resource loading.
- Remote tracking resources.
- Malicious component definitions.
- Prototype pollution.
- Unexpected executable behaviour.

GrapesJS parser settings alone are not a sufficient security boundary.

Use defence-in-depth measures appropriate to the editor architecture.

Where feasible, add a restrictive content security policy without breaking required editing capabilities.

Add automated malicious-input fixtures.

## 13. Save and export behaviour

Establish clear application state for:

- Unsaved changes.
- Temporary workspace state.
- Holochain connection available.
- Holochain connection unavailable.
- Validation errors.
- Unsupported operations.

Do not display "Saved to Holochain" unless real persistence has occurred.

Do not pretend that static website publishing, backup export or permanent project saving has been implemented if these features are not yet available.

Unavailable actions should be clearly disabled or labelled.

Do not prematurely implement Milestones 3, 4 or 5.

## 14. Testing requirements

### Unit tests

Test:

- Project JSON round-trip.
- Project validation.
- Allowed and rejected component types.
- Unsafe URLs.
- Malicious HTML and CSS.
- Oversized or excessively nested project data.
- Structured error handling.
- Sensitive information protection.
- Repository interface contracts where applicable.

### Browser tests

Use Playwright to demonstrate:

- Application startup.
- Dashboard navigation.
- Creation of a temporary editor workspace.
- Adding components.
- Editing text.
- Selecting and deleting components.
- Styling components.
- Undo and redo.
- Switching viewport widths.
- JSON round-trip.
- Keyboard-accessible editing controls.
- Clear error states.
- Rejection of malicious project content.
- Correct labelling of temporary versus persisted data.

### Integration and regression tests

Continue running:

- Existing Sweettest tests.
- Real conductor smoke tests.
- Authentication restrictions.
- Signing capability restrictions.
- Capability revocation.
- Conductor restart tests.
- Network-isolated tests.

Test launcher access from an unauthorised origin.

Verify that a malicious project cannot obtain session credentials or initiate unauthorised external requests through the tested application paths.

Do not weaken security controls to make tests pass.

Record actual test outcomes, including failures, warnings and skips.

## 15. Documentation and version control

Preserve all existing specifications and Milestone 1 documentation.

Update:

- README.md.
- CLAUDE.md.
- docs/architecture.md.
- docs/schema.md where required.
- docs/dependency-inventory.md.
- docs/adr/.
- docs/milestone-reports/.

Create documentation for:

- Frontend architecture.
- Design system.
- Editor integration.
- Development launcher security.
- Project validation.
- Known security limitations.

Use small, meaningful local Git commits.

Do not push code or create remote repositories.

Do not select a project licence.

## 16. Acceptance criteria

Milestone 2 is complete when:

1. The existing Holochain application still builds successfully.
2. Existing Milestone 1 regression tests pass, with any unresolved warnings explicitly documented.
3. A development-only launcher connects the frontend to a real Holochain conductor.
4. Raw conductor errors and signing credentials are protected from application-controlled output.
5. The React application starts successfully.
6. The website dashboard is implemented.
7. The GrapesJS editor is integrated.
8. Approved components can be visually added and edited.
9. Styling, component selection, deletion and undo/redo function.
10. Desktop, tablet and mobile preview controls work.
11. Editable project JSON can be round-tripped.
12. Unsafe project data is rejected before loading.
13. Vitest and Playwright tests provide evidence of the implemented functionality.
14. The application clearly distinguishes temporary data from persisted data.
15. Documentation and dependency inventories are updated.
16. Existing unrelated projects remain unaffected.

## 17. End-of-milestone review

At the end of Milestone 2, stop and provide:

- Executive summary.
- Completed features.
- Repository structure.
- Screenshots of the welcome screen, dashboard and visual editor.
- Architecture changes.
- Security implementation and remaining risks.
- Authentication regression findings.
- Test results.
- Actual commands executed.
- Known limitations.
- Resource usage.
- Dependency changes.
- Git commit summary.
- Outstanding decisions.
- Recommended Milestone 3 implementation plan.

Include evidence of the actual running application, not conceptual mock-ups.

Do not automatically proceed to Milestone 3.

You are authorised to begin Milestone 2 now, subject to these instructions.
