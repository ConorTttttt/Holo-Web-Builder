# Detached import architecture

## Stages and trust boundaries

| Stage | IMP-0 behaviour | Proposed production work |
| --- | --- | --- |
| Acquisition and identification | In-memory named byte arrays. ZIP magic and structure check. HTML opening and UTF-8 checks. Resource media identified from bytes. Reserved native backup extension and archive layout refused in this path. | Browser file picker and bounded worker handoff. Add acquisition adapters without changing conversion. |
| Archive | Reuse `shared/zip.ts` directory validation and streaming-bounded extraction with external source budgets. Ignore unrecognised members. Reject a nested ZIP in a source member. | Evaluate broader archival compatibility only with equivalent bounded structural checks. |
| HTML | parse5 yields an inert HTML tree with offsets. Keep an allowlist of attributes and source hints. Discard executable and foreign subtrees. | Worker isolation, richer source locations and stack or parser interruption support. |
| CSS and Tailwind | PostCSS directives, rules and declarations become inert records. Acorn extracts a literal Tailwind theme. Pinned local v3 core generates an inspection stylesheet from bounded classes. | Evaluate v4 adapter, real responsive authoring and explicit plugin profiles. |
| Tokens | Parse bounded Markdown YAML blocks, YAML and JSON. Reject tags, anchors, aliases, unsafe keys and duplicate values. Resolve typed leaf references independently. | Review composite references, token type coverage, explicit adoption and import/export versioning. |
| Assets | Reconcile paths from the in-memory map. Extract embedded allowed raster bytes, sniff and hash. Keep missing dependencies as findings. | Browser real decode with memory and pixel caps before confirmation, replacement UI and explicit acquisition. |
| Intermediate model | Data carries source ID, digest, offset, tree shape, text, declarations, conditions, optional provider hints, diagnostic locations and resource references. | Persist only the approved native representation. Introduce a future reviewed authoring format if necessary. |
| Projection | Convert one selected document using existing component and style grammars. Run the unchanged `validateProject` boundary. | Evidence-led expansion of editable mappings, with a user review for losses. |
| Review and persistence | Detached candidate. Proof uses existing backup and static export functions. No product route. | Generate preview from the candidate. Confirm creation as a new private site via the established portability workflow. |

An acquisition adapter delivers bounded files plus optional inert hints such as screen identity and dimensions. A file parser produces the shared model. A projector targets the current native version. The implemented `inspectFiles` contract is the entry point for filesystem-independent proof. The inspection record and source bytes are transient. There is one renderer and one editor architecture. A provider or a CSS grammar upgrade must never get a special path into a live project.

## Model and mapping decisions

Source component IDs are deterministic traversal IDs independent of provider names and native document IDs. Imported fragment links resolve only to unique projected anchors. Relative and ambiguous destinations remain review findings. Data attributes including `data-component-id`, `data-component-type`, `data-component-variant`, `data-design-text-token` and `data-stitch-vh` are bounded evidence. Projection uses the actual element and declarations. Hints confer no component privileges or style ownership.

Exact byte identity establishes duplicates. A secondary comparison uses body structure, normalised text, link and image evidence, classes and styles. It assists review and cannot establish page identity or visual equivalence. Device width inferred from a filename is labelled as a hint. Distinct source documents require a choice. Future matching should start with verified provider relationships, then score repeated stable metadata, text, structure, asset hashes and semantic roles. Ambiguity stays unresolved. Compare proposed overrides to each original variant and permit rejection of individual matches.

## Threat model

The attacker controls bytes, names, markup, embedded scripts, declarations, metadata, resource references and inter-document links. Their goals include execution, requests to external systems, credentials or local file disclosure, active navigation, excessive CPU or memory, unsafe persistence and unintended publication.

- Source parsing uses no browser DOM, iframe, file or network resolver. parse5 scripting is disabled and scripts, handlers, refresh, base URLs and foreign markup never enter native data. Imported styles and configuration are parsed as data. Local Tailwind receives freshly constructed inputs and approved theme groups. Links are grammar-checked. Relative links, placeholders, unsafe schemes, and parameter-bearing links require review. Native export renders text and attributes with the existing escaping and CSP.
- ZIP readers compare local and central headers, reject malformed paths and overlapping entries, enforce checksum and streamed size, and reject special file types. Only the temporary byte map is addressable. A case-folded collision across supplied files also fails the batch. Nothing from an archive is written to disk by the engine.
- YAML is visited as an AST before materialising scalar, array and null-prototype mapping data. Alias or explicit tag evaluation is excluded. References cannot escape the file's token table. The private fixture inventory stores hashes, measured metadata and local member paths. Committed evidence excludes raw declarations, arbitrary selectors, URLs and content. Review UX uses text rendering for all source strings and escapes report exports.
- Imported raster resources are restricted to PNG, JPEG, GIF and WebP under existing sniffing limits. Oversized data is never passed to a decoder by the engine. PNG size hints in the review are from unverified headers until a real decode confirms them. Supported resource IDs come from SHA-256 of decoded bytes. SVG, fonts, scripts and executable project formats remain outside exposure.
- The preview target is the existing generated output inside an opaque sandbox. For production, block all navigation in review, keep CSP, and pass verified pixels only. No imported source in `srcdoc`. Forms, tracking sources, browser actions, external credentials, private assets and publication are out of the prototype.
- Current cancellation checks cover file, archive and resource phase boundaries. Fatal budget failures clear documents and assets so partial work cannot project as a batch. Synchronous parser and compiler execution is still non-interruptible. A production worker needs a host-side deadline, abort-and-discard semantics, memory and aggregate processing measurements, a bounded cache, fuzzing and browser decode tests. The prototype uses byte and work budgets rather than a verified hard memory or wall-time quota.

| Boundary | IMP-0 budget |
| --- | --- |
| ZIP / aggregate input and expansion | 12 MiB archive, 16 MiB aggregate, 96 entries, 2 MiB per entry, 150:1 declared DEFLATE ratio |
| HTML | 24 documents, 2 MiB per source, 8,000 visited nodes including text/comments, 64 element levels, 1,000 distinct class names |
| CSS | 256 KiB combined authored sources per screen, 24 style sources, 2,000 rules, 12,000 declarations, 300-character selectors, 512-character values, bounded matching work |
| YAML and resources | 128 KiB token file, 24 blocks, 16 nested levels, 1,024 token leaves, 32 reference hops, 512 resource records, 3,000 diagnostics |
| Raster | Native 1 MiB each, longest side 8,192 px, 32 Mi pixels, 500 frames |
| Native storage/export | 256 KiB project JSON, 2,000 component/rule records, depth 24, one page/frame, 5 MiB static output |

The feasibility limits apply before crossing the native boundary. Native backup limits, the existing strict restore path and both DNAs retain their established formats. [Native import security](../security/import-security.md) · [Data schema](../schema.md) · [Backup format](../formats/project-backup.md)

## Design Engine and workflow gates

Import should construct explicit existing declarations first, with no semantic ownership inferred from equal values. Detached candidates can propose bindings for palette roles, surface pairs, text, spacing, widths and corners. Elevation, motion, breakpoints, borders, component-specific and appearance tokens need approved capability definitions. The owner chooses any adoption and every adoption must remain reversible. The existing DE-1 goals still require exact Redo preservation under partial failure, conductor save/reopen and restore, renderer parity including zoom and multilingual shaping, resolution of the selection lifecycle issue, and approval of the versioned authoring envelope.

For an approved create-new flow, validate and re-read the complete candidate, decode referenced rasters; then use the existing private image workflow and one atomic new-site creation with explicit confirmation. Abandoned writes can leave unreferenced private images, as in restore. A future insert-into-existing operation needs an atomic command that preserves dirty state, selection, active page, unsaved changes, assets and the exact Undo and Redo histories. A staging failure must leave all of them intact. [Design Engine integration review](../design-engine-integration-review.md) · [Proposed envelope ADR](../adr/design-engine-theme-compatibility-proposal.md)

## Multi-page and internationalisation proposal

The integrity validator and v1 editor permit one page and one frame. A future reviewed contract should version page IDs and route tables, add shared component definitions with typed overrides, and keep per-site themes and digest-indexed assets reusable. Keep IDs stable on rename. Detect duplicate route paths and unresolved links before export, and offer explicit mappings only. A versioned renderer should generate a deterministic file set and stable relative navigation; the release verifier should dispatch by manifest version and retain acceptance of historic artifacts. Check integrity, coordinator validation, launcher, backups, migrations, signed manifests and older clients before adding any persistent fields or changing a DNA.

A localised variant should carry stable page ID, canonical path, language, text direction and optional localised component bindings. Preserve Unicode text and prove connected Arabic shaping, Japanese line breaking, German wrapping, keyboard order, zoom, long URLs and text-spacing overrides. Evaluate logical properties, language-qualified font fallbacks, per-language font subsets, direction controls and copy/paste. Current plain-text validation rejects some legitimate formatting and shaping controls. Compare bounded, language-aware allowlists with text-control protections rather than broad relaxation. Export currently accepts a bounded language tag, while v1 backup lacks document language and direction. `picture`, `srcset`, `sizes` and image asset sets need their own project/renderer review. Cross-language and cross-page raster deduplication can reuse byte digests once multi-page storage is approved.

## Roadmap for owner review

1. Restore the missing FORM & FIELD fixture and run the existing report with intended viewport metadata. Review fixture redistribution permission separately.
2. Run conductor-backed and revision/signed-release regressions with the pinned flake in the authorised local environment. Review DE-1 and the product baseline with current maintainers.
3. Approve IMP-1 only after detached worker budgets, image decode, exact review diagnostics and representative browser accessibility/geometry have evidence. Keep scope to new single-page private websites.
4. Sequence theme persistence, advanced responsive styles, multi-page, interaction primitives and localisation as separate architecture gates.
5. Reserve Evergreen Health and Beyond Borders for independent acceptance. Keep optional AI and direct provider connectivity as later acquisition or proposal tools.
