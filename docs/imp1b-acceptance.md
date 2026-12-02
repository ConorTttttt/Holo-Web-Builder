# IMP-1B acceptance runbook

Status: **release gate for the IMP-1B integration candidate.** Passing it is evidence for owner
review, not release approval. Website import stays off by default (`--site-import`), Linux only.

## 1. Preconditions

- A clean, committed checkout of the candidate branch whose ancestry contains the approved
  baseline `da7c2eeb30b39957eef41c528f0331c18525b21f`. Run inside `nix develop`.
- The six primary original archives (FORM & FIELD, Flowspace, Olive & Ember, STILL, COMMON
  GROUND, NODE ATLAS) in a private directory **outside** every Git checkout, with a
  `manifest.json` naming each archive and its selected desktop document, and the owner's
  **approved** `SHA256SUMS` (the one delivered with the fixture package). A newly computed
  inventory is never accepted as approval.
- Working isolation: user systemd with cpu/memory/pids delegation, bubblewrap, Nix-store Node.
- System Chrome with its sandbox on (ADR 0009). Never `--no-sandbox`.
- Test-owned installations only: the gate starts its own bootstrap, launchers and conductors on
  free loopback ports and stops them. The owner's running installation is never contacted.

## 2. Command

```bash
OPENWEB_IMPORT_PRIVATE=/mnt/holochain/openweb-private/imp1b-run \
OPENWEB_IMP1A_PRIVATE=/mnt/holochain/openweb-private/imp0l-run \
VERIFY_REQUIRE_CLEAN=1 nix develop -c bash scripts/verify-imp1b.sh
```

Logs: `.dev/logs/verify-imp1b/<run>/` (private; never committed). PASS only if `result.txt`
says PASS. Missing fixtures, unavailable isolation, any skipped, flaky or empty suite, or any
divergence FAILS (there are no skips in this gate).

## 3. Steps (all required)

| # | Step | What it proves |
|---|---|---|
| 01 | preflight-and-fixtures | baseline ancestry; six fixtures outside the checkout; every archive equals the approved inventory |
| 02–04 | build, DNA hashes, reproducibility | both product DNAs rebuilt and equal to the approved hashes; reproducible |
| 05–07 | typecheck, `cargo fmt`, full Vitest | no regressions anywhere |
| 08–09 | IMP-1B unit suites + JSON evidence | diagnostics contract, protocol v2, controller, optimiser in the real sandbox, adversarial isolation: each suite executed, nothing skipped |
| 10 | isolation available | the production self-test passes |
| 11 | STILL proposals | BOTH lossless proposals (PNG and WebP) strictly below 1,048,576 bytes at 896×1200 with exact RGBA, checked by an independent decoder |
| 12 | browser editor project | editor, app and security suites with the canvas `<img>` renderer |
| 13–15 | `import-imp1b` host and offline namespace + evidence | the live suite (§4) passes once each, on the host and inside `unshare --net` |
| 16–17 | renderer parity + evidence | §5 matrices, all zero, complete |
| 18–20 | historical exports | `ui/tests/fixtures/exports` byte-identical to the baseline; digest `8df5057c…b996`; regenerated export equal |
| 21–22 | `verify-imp1a.sh`, `verify-m6.sh` | the earlier gates still pass on this candidate |
| 23–26 | artifact scan, no processes, no scopes, final DNA hashes | cleanup and invariants at the end |

## 4. Live acceptance (automated in `ui/tests/e2e/import-imp1b.spec.ts`)

| Check | Fixture |
|---|---|
| Editable and decorative findings shown apart; decorative items have no replacement control | synthetic |
| Default single replacement; explicit grouped replacement of the exact current set; all acknowledgements reset after every successful change; invalid file refused with the candidate unchanged | synthetic |
| Cancel the staged review: no website, no write | synthetic |
| Save frozen: no create button and no name change while saving; Escape cannot close; exactly one create request | synthetic |
| Lost create reply → "could not confirm" → Check my websites opens the ONE website | synthetic |
| Labels, keyboard focus, focus return, live status, dark-theme contrast ≥ 4.5:1, 320 px reflow | synthetic |
| Both lossless proposals offered, nothing preselected; comparison loads both validated pictures (fit and 100 %); explicit approval; persisted asset = the approved bytes | STILL |
| Lifecycle geometry canvas vs export, 6 widths × created/reopened/restarted/restored = 24, 0 px | STILL |
| Editable backup restored by independent owner B: different site and site id | STILL |
| Five placeholders, all distinct (no grouped option); one targeted replacement leaves four | FORM & FIELD |
| Dashboard raster kept; two placeholders filled with the same file share one asset | Flowspace |
| Portrait and landscape replacements; background and icon notices separate | Olive & Ember |
| Pictures in articles named by section; targeted replacement changes only that resource | COMMON GROUND |
| No editable missing-picture warning; only SVG, CSS and icon notices | NODE ATLAS |
| Synthetic-content release signed by A, verified by B; tampered files refused | synthetic |

Replacement pictures for the original fixtures are repository test images (approved replacement
files were not supplied); STILL uses its own optimiser proposal.

## 5. Renderer parity (`ui/tests/renderer-parity.mjs`)

- Historical matrix: 10 projects (2 existing, 2 synthetic, 6 original) × 6 widths × 3 device
  scales = 180 measurements; x/y/w/h and stored images at **0 px**, and a placeholder-free canvas
  comparison with no exemption.
- IMP-1B matrix: 13 scenarios × 6 widths × 3 device scales = 234 combinations, each at editor
  zoom 75/100/125 % (702 measurements), 0 px, crop/aspect/natural size/surrounding layout/
  overflow/placeholder contract all equal. Written to `renderer-parity-imp1b.json`.
- Tolerance 0 CSS px, unrounded. Placeholder omission from the export is logged, never compared
  loosely. Crop is a geometry oracle (object-fit maths), not a compositor screenshot comparison.
- Browser-chrome zoom: **BLOCKED** (not controllable in headless Chromium); device scale and
  editor zoom are not equivalent and are reported separately.

## 6. Owner decisions required before any release

STILL acceptance keeps BOTH lossless proposals as the target (stricter than "at least one").
Exact 0 px geometry is kept (the proposed 0.5 px tolerance was not used). Any exception, the
browser-chrome zoom gap and release/default enablement are owner decisions.
