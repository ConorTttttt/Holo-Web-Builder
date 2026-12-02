# Historical IMP-0 fixture and acceptance evidence

The [IMP-0R report](imp-0r.md) supersedes the fixture availability, browser measurements and regression totals below.

## Inventory and compatibility

Five attached archives were read in memory. Each has three HTML files named for 1440, 768 and 390 CSS px, one Markdown design-system file and four directory entries. Every screen declares English. None declares document direction. No compiled standalone CSS, reference screenshot, local font or raster file was present in these ZIPs. Those observations apply to the supplied five archives. Historical counts for a larger collection are independently unverified. Original archives remained untouched. [Machine-readable summary](fixture-summary.json)

| Fixture | Measured result and outstanding fidelity |
| --- | --- |
| FORM & FIELD | The ZIP and standalone mobile HTML are absent. Exact duplication between desktop/tablet, the reported mobile outer-height difference, architectural grids and the first real native conversion proof remain outstanding. |
| Flowspace | All three raw HTML files exceed 1 MiB (1,122,236–1,157,922 bytes). A 1200 × 896 PNG at 817,661 decoded bytes occurs three times and resolves to one digest and one retrieved asset. Three independent partial native projects passed validation and backup read-back. Native text and images are editable; dashboard composition, bespoke shadows and gradients, SVG, responsive nav and FAQ behavior need further support. |
| Olive & Ember | 31 handler attributes across the three screens were counted and discarded, and scripts were excluded. Text within supported containers, rich copy and labels is staged. Photographs, asymmetric gallery, decorative backgrounds, functional menus and reservation dialog remain unresolved or approximate. |
| STILL | All three HTML files contain the same 1,103,465-byte PNG. Every reference reports 54,889 bytes above the 1 MiB limit (5.23%) and proposes a reviewed local replacement. Native product text, grouping and prices are editable. External product photos and active sorting, filtering, swatches and newsletter behaviour are unavailable. |
| COMMON GROUND | Text, emphasis and supported typography are native. Asymmetric tracks, nested spans, linked editorial groupings and article/caption associations are approximated or unsupported. No active category-tab conversion. |
| NODE ATLAS | Text, code content and selected colours are editable. Seven inline SVG subtrees and four handler attributes were flagged across the screens. Dark body surfaces, bento geometry, gradients, masks, backdrop effects, pseudo-elements, table semantics and state/reduced-motion rules need native extensions. Some detached projections have significant layout or contrast differences. |

Measured Google Fonts dependency names match the provided fixture briefs for the five supplied projects. All 15 screens list Material Symbols Outlined. Each HTML file declared v3 Tailwind CDN configuration requesting Forms and Container Queries. The exact literal theme was extracted from all 15 files. No imported JavaScript, stylesheet CDN, font or image host was contacted. Each Markdown file had one front matter block and five interleaved token groups. OpenWeb structurally extracted and resolved 849 leaf values across the set. They remain detached data.

All 15 device pairs within the five projects differ in the measured structure, content and style signatures. Keep all screens available for canonical selection. The filename widths are hints. Exact original screen heights and a trusted Stitch visual baseline remain unavailable. The inventory harness records per-screen tags, counts, nesting, dependencies, source attributes, CSS properties and conditions, script totals, link types, asset digests and diagnostic counts. The local report additionally retains unique class and selector strings.

## Oversized-image experiment

The STILL source PNG is 896 × 1200 RGB. An offline Pillow 13.0.0 experiment compared lossless and lossy proposals at unchanged aspect ratio and dimensions. Decoded PNG and WebP lossless pixels matched exactly. Approximate PSNR below compares decoded RGBA channels for the experiment; it is a comparison aid, separate from visual review. The original bytes and archive are preserved. No replacement was selected.

| Proposal | Bytes | Decoded comparison |
| --- | ---: | --- |
| Original PNG | 1,103,465 | Reference |
| PNG, optimise | 1,032,354 | Pixel-exact |
| WebP, lossless, method 6 | 733,948 | Pixel-exact |
| WebP, quality 92, method 6 | 54,776 | 45.28 dB |
| JPEG, quality 92, optimise, 4:4:4 | 141,051 | 46.73 dB |

All four proposals are under 1 MiB. Use recompression before considering downscaling for this case. Production should show before/after results at actual display sizes and preserve alpha and attribution as appropriate. A pixel match does not establish metadata retention. A local browser decode and user confirmation remain gates. The importer includes actionable diagnostics and PNG header dimensions for review. It does not alter the asset.

## Native and browser evidence

All 15 available screens produced partial candidates. Each passed the existing native validator and built an editable native backup in memory that passed strict read-back. These measurements establish structural compatibility only. The real fixture projections remain partial and their rendered fidelity and individual editability were not measured. The test harness publishes neither their contents nor their generated backups.

| Measure | Observed |
| --- | --- |
| Candidate project JSON | 38,824–149,817 bytes across 15 screens, below 256 KiB. The largest candidate is Flowspace desktop. |
| Candidate resource / project limits | At most 778 native component records and 380 style rules in the measured projects. One accepted distinct embedded asset. |
| Website output | 25,661–922,204 bytes including the manifest, below 5 MiB. Missing images may produce editor placeholders and are omitted by the static renderer. |
| Inspection elapsed, one run | 178–1,744 ms per archive, including inert parsing, local Tailwind conversion and asset inspection. |
| Node process peak RSS, repeat sweep | 531,448 KiB for all five archives and their 15 candidate backup, read-back and export checks in one process. This includes Tailwind and Node runtime memory. The result makes peak memory and worker isolation production gates. |
| Native projection elapsed, one run | 3–25 ms per screen, including the validator. Excludes native backup/read-back and export. Cloud timing has compiler warm-up and CPU variability. |

Loose semantic HTML/CSS with supplied local image and the same content as a strictly contained ZIP produced identical canonical native projects. Two image references shared one raster digest. Repeat static export produced equal generated files and manifest. Chromium 156 with sandbox enabled demonstrated native GrapesJS editing of a heading, paragraph, image reference and description, link destination, section order, colour, font size and section spacing. The edited backup passed native read-back and reloaded to a matching editor snapshot.

The synthetic source is intentionally local and contains no scripts. Raw Stitch HTML was never rendered as a visual baseline. At 320, 390, 768, 1024, 1440 and 1920 px the generated preview and static export agreed on heading content, colour, font size and measured geometry, with no page overflow. The synthetic source and canvas agreed on the measured heading text, colour and size. Canvas geometry differs at several widths. Its measured iframe widths were 272, 332, 653, 870, 1224 and 1632 px respectively. Its styling also changes around the native breakpoint. The harness checks the headed page at those actual sizes and verifies that the ordinary synthetic link retains its unfilled surface in each rendering. It recorded zero external page requests. Screen captures exist at outer widths 390 and 1440. Real zoom, screenshot diffs, equal-width canvas parity, whole-page semantic and fidelity scoring, Holochain save/reopen and restored revision remain unverified.

## Regression runs

- Pre-change baseline: typecheck passed. Full unit run had 572 passed, 9 failed, 9 skipped and one unhandled error.
- Post-change: typecheck and production UI build passed. Full unit run had 583 passed, 9 failed, 9 skipped and one unhandled error. The failing groups matched the baseline. Caddy failed to spawn (`ENOENT`). Eight verification harness cases require missing `/usr/bin/time`. The lab bridge assertion was stopped by missing `ui/dist` before the first build and by the missing hApp after it. The startup condition prevented the flag assertion in each case.
- Focused importer, ZIP, native project, backup, GrapesJS round-trip, export, and signed-release regression suites passed 323/323 with subprocess support. An earlier confined run failed one subprocess determinism test with `spawnSync ... EPERM`. The suite includes 11 new tests. The signed-release verifier passed 39 unit cases and both historical fixture cases.
- No pinned Nix flake tools, conductor or product hApp were available. Sweettest, launcher-backed browser suites, live draft save and restore, live release publication and rebuild-based DNA hash reproduction remain unverified. No mock is used as conductor evidence.
- Git diff against the baseline is empty for both product DNAs, manifests, Cargo locks, flake, zome build flags, native validation, editor, backup, renderer and release verification. Native limits remain unchanged. The new module is outside the production entry graph.

## Acceptance register

| Gate | Result |
| --- | --- |
| 1. All primary archives | Outstanding. Five inspected. FORM & FIELD ZIP and mobile HTML absent. |
| 2. Official Google tools | SDK package and source, DESIGN.md, skills and generated MCP schemas evaluated. Live tool inventory and quotas unverified. |
| 3. Compatibility matrix | Documented for native components, CSS, assets and design system. |
| 4. Provider-independent model | Implemented detached TypeScript data and staged acquisition. |
| 5. Inert HTML | Implemented and tested, including script omission and network spy. |
| 6. Restricted Tailwind | All 15 eligible configurations extracted without execution; local v3 subset tested. |
| 7. Design tokens | Five documents resolved and independently validated within the supported subset; aliases, tags and duplicate/cyclic references tested. |
| 8. Missing dependencies | Local and external dependencies reported without fetching. |
| 9. Embedded assets | Flowspace one accepted raster across three occurrences. Unit tests verify digest deduplication. |
| 10. STILL oversize | All three references diagnosed with replacement guidance. Local recompression investigated. |
| 11. Variant differences | Device pair signatures measured; duplicate handling tested on synthetic variants. |
| 12. FORM & FIELD native proof | Outstanding. Sources unavailable. |
| 13–14. HTML/CSS and ZIP proofs | Detached, equivalent canonical data. |
| 15. Native editability | Individually verified on the synthetic GrapesJS project. Real fixture editability remains unverified. |
| 16–17. Validation and backups | All available projections passed v1 and native backup read-back; synthetic editable copies retained locally. |
| 18. Unsupported features | Explicit diagnostics and fixture results. Whole-page loss accounting remains open. |
| 19. Hostile input | Importer tests and existing shared ZIP / native backup regressions passed. Production fuzzing and worker deadline remain open. |
| 20. No automatic network | Inspection fetch spy and routed Chromium proof passed. No application or provider network path added. |
| 21. Existing native backups | Strict backup compatibility regression passed. |
| 22. Signed releases | Signed-release verifier and historical fixture regressions passed. Live publishing remains unverified. |
| 23. DNAs | Product source equality checked. Pinned rebuild proof unverified. |
| 24. Design Engine | Integration and approval dependencies documented. |
| 25. Production blockers | Documented above and in the architecture proposal. |

Owner review is required before IMP-1. FORM & FIELD and the live persistence gates remain open. [Architecture and next gates](architecture.md)
