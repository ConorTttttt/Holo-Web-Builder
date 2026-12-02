# IMP-1B · image resolution, isolated optimisation and renderer parity

**Disposition: integration candidate, NOT ACCEPTED and NOT RELEASED.** Owner review is required.
Website import stays off by default (`--site-import`), Linux only, fail closed. No product DNA,
backup format, v1 export byte, release format or CSP changed.

| Item | Value |
| --- | --- |
| Branch / worktree | `claude/imp1b-image-resolution`, `/mnt/holochain/ows-imp1b` |
| Baseline | `da7c2eeb30b39957eef41c528f0331c18525b21f` (`claude/imp0l-local-acceptance`, verified present and an ancestor) |
| Verified candidate | `232900611030d636352ff615835a12dc4c7fd5a7` (code); this report is a later docs-only commit |
| Handoff | IMP-1B Claude Code handoff, all package checksums verified; seven agent workstreams reviewed and re-implemented against the real code (no tree overlaid) |

## 1. What was integrated

| Workstream | Result in the checkout |
| --- | --- |
| Diagnostics (Agent 1) | `shared/unresolved-images.ts`: one transient contract, 9 reasons (6 editable, 3 decorative), inert `res_<64 hex>` ids, generated section labels, conservative label grammar, strict guards, exact placeholder coverage against a validated project. Evidence is collected where it is known (raster classification at discovery, every `<img>`, outermost inline SVG, winning and unbound CSS backgrounds, icon-font nodes) and mapped to the ACTUAL converted components (`ui/src/importing/image-diagnostics.ts`). An SVG `<img>` no longer becomes a phantom editable placeholder. |
| Protocol | Import protocol **v2** for every op (v1 refused, no fallback). Convert carries `unresolvedImages`; new op `optimise`. Child, launcher host and browser each validate exact keys, binding and consistency. |
| Optimiser (Agent 2) | Same isolated child and limits (no new service). jSquash WASM codecs embedded in the child; PNG via OxiPNG, WebP lossless/lossy, explicit downscale; exact 8-bit RGBA comparison including RGB under alpha 0; metadata and colour signalling stripped and reported. The child re-derives the ONE oversized raster of the reviewed document from the supplied bytes; ids and a pinned original digest bind every reply. |
| Staged controller (Agent 3) | `ui/src/importing/staged-candidate.ts` (+ pure `staged-replace.ts`): the single authority; numeric revision; transactional rebuild (native validation, backup re-read, decode, website, overflow, diagnostics); all acknowledgements cleared on success; explicit grouped target set; proposals bound to revision/resource/targets/digest; frozen save with reconcile-before-retry of the SAME operation. |
| Review UI (Agent 4) | `ui/src/importing/image-review/`: editable, other and decorative groups; local replacement; lossless-first proposals; explicit resize/lossy; comparison (fit and 100 %), Blob URLs of validated bytes, revoked; approval only after both previews load. Dialog is a projection of the controller; `Dialog.lockClose` blocks Escape while a save is pending or unresolved. |
| Renderer (Agent 5) | Canvas stored pictures are real `<img>` elements through the production binding (`bindCanvasImages`), sharing the export's `.ow-image` declarations; placeholders keep the editor-only `<div>`. GrapesJS's 0.001em wrapper padding removed in the canvas. Export bytes unchanged. |
| QA / release (Agents 6–7) | `ui/src/importing/imp1b.test.ts`, `scripts/launcher/import/imp1b-optimisation.test.ts`, `shared/imp1b-image-boundary.test.ts`, `ui/tests/e2e/import-imp1b.spec.ts`, extended `ui/tests/renderer-parity.mjs`, `scripts/verify-imp1b.sh`, `docs/imp1b-acceptance.md`. All tests use production interfaces; no adapter or mock substitutes for isolation, codecs, browser decode or Holochain. |

Importer fixes found by the six-fixture evidence (also present in IMP-1A): empty child lists,
non-canonical line breaks and split text runs made Olive & Ember, STILL and NODE ATLAS open as
"Unsaved changes" and shifted text by up to 1/32 px. All six now round-trip byte-identically.

## 2. Decisions taken for owner review

- **Ids:** canonical `res_` + full SHA-256 (not 12 hex), domain-separated per reason; inert.
- **One protocol:** v2 with an op discriminator for inspect/convert/optimise.
- **Optimiser binding:** the child derives the original from the reviewed selection; the browser cannot name bytes or paths.
- **Codecs:** `@jsquash/png 3.1.1`, `@jsquash/oxipng 2.3.0`, `@jsquash/webp 1.5.0` (Apache-2.0; OxiPNG MIT; libwebp BSD-3-Clause). `npm audit` 0. Notices in `docs/dependency-inventory.md`.
- **Limits:** input ≤ 2 MiB, ≤ 4096 px per side, ≤ 4,194,304 px; output ≤ 1,048,576 B (inclusive native cap unchanged); quality 1–95; existing scope limits (512 MiB, no swap, 256 MiB heap, 100 % CPU, TasksMax 16, 30 s).
- **Acknowledgements:** every successful change clears all of them.
- **STILL target:** BOTH lossless proposals strictly below the cap (kept; stricter than "at least one").
- **Geometry:** 0 px unrounded (the proposed 0.5 px tolerance was not used).
- **Canvas wrapper padding:** removed (canvas-only) to match the export's margin collapse.
- **Browser reload / crash recovery:** not implemented; the controller lives for the dialog.

## 3. STILL (measured in the production sandbox)

Original PNG: 1,103,465 B, 896×1200, SHA-256 `905940b98c1e…cab`, opaque, metadata present, no colour profile.

| Mode | Candidate SHA-256 | Bytes | Reduction | Dimensions | RGBA (child / independent decoder) | Changes | Time |
| --- | --- | ---: | ---: | --- | --- | --- | ---: |
| PNG lossless (OxiPNG) | `96c6d4eafffa…118d` | 904,503 | 18.03 % | 896×1200 | equal / equal | metadata removed | 6.0 s |
| WebP lossless | `798f7d62eafb…6aa` | 731,488 | 33.71 % | 896×1200 | equal / equal | metadata removed | 14.2 s |

Both are strictly below 1,048,576 B. In the live UI both were offered (nothing preselected), the
comparison loaded both validated pictures, the WebP was approved explicitly, and the persisted
asset has exactly the measured SHA-256 (`798f7d62…`). Equal RGBA does not prove identical
colour-managed rendering; the UI says so.

## 4. Original fixtures (archives verified against the approved inventory)

| Fixture | Result | Evidence |
| --- | --- | --- |
| FORM & FIELD | **PASS**: 5 editable placeholders, all distinct resources (no grouped option offered, correctly); targeted replacement leaves 4 | live |
| Flowspace | **PASS**: dashboard raster preserved; 4 placeholders; two filled with the same file share ONE asset | live |
| Olive & Ember | **PASS**: 8 placeholders; portrait (300×520) and landscape (320×200) replacements; background and icon notices separate | live |
| STILL | **PASS**: §3 | runner + live |
| COMMON GROUND | **PASS**: 7 placeholders, pictures named by article; targeted replacement changes only that resource | live |
| NODE ATLAS | **PASS**: 0 editable warnings; only SVG, CSS-background and icon notices | live |

"Grouped replacement" was proven on a synthetic shared resource; none of the original fixtures
contains one. Replacement pictures for originals are repository test images: **approved
replacement files were not supplied**. Private screenshots and evidence stay under `.dev/`.

## 5. Renderer parity

| Matrix | Measurements | Worst x/y/w/h | Notes |
| --- | ---: | --- | --- |
| Historical (2 existing, 2 synthetic, 6 original) × 6 widths × 3 scales | 180 | **0 px** | stored images 0 px (was up to 460 px); placeholder-free comparison 115,200 checks, 0 exempted |
| IMP-1B 13 scenarios × 6 widths × 3 scales × editor zoom 75/100/125 | 702 (234 combos) | **0 px** | crop, aspect, natural size, surrounding layout, overflow and placeholder contract all equal |
| Live lifecycle (STILL: created, reopened, restarted, restored) × 6 widths | 24 | **0 px** | 279 elements each, overflow equal |

Browser-chrome zoom: **BLOCKED** (headless Chromium has none; device scale and editor zoom are
reported separately and are not equivalent). Crop is a geometry oracle, not screenshot equality.

## 6. Security

Threat model: [website-import-isolation.md § IMP-1B](../security/website-import-isolation.md).
Measured: deadline 2.5 s and cancellation kill a running WASM encode (no scope left); refusals
for bad CRC, truncation, bomb header, 16-bit, APNG, JPEG and over-cap output; 7 hostile optimise
replies all end as `IMPORT_FAILED`; adversarial isolation 11/11; dark-theme contrast 15.8:1;
320 px reflow. WebAssembly runs under the unchanged permission flags.

## 7. Verification on the candidate

Clean committed tree, pinned flake, `VERIFY_REQUIRE_CLEAN=1`, test-owned installations only.
The owner's running launcher, conductor, bootstrap and Caddy were never contacted and were still
running afterwards.

| Gate | Run | Result |
| --- | --- | --- |
| `verify-imp1b.sh` | `20261202T222932Z-232900611030` | **PASS 26/26, 0 skipped** (clean at end) |
| ↳ nested `verify-imp1a.sh` | `20261202T223523Z-232900611030` | **PASS 14/14** |
| ↳ nested `verify-m6.sh` | `20261202T224125Z-232900611030` | **PASS 35/35** (advisory: the known `cargo audit` findings, lock unchanged for Rust) |

Highlights: approved inventory matched for all six archives; both DNAs rebuilt, reproducible and
equal to the approved hashes (`uhC0k1Png…DB67I`, `uhC0kWmD…ZGTDs`) at start and end;
Vitest 671 passed + 1 pre-existing skip (lab-bridge positive case); IMP-1B suites 19 + 16 + 5
and isolation 11/11; STILL runner accepted (both proposals); `import-imp1b` 11/11 on the host
and 11/11 inside `unshare --net`, each passed exactly once; editor project 67 passed + 3
offline-only skips (pre-existing); renderer evidence 702 + 180 measurements, 115,200 strict
comparisons, all 0 px; historical export fixtures byte-identical to the baseline, digest
`8df5057c…b996`; artifact scan clean; no processes or import scopes left.

Earlier runs on this branch were **not** passes and are kept as evidence:
`8dfe6d8` FAIL 23/26 and `0968218` FAIL 24/26. Causes: the gate wrote browser evidence into
`ui/.dev` (relative path; fixed), and updated canvas test helpers used `instanceof` across
the iframe realm (fixed; the product element was observed to be a correct `<img>`).

## 8. Limitations and next step

- Not released; owner review of §2 decisions required. Browser-chrome zoom unmeasured.
- Approved replacement files for the originals were not supplied.
- No crash/reload recovery of a staged review; no removal path for privately stored images of an abandoned attempt (unchanged from IMP-1A).
- Recommended next assignment: owner review of this candidate and the §2 decisions; then a short
  IMP-1B.1 for the approved replacement files and a headed-browser zoom check if required.
