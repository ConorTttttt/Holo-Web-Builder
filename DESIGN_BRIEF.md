# OpenWeb Studio — product and technical design brief
Version 0.2 | 30 November 2026 | Status: product direction confirmed; prototype engineering baseline proposed; implementation not started or tested

## 1. Purpose and positioning
Create a local-first, no-code, independently hostable website builder powered by Holochain. Users own their editable project data and can publish ordinary websites without requiring visitors to install a hApp. The working name is provisional and has not been trademark/domain checked. Target audience remains explicitly undecided. The general-public selection was qualified by the owner’s later note. Build for non-technical users with broadly useful static pages; creators, small businesses, cooperatives and general consumers are research hypotheses, not selected segments. Do not optimise the product for any one segment until user discovery.

### Confirmed owner decisions
- Decentralised core with optional managed services; no mandatory central account, hosting or storage for authoring or export.
- Desktop-first delivery; browser-only authoring is a later milestone. Browser-based local development UI is not a browser-first product.
- Static websites first; single-user editing first.
- Target audience, outbound licence (Apache-2.0 vs AGPL-3.0), governance and development environment remain open.

### Principles
- Private drafts by default; intentional disclosure only.
- No mandatory SaaS account, platform hosting, token, or proprietary editor SDK.
- Save editable project data separately from generated website files; support portable backups.
- Use Holochain for signed state and verifiable publishing records, not as an HTTP server or bulk media CDN.
- Offline editing is a primary workflow. Explicitly distinguish local commit, peer visibility and hosting success.
- Ordinary browser visitors need no Holochain installation. Design for accessible, responsive, fast static output.
- An open-source core is the intended direction; outbound project licence and commercial governance await owner approval. Keep original code private until licensing and distribution are approved; preserve third-party notices and track provenance. User content and generated site rights must be considered separately from the application licence.

## 2. Product scope
**Technical proof (stages 0–4):** single local agent creates one site with a home page, edits a small trusted set of blocks, saves and reloads a private revision using a real Holochain conductor, works without network, exports a portable project and a static site, explicitly creates a public release manifest, and a second agent observes that manifest. Host exported files on a separate local Caddy process (or documented static HTTP test harness if Caddy is unavailable). Stop the author conductor and show that the hosted files remain available. This proves separation of editing and delivery, not a decentralised hosting network or global durability.

**MVP (after proof):** project dashboard, multiple pages and slugs, responsive design controls, templates, asset library, recoverable revision history, portable project import/export, ZIP/static export, a documented independent hosting adapter, custom domain guidance, desktop packaging for one owner-approved supported OS, keyboard accessibility and clear publish status. A minimal publishing UI may deploy to a user-controlled server after security review. Public project discovery is opt-in. Real domain provisioning and TLS automation need deployment testing. No central service should be mandatory to edit or export.

**Later:** invite-only encrypted collaboration, CRDT sync, optional public template registry, storage/hosting provider marketplace, CMS collections, forms with private submissions, commerce, optional AI generation, cooperative governance. None is an initial coding dependency. No promise of instant collaboration, global content removal, identity recovery, or fully decentralised public hosting.

## 3. UX and functional requirements
### Audience-neutral usability
Use plain-language labels (e.g. “Saved on this device”, “Published”), progressive disclosure of hosting and network details, a starter page, simple presets, keyboard-accessible editing alternatives and actionable errors. No wallet, token or Holochain expertise should be needed for routine use. The proof does not validate market fit. Before polishing the MVP, test onboarding, create/edit/save/export and hosting comprehension with representative novice users and compare candidate segments. Track completion, time to first page and failures without mandatory telemetry.
### Dashboard
Create/open/rename sites; show last saved local revision, last release and hosting state. Empty state and sample project. Rename does not change identity. Archive is not guaranteed erasure.
### Editor
React shell around GrapesJS core. Top toolbar: save, preview, device width, export, publish. Left: pages, blocks and layers. Centre: isolated visual canvas. Right: style and properties. MVP blocks: heading, paragraph, image, button/link, section, columns, navigation and footer. Responsive presets: desktop, tablet, phone. Avoid absolute positioning as default. Provide labelled controls, visible focus and keyboard alternatives for essential operations. Undo/redo is editor-local; restoring a prior saved revision creates a new revision rather than erasing history. No arbitrary user-supplied scripts or untrusted plugins in the proof.
### Editing and persistence
Load GrapesJS project JSON via supported APIs; never rehydrate the editor from exported HTML/CSS. Serialize saves, debounce only after successful manual round-trip is proven; retain an unsaved draft on failure and show retry. On reopen, recover the latest locally committed revision. Avoid silently falling back to mock/localStorage when Holochain is selected. Store only bounded payloads; reject oversized content with a usable error. On concurrent stale saves, reject or expose a conflict rather than silently overwriting; single writer only in proof.
### Publishing
Preview generated output on a separate sandboxed origin/context. Review what will become public, then explicitly sign a release. Export a ZIP or directory with index.html, styles.css, relative asset paths and deterministic manifest. Release creation, replication and deployment are distinct statuses. Hosting may fail after a release is committed; allow retry of identical release. Public data is not guaranteed deletable. MVP publishing must not expose private project JSON, author secrets or drafts. Rollback deploys an older artifact and records a new release/activation reference rather than rewriting history.
### Success criteria
A new user can create, save, reopen, edit offline and export a sample page; a normal browser can view it after the editor stops. Project import works without access to the original provider. Two-agent proof observes the public record but not private draft content. No secret or private draft content appears in exported artifacts or public manifest. Measure workflow completion, save/reopen errors, export validity and propagation time; baseline performance before setting production SLAs.

## 4. Architecture
```
React + TypeScript + Vite / GrapesJS core
       |  typed ProjectRepository and ReleaseRepository
       v
Holochain JS client -> local conductor / Lair keystore
       |                              |
       | private SiteDraft/Revision   | public PublishedSite/Release records
       | on author's source chain      +--> Holochain DHT -> second agent
       v
Static exporter -> files + canonical release manifest -> local/user host (Caddy)
       |                                                    |
       +--> portable editable project backup                +--> ordinary browser
```
Editing and public delivery must not share a trust boundary. Holochain is the authoritative persisted draft store for the proof (not a central database); assets and generated files are local/exported. Public manifest discovery and actual file availability are separate. A second agent can validate owner authorization and inspect hashes, but cannot infer that hosting is available or retrieve files merely from a hash.

### Technology choices
- React, TypeScript (strict), Vite, GrapesJS **core** (BSD-3-Clause); no Studio SDK or paid plugins required. Confirm dependency licences and attribution before public distribution.
- Holochain 0.7 release family; checked recommended set: conductor/hc 0.7.1, HDK 0.7.1, HDI 0.8.1, JS client 0.21.1, scaffold/hc-spin 0.700.1, Lair 0.7.1. Verify official compatibility again at implementation; pin coherent versions and lockfiles. Use official scaffold with compatible Nix/Holonix; if scaffold differs, document evidence rather than improvising API names.
- Rust/WASM integrity and coordinator zomes; start with one DNA and one zome pair, split only when needed. Prefer scaffold layout over imposed monorepo conventions.
- Development UI in browser connecting to local conductor with authenticated app interface; no public admin or app websocket. Desktop is the first end-user distribution target, after the core vertical slice; evaluate the current officially documented packaging paths (including compatible Tauri/p2p Shipyard or Electron/Kangaroo), conductor lifecycle, signing, filesystem access and OS support before selecting a wrapper. Browser-only authoring is deferred; keep platform-specific functionality behind narrow interfaces.
- Vitest for domain/export tests, Playwright for browser workflow, compatible real-conductor multi-agent scenario harness (official tooling or a minimal documented harness using supported APIs). Tryorama and Playground are no longer officially supported as of 0.6.1; do not assume their compatibility or add them by default. Rust checks/tests and actual WASM build. Caddy for independent static delivery test.
- Local asset store adapter; external S3/Garage/IPFS deferred. No mandatory network services for normal editing. Holochain peer discovery/bootstrap/relay may still require infrastructure; document what is used.
- Collaboration: investigate Yjs versus Automerge/Syn only after stable project model. GrapesJS JSON is not itself a CRDT; need component identity, operation mapping, merge/undo rules and offline reconciliation. Signals are not durable storage.

## 5. Domain and data specification (proposed v0)
All public IDs use validated Holochain action/hash types, not unverified string IDs; local site UUID is generated once. Exact Rust/TS shapes follow verified scaffold APIs. Draft entry payloads are private; private entry actions/metadata may still be visible. No secrets in public action/link metadata. No implicit public link for draft discovery. Private drafts are not shared backups.

| Type | Visibility | Key fields and invariants |
|---|---|---|
| SiteDraft | Private | local site UUID, schema version, name, created timestamp; author owns record; stable ID |
| DraftRevision | Private | site UUID, parent revision action hash (optional), schema version, GrapesJS project JSON, asset references; bounded payload; immutable by convention/API; local author queries only |
| PublishedSite | Public | initial public identity record/action hash, optional public display name, schema version; author establishes owner; created only at explicit first publish |
| Release | Public | published site action hash, previous release hash (optional), schema version, digest algorithm, SHA-256 manifest digest, optional safe public locator, public timestamp from action; author must equal PublishedSite action author; immutable |
| PublicRelease link | Public | base = PublishedSite action hash, target = Release action hash; validate base/target types, relationship and link author; use only if necessary for query |
| LocalAsset | Local | content digest, MIME, safe name, bytes/reference; approved image types only; portable archive includes used bytes |

Use private revision history and query source chain to discover sites/revisions. For a small proof linear histories and owner-only writes are sufficient; no ownership transfer. Private-record invariants enforced in coordinator and local validation where supported; don't claim remote peers can inspect private content. Public integrity validation uses verified deterministic dependency retrieval; do not trust a caller-supplied owner field or UI permissions. Reject public entry updates/deletes and invalid link creates/deletes for immutable records unless explicitly designed otherwise. Test unauthorized releases and links even when crafted directly through zome calls. Avoid publishing private revision hashes or identifiers in public records. First publish maps private site UUID to public identity locally, with retry/reconciliation for partial failure. For MVP, define explicit idempotency and branch resolution. Public latest release is not a consensus pointer; surface competing heads or document owner-only linear policy and deterministic display rules. Draft caps proposed: 256 KiB encoded revision target, maximum 1 MiB per image, 5 MiB total export for proof; adjust after testing and account for actual encoded size. Holochain documented maximum entry size is 4 MB, not a target.

### Service contracts (conceptual, not literal Holochain API names)
`createSite(name)`, `listSites()`, `getSite(id)`, `saveRevision(id, expectedParent, projectData)`, `getRevision(hash)`, `listRevisions(id)`, `exportProject(id, revision)`, `importProject(archive)`, `buildStaticSite(projectSnapshot)`, `publishRelease(siteId, manifestDigest, expectedPrevious)`, `listPublicReleases(publishedSiteId)`. Return typed success/errors; distinguish invalid, stale, unavailable, oversized, unauthorized and incomplete. Do not expose admin credentials or private keys in frontend. Adapter interfaces should be small; a memory adapter for tests is fine, clearly marked. Production/proof persistence must use real Holochain.

### Portable formats
Editable backup: versioned JSON envelope, asset manifest and binary assets, optionally ZIP. Include project format version, editor version, checksums, relative paths; no credentials or key material. Import validates bounds and schema, creates a new local project identity unless a reviewed recovery mechanism exists. A backup restores content, not agent key or proof of prior identity. Define key backup/recovery separately before external launch.
Published artifact: UTF-8 files with canonical relative paths; sort file paths, hash raw bytes, canonicalize manifest using a documented deterministic serialization (fixed field ordering, sorted entries; no volatile timestamps in hashed content). Manifest excludes itself to avoid recursive hashing. Store SHA-256 manifest digest in Release; hosting verifies artifact bytes against the manifest. Use safe HTML serialization and relative links; no external CDN dependency in sample; no arbitrary JS, SVG uploads or custom HTML in proof. Validate path traversal, duplicate file names, ZIP bomb/size caps and unsafe URLs. Export a true HTML document with charset, viewport, title and styles. Do not promise ZIP files are identical byte-for-byte unless archive metadata is normalized; test identical manifest digests instead.

## 6. Security, privacy and operations
Threats: malicious peers forging authorship, XSS via editor/asset/import, credential leakage, directory traversal, stale writes, publish retries, device loss, data replication and abuse. Keep conductor admin local and inaccessible to web content; authenticate app calls through supported tooling; never disable signing/validation to pass tests. Isolate preview/published origin from privileged editor; constrain scripts/URLs/asset MIME; reject untrusted archive paths. Use test fixtures only, no real customer data. Test that private entry content isn't available to another agent; distinguish visible metadata and public release identity. A release's hash proves integrity only if independently verified; it does not ensure availability, ownership of a domain, legal rights or moderation.

Before external beta: key recovery strategy, data retention and privacy notices (including UK GDPR where applicable), content abuse reporting and hosting takedown procedure, dependency audit, accessibility review, resource quotas, backup restoration test and support policy. Deleting local or public records does not guarantee deletion of historical peer copies. Public website content must not contain confidential or personal information unintentionally.

## 7. Development plan and test gates
0. **Discovery/spike:** inspect repository and environment (OS, Rust/Nix, Node, package manager, network); verify compatibility, scaffold a real hApp and run a trivial zome round-trip. Record exact versions, commands, outcomes and blockers. Review plan first. No destructive changes.
1. **Editor shell:** one site and home page, 5–8 trusted blocks, preview width, manual save/load with typed adapter, test JSON round-trip. No custom framework rewrite.
2. **Holochain:** private site/revision entries, local query, immutable revision save, actual conductor restart persistence, offline test (disconnect peer networking but preserve localhost), public owner record and signed release integrity. Two-agent tests incl. unauthorized attempts and private payload isolation.
3. **Export/publish:** deterministic artifact manifest, backup/import, static directory or ZIP, explicit public release, independent local host, normal browser smoke test with author conductor stopped. Actual peer propagation bounded polling; no fixed sleep as sole proof. No real hosting credentials.
4. **Review:** run checks and document failures/skips, repeatable setup/demo, architecture decisions, risks and next milestone. No claim of success absent command/test evidence. If infrastructure unavailable, report proof as incomplete and provide reproducible commands, not fabricated results.

Acceptance matrix: clean checkout setup documented; lockfiles; TypeScript/Rust checks; lint; unit tests; WASM/hApp build; actual create/edit/save/reopen on same persisted conductor; offline revision + reopen; oversized payload rejection; stale write rejection; second agent reads public manifest after sync; unauthorized public writes and links rejected; peer cannot retrieve private content; export manifest reproducible and validates; import restores project content; browser view after author shutdown; no draft data/secrets in output. Record command/output/result per check. Mandatory for the completed technical proof (stages 0–4); the initial discovery stage alone does not satisfy these criteria. Packaging, live domains, collaboration and production hosting are deferred.

## 8. Repository and deliverables
Follow generated scaffold; suggested logical layout: `ui/`, `dnas/website_builder/zomes/{integrity,coordinator}/`, `packages/` only if needed, `tests/`, `docs/adr/`, `docs/`, `README.md`, `CLAUDE.md`, pinned flake/lockfiles. Preserve existing repository conventions. Add architecture overview, schema and trust boundaries, run/test/export instructions, decision log and milestone report. Keep changes small, reviewable and no unrelated refactors.

## 9. Remaining decisions
See DECISIONS.md for confirmed, open and provisional items. Read-only technical discovery is authorised by the requested kickoff; obtain approval of the concrete implementation plan before coding. Audience research, licence, governance and packaging OS do not block discovery. Actual tooling availability may block execution. Production deployment, licensing, ownership/governance, public registry, collaborator membership, monetisation and privacy/retention policies require explicit later decisions. Integrity-zome changes can change the DNA hash and split the network; keep the early DNA experimental, document migration/export, and review schema and network seed before external participation.

## 10. Primary references (checked 30 Nov 2026)
- Holochain compatibility: https://developer.holochain.org/resources/compatibility/holochain-0.7/
- Compatibility guidance (including Tryorama status and DNA changes): https://developer.holochain.org/resources/compatibility/
- Apache licence: https://www.apache.org/licenses/LICENSE-2.0.html
- AGPL licence: https://www.gnu.org/licenses/agpl-3.0.html
- Setup: https://developer.holochain.org/get-started/ ; https://developer.holochain.org/get-started/install-advanced/
- Architecture/zomes: https://developer.holochain.org/build/application-structure/ ; https://developer.holochain.org/build/zomes/
- Entries/privacy: https://developer.holochain.org/build/working-with-data/ ; https://developer.holochain.org/build/entries/
- Validation and limits: https://developer.holochain.org/build/validation/
- Packaging: https://developer.holochain.org/get-started/3-packaging-and-distribution/
- GrapesJS storage/pages/API: https://grapesjs.com/docs/modules/Storage.html ; https://grapesjs.com/docs/modules/Pages.html ; https://grapesjs.com/docs/api/editor.html
- GrapesJS licence: https://github.com/GrapesJS/grapesjs
- Caddy static/HTTPS: https://caddyserver.com/docs/quick-starts/static-files ; https://caddyserver.com/docs/automatic-https
- Claude Code planning: https://code.claude.com/docs/en/how-claude-code-works

No integration, benchmark, implemented threat controls, user research or dependency licence audit has been performed yet. This is the versioned development baseline, not a verified working system. The compatibility table and licence texts were rechecked for this revision; other references are retained from the earlier brief.
