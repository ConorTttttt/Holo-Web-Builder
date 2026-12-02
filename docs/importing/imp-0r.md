# IMP-0R acceptance report

**Disposition** · Detached v1 conversion and editing verified on real fixtures. Controlled production integration remains open pending live persistence and renderer decisions.

## Baseline and authority

The dedicated worktree `/workspace/openweb-import` resumed on `codex/imp0-universal-import` from the fetched sanitised checkpoint `85ae4ac54ddbc3e47a3e442e380cba4ce238ad7a`. The fetched DE-1 tip was `333e9d47e4fa3935aa4849e7734e307c8e005353`; main was `4374986ad34658ddcee8fab0186173a069bb8259`. The owner-local checkout `/mnt/holochain/openweb-studio` was absent. Holochain, HDK, and the locked flake require the pinned 0.7.1 toolchain. Cloud used Node 24.22.3, the repository npm lockfile, and sandboxed Chromium 156.0.8078.79 for the detached checks. The importer design remains the IMP-0 architecture accepted in principle by the owner. [Decisions](../../DECISIONS.md) · [Design Engine gates](../design-engine-integration-review.md)

## FORM & FIELD and fixture accounting

The supplied archive is `stitch_form_field_architecture_website_2_.zip`, 24,645 bytes, SHA-256 `a5bcb5bc00761f718763f9f4bed40ae232d292a3f1cdc51198d93141e2aa7c54`. The strict reader inventoried the empty directory, Markdown design system and three HTML files. All six attachment hashes were independently rechecked after inventory.

| FORM & FIELD member | Bytes | SHA-256 |
| --- | ---: | --- |
| Empty directory | 0 | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| Design system Markdown | 9,740 | `50284c1ffbabad413c2e0a59199fa0f8cb48a9d4586b1410db7ae642eca6c2a1` |
| Desktop 1440 and tablet 768, identical bytes | 29,212 each | `b86e89a860c74e0c94b95e3c1f579e1bca2ede744e7967f2184ce3000d8d0f66` |
| Archived mobile 390 | 29,210 | `f8b1637f9fe4a6fefa00109bdc5d70229325d22c988d0d8b7cd53f137d00a889` |

The mobile member differs only in the outer `min-h` class and the corresponding `data-stitch-vh` value, 884 px versus 1024 px. That is an authored minimum-height difference, not independent screenshot metadata. Text and structure signatures match. The separately named standalone mobile file is absent from the selected workspace. The desktop path was explicitly selected for the canonical proof because it is also byte-identical to the tablet path. The importer extracted the shared Tailwind v3 configuration, responsive conditions and metadata. The shared Markdown resolves 164 leaf tokens across colour, motion, rounding, spacing and typography. The archive references Gelasio, Lato, Red Hat Mono, Material Symbols Outlined and five external photographs. It contains no local font, raster, or reference screenshot. [Full fixture summary](fixture-summary.json)

All six archives and 18 viewport documents passed inventory, v1 projection, backup read-back and static generation. The table uses the desktop screens and the common inventory title. **Text** is case- and punctuation-sensitive whitespace-separated occurrence matching within semantic groups. It includes body content from omitted subtrees and excludes scripts and style blocks. An unmatched occurrence is counted even when it moved between groups. Matching occurrences establish text retention in the matched group; they cannot establish hierarchy, word order, or visual fidelity. Separate columns account for omitted link behaviour, image data, and possible visibility changes. The per-viewport register lists each semantic group, aggregate diagnostic codes, property/conditional inventory, source resources and byte counts.

| Site and original content groups | Matched/original text occurrences | Native image slots / placeholders | Native/source links | Visibility findings | Native components | Project / backup / static bytes |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| FORM & FIELD · navigation, hero, architecture project cards, services, studio and contact | 286/288 | 5 / 5 | 12/16 | 4 | 202 | 43,537 / 44,072 / 31,131 |
| Flowspace · hero, dashboard, feature and pricing groups, FAQ, calls to action | 905/953 | 5 / 4 | 37/37 | 58 | 778 | 149,817 / 968,442 / 922,204 |
| Olive & Ember · welcome, menu, gallery, story and reservation | 753/758 | 8 / 8 | 11/11 | 9 | 528 | 92,818 / 93,353 / 62,779 |
| STILL · catalogue, categories, product cards, sorting/filtering and newsletter | 442/474 | 14 / 14 | 18/30 | 9 | 546 | 103,049 / 103,585 / 69,643 |
| COMMON GROUND · masthead, stories, group navigation and editorial footer | 766/769 | 7 / 7 | 2/25 | 2 | 538 | 85,907 / 86,442 / 56,589 |
| NODE ATLAS · product narrative, code/documentation, feature and comparison groups | 708/739 | 0 / 0 | 23/26 | 24 | 647 | 125,055 / 125,591 / 87,468 |

Project bytes are the validated v1 JSON; static bytes cover files before ZIP packaging. The only stored raster across the fixture set is Flowspace's 817,661-byte PNG. Review losses separately from content matches:

- **FORM & FIELD:** project-card text and individual images retain editable components. Three links wrapping whole project cards lose the wrapping behaviour, and one destination needs review. Two icon ligatures are omitted. Structural containers approximate landmarks, figure/caption semantics and responsive grids. Mobile disclosure and hidden navigation flatten into the candidate. At 390 px the capture shows both navigation groups, with adjacent link labels running together because the source layout and spacing rules were excluded. Hover, source typography, larger layout rules and all five photographs remain unresolved. The desktop conversion records 32 unsupported winning CSS property groups and 15 unsupported selector findings.
- **Flowspace:** embeds one local dashboard raster. Four other image slots are placeholders. SVG/icon text, some responsive content, FAQ details, layout, custom shadows and gradients require review. Existing document grouping and responsive variants can change visibility when projected statically.
- **Olive & Ember:** source event handlers, tabs and reservation behaviour are excluded. Content inside collapsed controls and forms can change visibility. All image slots need local photos; absolute effects and asymmetrical layout are approximated.
- **STILL:** the oversize embedded PNG requires a user replacement decision and the other images are unresolved. Commerce interactions, filtering, sorting, newsletter submission and source layout rules are outside the native projection.
- **COMMON GROUND:** most linked editorials contain nested elements and cannot keep their wrapping links. Story text remains editable, with approximated article structure, responsive placement, caption semantics and unavailable photography.
- **NODE ATLAS:** text and code survive largely as editable groups. Inline SVG labels and icon ligatures can disappear. Table relationships, bento placement, masks, shadows, gradients, the dark body surface and state-specific styles remain unsupported or approximate.

Visibility findings identify elements whose hiding can differ, including `hidden`, closed disclosures, dialogs, and supported selectors with unconditional or conditional CSS hiding. The count does not claim an exact original viewport visibility state. Unmatched text counts and individual findings are auditable through the machine register and local browser review artifacts. Resource hosts were never contacted.

## Native editing and renderer comparison

The real FORM & FIELD and Flowspace candidates went through the native backup reader and GrapesJS editor factory. On both projects, the harness edits a heading and paragraph, updates a link and individual image, moves a section or its projected container among siblings, changes colour, font size, padding and maximum width, and verifies canonical equality after backup write, read and editor reopen. A synthetic replacement image was used only in the edited copy for proof. FORM & FIELD's untouched native candidate retains its five editable image placeholders. Its downloadable backup is 44,066 bytes using the fixture title. Its static archive is 31,461 bytes and the emitted files total 31,131 bytes. The static manifest is deterministic across independent generation calls. No external requests occurred in the browser checks.

The browser harness set all three renderer viewports to the same **320/390/768/1,024/1,440/1,920 × 820 CSS px**, with DPR 1, visual scale 1, and GrapesJS canvas zoom 100%. The default canvas iframe measured 272/332/653/870/1,224/1,632 px wide before the test set explicit dimensions. Actual frame, preview and export dimensions were asserted before comparing. Computed styles, ancestor geometry, heading positions, top overflow targets, section properties, image sizes and placeholders are in the local report. The record includes font-face availability and effective CSS font stacks. No fixture font files were supplied. Browser UI zoom variation and individual OS fallback faces were outside the sweep.

- Generated preview and static export agreed on all recorded measurements across the 12 real-fixture comparisons. Equal viewport sizing still left real canvas/export differences.
- At widths 1,024 and above, the canvas heading was 16 px farther right and 32 px narrower than export on both real candidates. An in-memory probe applying the canvas's existing `box-sizing: border-box` reset to the exported document eliminated both differences. The same probe reduced heading vertical deltas to under 0.02 px and removed FORM & FIELD export overflow at 320, 390, 768 and 1,024 px. These outcomes identify a causal reset difference. The test never alters the generated static bytes.
- Asset treatment differs independently. The canvas displays five FORM & FIELD placeholders, while export drops them. Flowspace's canvas uses a 1200:896 background with `contain`; export uses a real image with `object-fit: contain` and natural size 1200 × 896. Crop and geometry equivalence for the original remote images remain unverified.
- The supplied fixtures lack authorised source screenshots and key original fonts and photos. The exact source appearance cannot be accurately reconstructed with the eligible local resources. Screenshots show candidate renditions. A separately authored, safe synthetic source reference is exercised by the same harness. The test never renders original fixture HTML or CSS in the editor or preview.

The application editor regression project passed independently, including JSON apply/round-trip. Opening the editable backup through the application restore flow requires the pinned launcher and conductor. The real-fixture native evidence is from the detached editor factory. Restored revisions remain open.

## Image and isolation acceptance

Chromium's existing native image preparation boundary decoded the 817,661-byte Flowspace PNG as 1200 × 896, including when its Blob declared JPEG. Three embedded source occurrences share one digest. The native boundary refused the 1,103,465-byte STILL PNG at the size gate. A separate bounded research decode reported 896 × 1200. Both proposals passed native browser decoding. Lossless PNG is 1,032,354 bytes; lossless WebP is 733,948 bytes. Pillow compared all RGBA bytes and both match the original exactly. All three are fully opaque, have no ICC profile and retain the same dimensions. The original contains an APP1 metadata profile entry. Both proposed encodings omit it. No proposal was selected or persisted.

The image tests also refused a truncated PNG, a mislabeled non-image container, an excessive image size and a synthetic GIF above the 500-frame limit. A three-frame GIF decoded through the native path. Importer tests exercise malformed Base64 and raster deduplication. On one browser run the Flowspace native validation/decode/digest took 31 ms, the PNG and WebP replacement paths took 18 and 28 ms, and the separate original STILL research decode took 19 ms. These are elapsed observations at this load. [Image preparation harness](../../ui/tests/import-image-browser.mjs)

The Node-only worker prototype uses pre-read byte checks, transferable bounded input copies, a single execution per worker, and native-backup-only output. Raw source ASTs, CSS, and bytes other than the bounded resulting artifact stay inside the worker. The host enforces a time deadline, aborts with worker termination and waits for termination before returning. Cooperative abort still exists for the original inspection API at phase boundaries; worker cancellation of active import is host-controlled. A settled request ignores late responses and termination clears its process-local compiler cache. The worker publishes no draft or release, so a cancelled result cannot persist a project. Transient browser object URLs are disposed before changing staged assets in the harness. The worker thread has a 128 MiB V8 old-generation limit. Externally allocated buffers and RSS are outside that limit. This establishes no browser worker quota.

The repeatable benchmark includes pre-read refusal, small and near-2 MiB HTML, a 24-document ZIP, near-node-limit material refused by the native cap, malformed CSS, a rejected companion, deadline, active cancellation, fresh-worker recovery, an actual FORM & FIELD ZIP and cold/warm compiler work. It records inspection, projection, backup, at-completion heap, host elapsed time, heartbeat gaps, termination latency and process peak RSS. In the measured sweep with concurrent Cloud tests, elapsed times were approximately 0.64 s for a cold small worker, 2.56 s for near-limit HTML, 0.98 s for 24 documents, and 1.11 s for FORM & FIELD. Cold/warm compiler calls took 200/81 ms. Active cancellation joined in about 11 ms after the abort, and the 1 ms host deadline returned after about 11 ms including cleanup. Maximum observed heartbeat gap was 58 ms; process peak was 242,184 KiB for the sweep. V8 heap limits, corpus caps and one-shot cache lifetime do not establish worst-case RSS. Production still needs a resource policy and a browser/application-host design. [Worker harness](../../ui/tests/import-isolation.mjs)

## Security and regression

- Rejecting a companion or source diagnostic now blocks a confirmable candidate for the batch. A fatal budget clears earlier documents, assets, resources, token records and styles. Exhausting the diagnostic cap produces an explicit fatal diagnostic rather than a truncated success.
- Fragment resolution rejects ambiguous source IDs even when one occurrence belongs to an inline element without a native component. Relative and other unresolved links remain review items. Hiding rules now contribute source-located visibility findings even when the native projection cannot represent them.
- CSS analysis retains bounded declaration, class and selector processing. Unsupported winning CSS is reported by property, conditional rules by rule, and body/text/component changes by their existing diagnostics. This limits noise with loss of per-element CSS coverage. Complex selectors and native-unsupported state can still prevent precise source visibility review. Confirm flow should require an explicit review of unresolved visibility and resource coverage. The detached proof never activates imported requests, form submissions or navigation.
- TypeScript and the production build passed in Cloud. Focused importer, archive, v1, native backups, static output and signed-release suites passed **327/327**. Existing application editor/security browser project passed **24/24** with sandboxed Chromium and an isolated loopback preview. Synthetic and both real-fixture browser proofs passed at six widths. The historical signed-release regression covers 39 verifier cases and both historical fixtures.
- Full Cloud fallback unit suite ran both before and after. Baseline **583 passed, 9 failed, 9 skipped, 1 unhandled error**. IMP-0R **587 passed, 9 failed, 9 skipped, 1 unhandled error**. Caddy failed with `spawn caddy ENOENT`, eight verification harness tests require `/usr/bin/time`, and the lab-bridge startup assertion was blocked by the missing hApp. These are the same groups as baseline.
- The pinned `test:contract`, DNA reproducibility and `verify-m6.sh` invocations failed to start because `nix` was unavailable. Sweettest, application backup import, all fifteen live publication/persistence steps, interrupted asset/create retry and restart races, independent ownership, and both rebuilt DNA hashes remain unverified. The importer and harness never use owner identities, existing databases or a public network. Both product DNA source trees and build inputs are equal to the importer checkpoint. Source diff equality does not establish rebuilt hash equality.

## IMP-1 decisions

| Area | v1 scope and remaining gate |
| --- | --- |
| Create-new single-page UI | Can use the existing backup and private publication boundaries after pinned conductor create/save/restart/restore, independent restore, per-owner asset handling, retry/idempotency and release evidence passes. |
| Import worker and improved diagnostic review | Can stay detached from persistence. Add bounded selection and transfer, host deadline and memory policy, stale results, explicit confirmation and isolated decode. Existing aggregate CSS diagnostics can obscure exact element-level consequences. |
| Image replacement | Existing native assets and validator support approved PNG/WebP replacements, proven real decoding, digest and dimension checks. Provide an opt-in local compare/review flow before replacing. |
| Canvas/preview parity | Source of the measured reset difference is isolated. Owner must decide how to preserve historical export semantics in a renderer-version strategy or how to guard handoff of v1 overflow cases. Keep the existing renderer unchanged in this acceptance work. |
| Responsive Grid and Flexbox | v1 equal columns and supported layout controls can stay in the limited tier. Authored responsive styles and general track and flex constraints require an approved model, property grammar and renderer version. |
| Semantics and native fonts | Native subset can be reviewed as approximations. Additional landmarks, interactions, accessible table/caption controls and bundled font assets require schema/type review. |
| Global themes and persistent semantic bindings | Detached token review can inform v1 proposals. Persisted tokens, scoped overrides and role adoption require a versioned authoring envelope and projection contract. |
| DE-1 atomic history and rollback | A create-new workflow avoids mutating an existing live editor history. Import into an existing site or apply designer changes only after the existing DE-1 atomic undo/redo, rollback, and authoring gates. |

A limited create-new v1 path can advance independently of full DE-1 integration once the live persistence and worker/renderer prerequisites are closed and approved. Current recommendation is **hold production integration**. Evergreen Health and Beyond Borders remain reserved for independent acceptance.

## Acceptance register

| Gate | Status |
| --- | --- |
| Sanitised baseline and branch assignments | Verified on Cloud and GitHub. Owner-local state unavailable. |
| Primary fixture suite | Six archives and 18 screens verified. Separate mobile attachment unavailable. |
| FORM & FIELD native project, backup and static output | Verified. Export overflow and missing photos remain release-review concerns. |
| Representative native editing | Verified for FORM & FIELD and Flowspace in the detached editor. Real application backup restore blocked by the conductor prerequisite. |
| Content-loss and resource accounting | Verified within the documented occurrence, grouping and diagnostic method. Exact original visibility and source fidelity remain unverified. |
| Equal-viewport comparison | Verified. Box-sizing cause demonstrated. Full canvas/export parity remains open. |
| Image decoding and lossless review | Verified for the measured raster samples. Replacement selection remains with the owner. |
| Worker lifecycle | Node feasibility verified. Browser worker and production resource policy remain open. |
| Security and non-pinned regressions | Focused and editor browser checks pass. Three environment-dependent full-suite groups remain blocked. |
| Live create to independent release verification | Blocked by unavailable pinned conductor, launcher and hApp builds. Includes interruptions, ownership and restored revisions. |
| Rebuilt DNA hashes | Blocked by unavailable pinned tooling. |
| IMP-1 approval | Pending. The evidence supports reviewing a bounded create-new v1 scope after the remaining gates. |

## Reproduce the detached evidence

```sh
node ui/tests/import-inventory.ts /path/to/local/*.zip
node ui/tests/import-browser.mjs /path/to/private/report /path/to/form-field.zip \
  stitch_form_field_architecture_website/form_field_desktop_1440px.html 'FORM & FIELD'
node ui/tests/import-isolation.mjs /path/to/form-field.zip \
  stitch_form_field_architecture_website/form_field_desktop_1440px.html
python ui/tests/import-image-samples.py /path/to/flowspace.zip /path/to/still.zip /path/to/private/images
node ui/tests/import-image-browser.mjs /path/to/private/images
```

The image comparison helper uses a local Pillow installation. Keep generated backups, raw asset samples, screenshots and complete fixture diagnostics private.
