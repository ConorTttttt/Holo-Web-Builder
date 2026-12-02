# Design Engine integration checkpoint

The Cloud worktrees were clean at DE-0 `fa9b0357ae3fdf1cf7861b1ca88c63495218250e` and DE-1 `9ba9505abb49d26224c104fd6f5965bdc0a85850`. DE-1 directly descends from DE-0. Its base, `646991f32c3a800adf8e3ca02610868f05a6e009`, is already published on the collaboration branch and matches the M6 product tree. Both patches replayed to the exact DE-1 tree in a scratch clone. The incremental bundle recovered the original commit IDs. Reconcile against the active local checkout in an assigned worktree before integrating. That checkout and its conductor were unavailable in Cloud.

| Area | Evidence and status |
|---|---|
| Backup comparison and inspector | The studies use validated editable backups and materialise proposed styles on a copy. Controls cover Architectural and Editorial directions, palette, separate font roles, type scale, spacing, width and radius. Existing values can be retained or explicitly reset. |
| Contrast | PAL-03, PAL-04 and PAL-10 use deterministic opaque contrast, unrounded thresholds and a foreground suggestion. Unknown composition remains a manual review. |
| Native history | Tracking the selector collection restored exact canonical data, selection and an earlier edit in three rendered undo/redo cycles. A partially recorded change can still replace the previous redo branch. Undo alone cannot restore atomicity. |
| Responsive | The Chromium study passed 108 geometry checks with scoped emergency wrapping for text and link buttons. Renderer parity, browser zoom and script shaping await confirmation. |
| Persistence and release | Typecheck, production UI build and 229 focused tests passed on the Cloud reference, including existing editable backup, static export and signed-release fixtures. Live conductor save/reopen and revision restore await local verification. |
| Lifecycle | Vite reproduced `lastComponent` through a queued React state updater that reads GrapesJS selection. Production opened the same preview. Confirm whether mount cleanup retires the instance before the updater reads it. |
| Readiness | The production acceptance gates remain open. Use this branch to review the feasibility work independently of milestone approval. |

Prefer detached validated staging for preview and a single editor history for committed changes. Commit one logical entry only after the live candidate matches canonical expectations. Test exceptions after the first live write with existing forward history. Preserve both the canonical dirty key and the exact redo branch. Treat page and selection identity as part of the transaction contract.

The [proposed persistence ADR](adr/design-engine-theme-compatibility-proposal.md) recommends a versioned authoring envelope, explicit property-level overrides, a deterministic validated projection and independent renderer versioning. Preserve legacy declarations until the author explicitly adopts a theme property. Review a versioned wrapping policy before changing generated CSS. Preserve historical renderer output and existing signed release artifacts.

DE-2 can prepare static section recipes and fixtures while the gates are open. Theme-aware insertion depends on atomic history, stable role bindings and deterministic renderer parity. The existing Notion records contain the detailed rule trace, screenshots, evidence and prioritized local acceptance work. [Architecture and compatibility](https://app.notion.com/p/429b6c6d5c0481768328c9229734803a) · [Acceptance evidence](https://app.notion.com/p/429b6c6d5c04817db7eec1b28c090c0f) · [Roadmap](https://app.notion.com/p/429b6c6d5c0481b4a508c87fb887b43a)
