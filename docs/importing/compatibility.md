# Native capability and dependency matrix

Status is relative to the current `openweb-project/1` schema and the detached IMP-0 projector. Any newly persisted property, component type or asset format needs review of the integrity grammar, client validator and backup/renderer versioning. Editor controls matter when a user needs to adjust the feature after import.

## Component mapping

| Source | IMP-0 output | What needs further capability |
| --- | --- | --- |
| Section, div, h1–h4, paragraph, horizontal rule | Native section/container/heading/paragraph/divider. Nested sections become containers where schema requires. | Verify authored spacing and native defaults in both renders. |
| Header, nav, main, footer, article, aside, figure, blockquote, lists, table sections | Editable ordered containers and text. | Semantic tags, landmarks, list/table relationships, citations and caption semantics need native tree grammar and renderer support. |
| figcaption, summary, h5/h6, definition terms and values, pre/code | Editable approximated paragraph or h4. | Preserve preformatted whitespace, definition and caption associations, heading levels and code language. |
| Bold, italic, line break | Native inline types. | Styled spans, link-in-prose, badges and inline code need reviewed structured rich text and accessibility controls. |
| Simple standalone links or CTAs | Editable native link button, or editable text pending a valid destination. Unique projected fragment targets are remapped. Unfilled links keep a transparent surface; native decoration can differ. | Linked cards/containers, inline destinations, relative routes, target and navigation UX. |
| Button, tabs, form, disclosure, dialog, media | Static staged text and containers with diagnostics. No imported handler or real form service. | Reviewed native controls with keyboard, focus and accessible relationships. Use native controls where possible, including details/summary once approved. |
| Image with local valid raster | Digest-addressed editable image and safe description. Missing source becomes an editor placeholder. | Object-fit, object-position, cropping, responsive assets, semantic decorative intent, reliable placeholder parity. |
| Equal two-to-four-child grid | Approximate as native equal columns when structure matches narrow rules. Native stack breakpoint is 640 px. | Arbitrary grid geometry, nested tracks, unequal spans, layout-dependent linked content, conditional placements. |
| Empty dimensioned div | Native spacer in the supported narrow case. | Ensure source surface, decoration or hidden text intent is retained. |
| SVG, embeds, active elements and icon fonts | Unsupported or unsafe finding. Icon ligature words excluded. | Approved static icon names or strict vector grammar. Asset and renderer review before SVG or fonts. |

## CSS matrix

| Capability | Native and IMP-0 projection | Required expansion |
| --- | --- | --- |
| Flexbox display, direction, wrap, basis, growth and shrinking | Native columns have prewritten flex and mobile stacking. Explicit supported gap, selected alignment and justification values. | Typed layouts, direction, wrap and flex bounds with renderer and editor controls; persisted grammar review. |
| Grid, columns, rows, spans, placement, nested grids | Restricted equal-grid approximation above. Other rules remain visible in inspection. | Bounded track and slot values with matching renderer/editor behaviour, container-aware responsive policy. |
| Width, height, min/max, intrinsic sizing, overflow, aspect ratio | Safe width, height, min-height, max-width, four padding and margin sides. Dimensions `px/rem/em/%` within v1 grammar, margin/sizes allow auto where defined. Existing validated image dimensions inform export. | Typed min/max counterparts, aspect ratio, overflow and intrinsic keywords. Explicit constraints for relative units. |
| Relative, absolute, sticky, z-index | Excluded. | Typed anchors, stacking ranges and separation between layout and decorative layers. Test keyboard access, scroll traps and obscured focus. |
| Font families, fallbacks, size, weight, style, line height, letter spacing | Approved system stacks, v1 lengths including negative tracking, normal/italic and subset of weights, bounded line-height grammar. Some source stacks map by generic fallback. | Font asset/licensing architecture, legitimate scripts and metrics, variable weights, fluid sizes, language-qualified fallbacks. |
| Alignment, decoration, transform, wrap, breaking, numeral widths | Safe selected text alignment; native link visual style. Other text effects excluded. | Typed decorations, caps, overflow wrap, breaks, tabular numbers and language-specific text behaviour. |
| Background colour, border, corner radius | Validated hex/legacy RGB and transparent. Convert select simple source values and pinned Tailwind RGB. Native top-border width/style/colour and safe radius. | Other border sides, shadow enums, theme-linked alpha and composited contrast. |
| Background image, gradient, layers, shadows, opacity | Background asset references inventoried; style effects excluded. | Typed digest-bound backgrounds, gradient stops, layer counts, shadows and bounded opacity. |
| Object-fit/position, cropping, transforms | Trusted renderer has image defaults; no per-image authored fit or transform projected. | Typed enum, normalized crop rectangle and tightly bounded transform repertoire. |
| Filters, backdrops, masks, pseudo-elements | Excluded. | Explicit decorative components or small typed effects with static fallback, focus/layout tests and resource bounds. |
| Hover, focus, focus-visible, active, disabled, selected, expanded | Rules and state selectors stay in inspection. No source handler or state projected. | Trusted component structural states, bounded style variants, semantic and keyboard controls. |
| Responsive prefixes, media and container queries, dark and reduced-motion | Preserve generated and custom conditions in transient data. Resolve unconditional declarations only. Native layout defaults remain active. | Version a bounded query model, independent appearance, state precedence and renderer parity. Keep reduced motion expressed in owned rules. |
| CSS custom properties, cascade, specificity, shorthand | Limited Tailwind colour alpha variables, type/class/ID and supported descendant/child matching, priority, source order, selected text inheritance and spacing expansion. | Full approved selector grammar and correct inheritance across mixed units, shorthand families, CSS variables, conditions and layers. |
| `@import`, arbitrary URLs, executable styles or configuration | Excluded from projection. Read only the explicitly supplied local linked CSS within the input where supported. | Keep project CSS resource-free unless a typed digest-backed asset field is approved. |

The supported cascade resolves one static environment while keeping unresolved conditions and declarations in the intermediate model. It can diverge where the source uses unsupported selectors, CSS variables, invalid winning values, inheritance beyond the supported subset or Tailwind resets. A full browser-equivalent cascade is a separate feasibility question. Preserve original declarations for review rather than converting every screen into computed desktop CSS.

## Dependency assessment

| Pin | Licence | Purpose and trade-off |
| --- | --- | --- |
| parse5 8.0.0 | MIT | HTML5 tree, inert parsing, source locations. A full tree is allocated inside the source byte cap. An event parser would offer earlier structural aborts; compare coverage of HTML recovery and template handling. |
| PostCSS 8.5.34 | MIT | CSS AST with Tailwind plugin integration, same pin as the baseline lock. It parses syntax and does not validate declarations. CSS Tree has more grammar support but adds a second parser. Defer until broader property grammars justify it. |
| css-what 7.0.0 | BSD-2-Clause | Selector AST and escaping. The projector evaluates a deliberately small subset with a work cap. |
| Acorn 8.17.0 | MIT | Small general JavaScript AST to extract a restricted literal. Reject imported functions, configuration modules, prototype keys, spreads and dynamic values. |
| yaml 2.9.0 | ISC | AST-based typed scalars, independent duplicate and forbidden-key checks, and structural rejection of aliases and tags. No object instantiation. |
| Tailwind CSS 3.4.19 | MIT | Local trusted utility generation. Disables preflight, content file access and imported plugins. Uses bounded plain utility classes and explicitly approved literal theme groups. No arbitrary utilities in this profile. |
| Tailwind Forms 0.5.11 and container queries 0.1.1 | MIT | Reviewed source only. Forms includes input reset and SVG URL decoration. Container queries generate named contexts and condition variants. Both require native capabilities to make results meaningful. Left out of committed dependencies. |

Pinned v3 matches the exports’ configuration shape and CDN usage. Local output can differ from the unpinned CDN. For v4, parse `@theme` as restricted structured declarations and build a new trusted compile profile. Avoid `@plugin`, external imports, external sources and unrestricted output. Test deterministic rule order, variants, resets and allowed component mapping. Published Google design linter 0.4.0 was evaluated separately. All importer dependencies are development-only in this study and absent from the product entry graph. No npm advisory was reported by the audit at this checkpoint.

## Typography, icons and assets

The five fixtures advertise hosted families and Material Symbols through stylesheets. Treat the font names, weights and styles as dependency metadata. Local system fallback preserves a generic category with different metrics. Technical review of licensed fonts should account for case variants, variable families, italic weights, script coverage, punctuation, glyph shaping, offline export, deterministic fallback and redistribution terms. WOFF2 decompression and glyph limits need an isolated validation boundary. Font packages and inline SVG would require product asset-type and integrity review. Icon ligature words are hidden when the font is unresolved. Future trusted native icon identifiers should have text or decorative semantics without importing arbitrary vector markup.

Raster discovery covers basic `img`, limited `srcset`, CSS URL syntax, local paths and canonical Base64. Font, stylesheet, icon, favicon and other unresolved sources are inventoried. Neither MIME declarations nor file extensions establish image type. Compare candidate recompression locally using decoded dimensions, alpha, crop, bytes, pixel checks and metadata policy. Keep the original and obtain an explicit replacement choice. Preserve attribution and review licence before a font or image leaves the private workspace.

## Established design research

| Practice | Measurement or user control |
| --- | --- |
| Impeccable | Measure visual rhythm, alignment and spacing consistency on generated output. Offer optional hierarchy and density adjustments. |
| UI/UX Pro Max | Check type scale, contrast and spacing ratios, with headings and card recipes instantiated only on request. |
| Anthropic Frontend Design | Retain the author's distinctive composition. Allow human review of typography, visual rhythm and component intent. Avoid prescriptive restyling. |
| Emil Design Engineering | Measure motion duration and focus/interaction response against reduced-motion preferences when owned native interactions exist. |
| Vercel Web Interface Guidelines | Audit keyboard focus, accessible names, focus order, text overflow, large hit targets and responsive image behaviour. |
| Taste Skill | Review visual grouping, contrast and repeated components. Confirm actual source and licence before using implementation or redistribution. |
| OpenWeb rules and Notion Design Engine | Keep PAL/typography evidence and component roles tied to a versioned catalogue. Use explicit theme adoption and reversible changes. |

Applying these practices to import means reporting measurements, suggestions and accessibility findings after the faithful supported conversion. Reviews can propose semantic mappings, theme controls or optional native section recipes. Each change needs an independent preview and Undo after confirmation. [UI/UX research](https://app.notion.com/p/429b6c6d5c0481cf9762f212faf6f620) · [Design Engine acceptance evidence](https://app.notion.com/p/429b6c6d5c04817db7eec1b28c090c0f)
