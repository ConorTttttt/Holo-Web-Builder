# Proposed ADR · Persistent website themes

**Status** Proposed for owner review. The branch implements a backup-copy inspector and a live canvas history experiment.

## Baseline and provenance

The requested /mnt/holochain/openweb-studio checkout was absent from this Cloud computer. The accessible branch was clean at fa9b035. The transferred patch matched a fresh format-patch of 646991f..fa9b035 byte for byte. The fetched remote M6 product tree is fe6319f. Its documentation successor is 646991f. The remote default branch remains at M1. The active local milestone, unpublished changes and recent approvals still need verification by an agent with access to the original checkout. The reference uses Holochain 0.7.1, HDK 0.7.1, HDI 0.8.1 and GrapesJS 0.23.9.

## Alternatives

| Approach | Compatibility and persistence | History and output | Trade-off |
|---|---|---|---|
| Materialise existing v1 style declarations | Uses current validator, GrapesJS JSON, Holochain revisions and editable backups | Ordinarily exports through the v1 renderer. Editor undo still needs joint selector and rule tracking. | Suitable for experiments and portable copies. Ownership and reset intent are lost on reopen. |
| Versioned authoring envelope with semantic bindings and overrides | Requires reader/writer, backup and canonical comparison changes. GrapesJS sees only the validated projection. The launcher and revision layer must validate both forms within existing limits. | Native history needs a command boundary for semantic state and the projection. Renderer version and referenced assets determine reproducible output. | Recommended for review. Explicit semantics survive reopening. Bound additional data and cache invalidation. |
| Store semantic rules and compiled output as independent authorities | Needs consistency checks at every read, save, import and restore. Stored CSS adds another input grammar. | Stale compilation can change export or release hashes despite unchanged theme data. | Use generated output as an ephemeral, revalidatable cache or immutable release artifact. Avoid two editable authorities. |
| Sidecar or local preferences | Simple for temporary previews. Backups, revision restoration and cross-device reopen lose the association without a versioned contract. | History is difficult to synchronize with GrapesJS. | Useful for preview width and inspector state. Insufficient for theme ownership. |

## Proposed semantic model

Use a versioned envelope outside GrapesJS. A theme stores a palette of paired surface roles, typography roles, spacing, shape and width tokens. Stable element IDs identify bindings and local property overrides. Give presets stable IDs and versions. Freeze the chosen token values in each saved revision so changing a catalogue cannot restyle a saved project. Record document format and renderer version independently.

Resolve explicit element value, then bound component role, then theme default, then frozen renderer default. Define property-level reset as deleting that override after confirmation. Preview scoped edits using the current authoring revision as the base. Treat authored declarations from legacy v1 as unclassified. Preserve their exact values and show them as existing values. A user can adopt the theme for one property, one semantic pair or selected elements. No inference from a matching literal or automatic import migration.

| Candidate DE-1 roles | Later |
|---|---|
| Page background and foreground, secondary surface with foreground, muted text, primary action and foreground, secondary action and foreground, accent and decorative border | Control border and focus states require adjacency and effective-state evidence before becoming user-configurable. |
| Display, main, section and subordinate headings, body, supporting, caption and action text. Implement only roles with approved component mappings. | Bundled fonts, responsive functions, explicit H5/H6 creation and user-authored font assets. |
| Small, standard and large gaps, content and section padding, page gutters, button and surface radius, reading/standard/wide containers. | Layered materials, arbitrary grid spans, authored breakpoints, page-level overrides and automatic mode switching. |

## Transaction architecture

The preview resolver builds a validated candidate without writing live state. For the eventual integration, use one editor history, validate in isolation and verify the expected post-apply canonical state. On the pinned editor, registering the SelectorManager collection tracks both the ID selector and CSS rule in a native grouped change. Register once per experimental instance and use its destruction lifecycle for cleanup. Same-turn grouping is upstream behaviour and needs a pinned regression. Current v1 only supports one page. Save/restore can reset history by existing design. Inspect listener lifetime and profile near the 2,000 component and rule limits before enabling broad operations.

Native undo after a partial mutation restores content but creates redo for the failed edit and truncates an earlier redo branch. Do not call that an atomic failure recovery. Explore a staged command inside the existing history where recording occurs after all live writes and validation succeed, or an approved transactional history adaptor with fault injection. Snapshot substitution alone loses existing undo history and model selection references. The hybrid recommendation is detached snapshots for preview and validation plus a single transaction-aware editor history for committed edits. The backup inspector uses its own copy history and has no association with a live editor instance.

## Responsive proposal

Test normal word breaking with emergency overflow-wrap:anywhere scoped to heading, paragraph and link-CTA text. In a study, this applies only when the browser lacks a normal break opportunity. It also contributes to min-content sizing. Keep flex children shrinkable and retain image aspect ratios with constrained inline size and automatic block size. Evaluate hyphens:auto independently per correctly declared language and available browser dictionaries. Delay authored hyphenation until language handling and shaping, text selection and line breaks have human review. Avoid break-all. Keep the trusted browser experiment separate from the v1 stylesheet.

Before turning this into a website feature, approve a renderer version and use common canvas/export rules. If users can tune wrapping, add an explicit enum to project validation, editor controls and exporter under that version. Exercise italic and accented German, connected Arabic script, URL wrapping, real browser zoom, clipping and missing image semantics. Horizontal scroll measurements establish only geometry.

## Security and release compatibility

Validate both the authoring envelope and all compiled output through approved types and value grammars. The renderer captures exact resources and ordering. Limit targets, bytes, nesting and asset references. Forbid author-generated selectors, CSS functions and network resources. Restrict preview to generated output and keep the iframe sandbox. Preserve historical bytes and the v1 renderer for old exports. Old revisions reopen with their original rendering. An explicit upgrade creates a new revision. Test mixed version backups, deterministic output, exact revision restoration, rollback and old manifest digests before approving any persisted format.

## DE-1 sequencing

1. Reconcile with active local work and current owner approvals. Run the existing Holochain test environment and verify baseline historical release artifacts.
2. Approve wrapped text policy and renderer version. Add responsive fixtures and continue proof under real zoom and visual review.
3. Prove atomic live command failure handling and preserve both undo and redo branches. Profile the pinned GrapesJS collection lifecycle.
4. Approve schema, renderer dispatch and backups ADR details. Prototype an envelope reader/writer and migration of a private synthetic backup only.
5. Connect role-aware colour, system typography, spacing and containers after the persistence and transaction gates. Run novice comparisons with real content.

Sources and rule IDs: DE-C01, DE-C03, DE-C05, DE-C06, DE-C19, DE-C20, PAL-03, PAL-04, PAL-10, PAL-16, TYPO-09, TYPO-31, TYPO-32 and PM-LAY-06. The complete research register remains in the Notion Design Engine plan.
