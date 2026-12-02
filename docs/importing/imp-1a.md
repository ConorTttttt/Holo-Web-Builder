# IMP-0L closure and IMP-1A · real-fixture acceptance and the first controlled website importer

**Disposition.** The work is implemented, but it is **not released** to existing installations:

- **Gate A** (implementation readiness) and **Gate B** (release readiness) evidence is below.
- Website import is implemented for Linux and stays **off by default**: the launcher offers it
  only with `--site-import`.
- It is **fail closed**: it is unavailable whenever an isolation control is missing.
- macOS and Windows are not enabled.
- No DNA, integrity zome, backup format, static renderer byte, release format or CSP changed.

**Owner review is required before the feature is released.**

## 1. Baseline and fixtures

| Item | Value |
| --- | --- |
| Branch / worktree | `claude/imp0l-local-acceptance`, `/mnt/holochain/ows-imp0l`, continued from `2b5d6a0ac01dc95d77f0621e0659ef7f0047cc3e` (verified remote checkpoint). No other agent had pushed since (all remote branches and open PRs reviewed). |
| Owner installation | Launcher (port 48080), conductor and bootstrap under `/mnt/holochain/openweb-studio/.dev`. Never signalled or contacted; the new step-33 check proves they are ignored (§3). |
| Fixture package | `~/Downloads/openweb-imp0l-private-fixtures.zip`. SHA-256 `6315f0e5…80eb` **matches** the supplied value. It is flat (7 members plus `SHA256SUMS`), with no paths. |
| Extraction | `/mnt/holochain/openweb-private/imp0l-fixtures/`, outside every Git repository, mode 0700 directory and 0444 files. `sha256sum -c SHA256SUMS`: **all 7 OK**. The FORM & FIELD archive equals IMP-0R's `a5bcb5bc…2c54`. |
| Run manifest | `/mnt/holochain/openweb-private/imp0l-run/manifest.json` (FORM & FIELD desktop, Flowspace desktop), referencing the untouched originals. `OPENWEB_IMPORT_PRIVATE` points here. |
| Nothing private committed | Archives, generated sites, backups, real-fixture screenshots and evidence stay in the private directories and `.dev/`. Committed screenshots use synthetic content only. |

## 2. Gate A: implementation readiness

| Requirement | Result |
| --- | --- |
| Real FORM & FIELD and Flowspace live acceptance | **Pass.** See §4. |
| Complete verification harness success from a fresh isolated worktree | See §3: `verify-m6.sh` **PASS 35/35**, `verify-imp1a.sh` **PASS 14/14**. |
| Both rebuilt DNA hashes unchanged | **Pass.** See §8. |
| Verified production isolation controls | **Pass.** 11 adversarial tests (stable over 4 consecutive runs) plus a startup self-test per layer. See §6 and the [threat model](../security/website-import-isolation.md). |
| Approved interim renderer behaviour | **Pass.** Option A: 0 px layout difference over 108 measurements, versus 96 px before. See §5. |
| Safe review and conversion diagnostics | **Pass.** A corpus-calibrated policy with refusals and per-item acknowledgements. See §7. |

## 3. Verification harness

### Fixes (owner-approved)

| Step | Cause (IMP-0L evidence) | Fix | Proof |
| --- | --- | --- | --- |
| 08 | Vitest ran before step 10 built `ui/dist`, which the lab-bridge test needs. | Step 08 builds `ui/dist` and the import child first. | Fresh worktree, §below |
| 21 | The real-conductor test wrote to `.dev/logs/m5/`, which only `verify-m5` runs create. | The test creates the directory (`mkdirSync … recursive`). | Fresh worktree |
| 27 | `ui/tests/fixtures/hosting/release-v1-website.zip` matched `*.zip` and was never committed. | **Provenance:** written by `hosting.spec.ts` in capture mode together with the two committed JSON files. It contains the synthetic "Hillside Bakery" static site (project fixture image, `example.org` link only). It was reviewed and is byte-identical to the owner's copy (SHA-256 `13804bae…8a57`), and its manifest digest `498548ee…` equals the committed evidence's `manifestDigest`. Committed through **one** file-specific `!` exception; no ZIP rule was loosened. | Fresh worktree |
| 33 | The pattern `openweb-studio/[.]dev` matched the owner's running conductor and missed worktrees with other paths; it could never see the bootstrap server. | `scripts/lib/check-owned-processes.sh`: the executable name (holochain, lair-keystore, caddy, kitsune2-bootstrap-srv) must reference `<checkout>/` on its command line or run with its working directory there. It uses the physical path with a trailing slash. It is read-only. | `check-owned-processes.test.ts` **5/5** (×3): a leaked conductor of the checkout (path with spaces) and its bootstrap (by working directory) are **detected**; another installation's conductor and a same-prefix sibling (`…-canonical`) are **ignored**. Live: your checkout reports only your own 2 processes; this worktree reports only its own; `openweb-studio-canonical` reports none. |

### Fresh isolated worktree run (final commit `481d7b2`)

The worktree `/mnt/holochain/ows-imp1a-verify` was created from the sanitised history, given a
fresh `npm ci`, and run with `VERIFY_REQUIRE_CLEAN=1` (`clean_at_end: yes` for both runs). Your
running conductor was present throughout.

| Script | Run | Result |
| --- | --- | --- |
| `verify-m6.sh` | `20261202T135244Z-481d7b25122e` | **PASS: 35 required passed, 0 failed, 0 skipped** (advisory: the same known `cargo audit` findings, lock unchanged) |
| `verify-imp1a.sh` (`OPENWEB_IMPORT_PRIVATE` set) | `20261202T141112Z-481d7b25122e` | **PASS: 14 required passed, 0 failed, 0 skipped** |

`verify-m6` highlights:

- Sweettest **46/46**.
- Vitest **628 passed, 1 skipped** (lab-bridge positive case, needs a live bridge), including
  isolation 11/11 and step-33 checker 5/5.
- Playwright host (editor, app, security, launcher, persistence, portability, publishing, all
  with Option A) **67 passed, 3 skipped** (offline-only).
- Contract and M4→M5 upgrade 9.
- Network-namespace persistence, portability and publishing suites pass.
- Feasibility and ordering, including the real-conductor test (step 21).
- Verifier CLI on historical release fixtures (22).
- Hosting suites with real Caddy (24), image (25), hosting lab **17/17** (26).
- Host CLI fixtures (27).
- History and artifact scans clean.
- **Step 33: no process of this checkout left; your conductor was not reported.**
- Both DNA hashes at start and end.

`verify-imp1a` steps:

1. Build.
2. DNA hashes.
3. Typecheck.
4. Import unit tests.
5. **Adversarial isolation.**
6. **Isolation available** (self-test).
7. **Live suite with the real fixtures, host.**
8. **Live suite with the real fixtures, inside `unshare --net` (offline).**
9. **Gate B import-website.**
10. **Renderer parity gate.**
11. Artifact scan.
12. No processes left.
13. No `owimport` scopes left.
14. Final DNA hashes.

An earlier fresh run on `fe7e564` (before the last test fix) gave verify-m6 34/35. Step 08 found
that the persistence path-coverage test had to exclude the new import endpoints; that is fixed
in `45b165b`.

## 4. Real-fixture live acceptance (`import-live`, with `OPENWEB_IMPORT_PRIVATE`)

Real candidates were produced by the detached importer and restored through the existing
**Import project** workflow, on two installations sharing only a synthetic publishing network.
**Host run: 15 passed plus 1 offline-only skip.** Earlier synthetic runs were retained (IMP-0L).

| Gate | FORM & FIELD | Flowspace |
| --- | --- | --- |
| New private website (no public identity, 0 releases) | ✓ | ✓ |
| Editor-canonical bytes; **no false "Unsaved changes"** | ✓ ("All changes saved" right after import) | ✓ |
| Individual component editing (B's copy) | heading, paragraph text, font size 21 px, link destination, filled 1 of 5 placeholders: all in the saved project | the same; filled 1 of 4 |
| Images | 0 stored, **5 placeholders** identifiable | **1 stored** (dashboard PNG, 817,661 B), **4 placeholders** |
| Save and reopen; full launcher + conductor restart | byte-identical | byte-identical |
| Revision restore | restored = candidate, byte-identical; static digest `16d6cd65…31ca` | byte-identical; `71a646bb…7be7f` |
| Independent backup ownership | B's site and `siteId` differ, publishers differ, A unchanged, B loading A's record → `NOT_FOUND` | same |
| Interrupted write | lost creation reply → "could not confirm" → retry → **1** website | same |
| Idempotent confirmation | double activation → **1** website | same |
| Signed release, independent peer | `files-match-authorised-release`; 5 placeholders omitted from the release | same; 4 omitted |

Synthetic fault injection was rerun on this build with the new honest wording:

| Fault | Outcome |
| --- | --- |
| Image storage failure | **not added**, then retry adds 1 |
| Create request lost | **could not confirm**, then retry adds 1 |
| Reply lost after commit | **could not confirm**, then **Check my websites** opens the 1 website |
| Conductor killed while storing images | **not added**; after restart, 1 website |
| Launcher killed after commit | the same dialog **reconnects in place**, checks the attempt's `siteId`, **opens the 1 website**; no new attempt needed |
| Abandoned import | 0 websites; images remain private (deduplicated, no removal path) |
| Bystander window with unsaved edits | edits survive every restart; it reconnects in place and saves |

## 5. Renderer Option A (interim canvas parity)

The v1 editor canvas no longer applies a `border-box` reset (`ui/src/editor/createEditor.ts`).
Static renderer bytes are unchanged: the committed export fixture still has the same digest
and `GENERATOR` is still `openweb-studio-static/1`.

`ui/tests/renderer-parity.mjs` checked six projects (2 existing, 2 synthetic including a
box-model study, 2 real) at 6 internal widths × 3 device scales = **108 measurements**, now a
**gate**:

| | Before (old reset) | After Option A |
| --- | ---: | ---: |
| Worst layout difference, canvas vs export | 96 px | **0 px** |
| Generated preview vs export | 0 px | 0 px |
| Overflow | canvas and export disagreed | canvas = export: FORM & FIELD 320–1,024 px, box-model 320/390 px |

**Not fixed, recorded:**

- **v1 export overflow itself.** Option A shows it; it does not fix it. Import review and the
  publish preflight warn.
- **Images with a stored picture** (canvas block vs export `<img>` at natural size, up to
  460 px). Proposed follow-up: canvas-only sizing from the registry's natural dimensions.

**Editor usability:** the existing editor, persistence, portability, publishing and hosting
browser suites run with Option A in §3.

Profile 2 stays a proposal gated with DE-1 ([ADR proposal](../adr/renderer-profile-proposal.md)).

## 6. Production execution boundary

The boundary is implemented as `scripts/launcher/import/`:

- `host.ts`: probe, self-test, sandbox, run and cancel;
- `child.ts`: bundled into `scripts/launcher/.build/import-child.mjs` by `build-child.ts`;
- `endpoints.ts`;
- the shared protocol in `shared/import-protocol.ts`.

The full threat model is in [website-import-isolation.md](../security/website-import-isolation.md).

**Narrowed filesystem boundary (investigated and adopted).**

- The child is bundled to one self-contained file (4.5 MB).
- bubblewrap mounts only the Node runtime's Nix closure (52 store paths, read-only) and that
  file. Nothing of `/home`, `/mnt`, `/etc`, `/usr` or `/var` exists inside.
- This is **kernel-enforced**. Node's permission model (read only the child file; no writes,
  processes, workers or eval) is a second layer and is not relied on alone.
- `--disable-proto=throw` had to be dropped (a Tailwind-path dependency); the importer's own
  key guards remain.

**Adversarial results** (`host.test.ts`, 11/11, four consecutive runs):

- **Escape probes:** kernel layer alone (no environment, no host paths, `ENETUNREACH`, host
  loopback listener unreachable) and both layers (writes, spawn and eval denied).
- **Deadline:** 1.5 s deadline, kill in under 6 s.
- **Memory:** kernel cgroup OOM (`OOMPolicy=kill`) and V8 heap abort both end as `IMPORT_MEMORY`.
- **Bad output:** flood, garbage, stale attempt, smuggled field, fake backup and crash all end
  as `IMPORT_FAILED`.
- **Cancel and concurrency:** cancel, a foreign attempt cannot cancel, `IMPORT_BUSY`.
- **Fork bomb:** permission model off, peak below `TasksMax` 16, no descendants left.
- **Cleanup:** no failed units and no sandbox processes left.
- **Fail closed:** unavailable when switched off, refuses to run when unavailable, refuses after
  a child-digest change.
- **Real importer:** inspect plus convert in the sandbox.

**Timings on the real archives (inspect / convert):**

| Fixture | Inspect | Convert |
| --- | ---: | ---: |
| FORM & FIELD | 0.67 s | 0.66 s |
| Flowspace | 1.27 s | 1.40 s |
| All 18 corpus documents | — | 0.6–1.6 s each |

**macOS and Windows:** not enabled; the requirements are listed in the threat model.

## 7. Import experience and review policy

`Import website` sits beside `Import project` and is shown only when the launcher enables it.
The flow:

1. Select files.
2. Pre-check before reading: count, types, per-file and total size; `.openweb` is sent to
   Import project.
3. Isolated inspection, with a progress status and Cancel; late replies are ignored.
4. A list of pages with identical pages grouped. An **explicit choice** is required when pages
   differ; nothing is merged or chosen by file name.
5. Isolated conversion.
6. Review:
   - a generated preview (export output, `sandbox=""`, desktop/tablet/mobile);
   - overflow measured at 390/768 px on the generated output, in an off-screen, script-less
     same-origin frame;
   - a real decode of every image;
   - refusals;
   - acknowledgements that must each be ticked;
   - information.
7. Name.
8. **Create private website** (the existing idempotent persistence).
9. The native editor opens with "All changes saved".

DESIGN.md is inspected and reported (token count), never applied.

**Review policy, calibrated on all 18 documents of the six archives:**

| Site / page | Text kept | Headings | Links | Placeholders | Duplicate nav | Visibility | Linked containers |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| COMMON GROUND 1440 / 390 / 768 | 99.6 / 99.6 / 100 % | 23/24, 11/11, 16/17 | **2/25**, 1/4, 2/7 | 7 | 0 | 2/0/0 | 4/0/4 |
| Flowspace | 95.0 / 95.5 / 95.6 % | all | all | 4 | 0/0/1 | 58/23/34 | 0 |
| FORM & FIELD (tablet = desktop) | 99.3 % | 11/11 | 12/16 | 5 | **1** | 4 | 3 |
| NODE ATLAS | 95.8 / 98.6 / 99.6 % | all | 23/26, all, all | 0 | 0 | 24/4/4 | 0 |
| Olive & Ember | 99.3 / 99.2 / 99.5 % | all | all | 8/7/8 | 0 | 9/7/6 | 0 |
| STILL (image > 1 MiB) | **93.2** / 94.8 / 96.0 % | all | 18/30, 7/16, 15/23 | 14 | 0 | 9/2/2 | 4 |

**Calibration conclusions:**

- No corpus page approaches the proposed 80 % refusal line.
- A 95 % threshold alone would have **passed** COMMON GROUND, which keeps 99.6 % of its text
  but only 2 of 25 links, while flagging Flowspace on noise.

**The policy therefore uses several signals.**

Refusal:

- any `rejected` finding;
- a failed conversion;
- under 80 % of words;
- zero headings when the source has headings;
- zero text kept.

Acknowledgement:

- under 98 % of words;
- omitted groups;
- lost headings or links;
- duplicate navigation;
- hidden content that may now show;
- missing or oversized images (replacement guidance, no automatic recompression);
- linked cards;
- unresolved links;
- interactions;
- unsupported styles and screen-size rules;
- fonts;
- icons;
- measured overflow.

Information only:

- removed scripts and handlers (`unsafe` marks removed *source*, not an unsafe candidate);
- design-token files;
- unfetched external files.

All six archives reach review in the UI with **no refusals** and the expected acknowledgements
(Gate B test 9). Acknowledging is **not** publication approval: the publish review has its own
**preflight** (omitted pictures, overflow at 390/768 px).

**Persistence UX fixes**, shared by Import project and Import website:

- "not added" only when certain;
- "could not confirm" when the reply was lost, with **Check my websites** (reads `sites/list`
  for the attempt's `siteId`);
- "not connected" with **reconnect in place**, keeping the files, review and attempt; after
  reconnecting, an unknown outcome is checked first;
- the outcome is sticky per attempt.

### Gate B: complete workflow from original files (`import-website`, 10/10)

| Test | Result |
| --- | --- |
| Availability | A (`--site-import`, self-test passed) offers it; B (switched off) does not; native restore remains |
| Loose HTML + CSS + PNG | one page preselected → review (styles, fonts acknowledged) → private website, 2 stored images, edit and save |
| Refusals before reading | `.openweb` → "Use Import project"; SVG → unsupported; nothing saved |
| Cancel during the isolated check | back to file choice; a late reply is ignored; nothing saved |
| **FORM & FIELD ZIP** | 2 distinct pages (tablet grouped as identical to desktop), explicit choice required, design system found → 11 acknowledgements (links, navigation, images, visibility, linked, unresolved, interactions, styles, fonts, icons, overflow) → create → 5 placeholders → edit and save → full restart (2 versions, edit kept) → restore imported revision → editable backup → **B imports it** (different site and `siteId`) → export → publish **preflight** (5 placeholders, 390 px overflow) → signed release → **B verifies** `files-match-authorised-release` |
| **Flowspace ZIP** | explicit choice → 7 acknowledgements → 1 stored image, 4 placeholders |
| Reply lost | "could not confirm" (never "not added") → Check my websites → opens the **1** website |
| Session takeover | "not connected" → reconnect in place → review intact → **1** website |
| All six archives | inspect and convert review in the UI, no refusals, nothing created |
| Existing project restore | committed `synthetic-bakery.openweb` imports and opens |

The committed workflow screenshots (synthetic content) are in
[imp-1a-screenshots/](imp-1a-screenshots/): choose page, review, editor after import and
"could not confirm". The real-fixture screenshots are private.

## 8. DNAs and historical compatibility

| DNA | Rebuilt in the fresh worktree | Approved |
| --- | --- | --- |
| Website | `uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I` | identical |
| Publishing | `uhC0kWmDqBXtUB8gxlMFlWfhg-xXMtBThuhB1vLe7CE8iXS_ZGTDs` | identical |

**Reproduce:**

```sh
nix develop -c npm run build:happ
nix develop -c hc dna hash dnas/site_builder/workdir/site_builder.dna
nix develop -c hc dna hash dnas/publishing/workdir/openweb_publishing.dna
nix develop -c bash scripts/check-dna-reproducible.sh
```

**Pinned environment:** Nix 2.25.4, holochain/hc 0.7.1, hdk `=0.7.1`, hdi `=0.8.1`, Node
24.18.0, `@holochain/client` 0.21.1, Chrome 153, Playwright 1.65.1.

No file under `dnas/`, `workdir/`, Cargo/flake locks or build flags changed. Historical
compatibility:

- the signed-release fixtures and verifier CLI pass (verify-m6 step 22);
- the committed export fixture digest is unchanged (unit suite);
- the native backup format is unchanged (Gate B restore test, portability suite).

## 9. Unpushed commit `29e0d06` (openweb-studio-canonical): reconciliation proposal

**What it is.** 15 files, +128/−26:

- a pinned-SHA `pr-checks` workflow and `scripts/ci/secret-scan.sh`;
- the heavy Nix workflow made manual-only;
- a PR template;
- AGENTS.md rules: a canonical checkout, an archive prohibition (copy individual files only
  after review), the one-launcher-per-data-directory warning, and CI vs local verification;
- corrected references to local-only security documents in the README, dependency
  inventory, M2/M4 reports, `known-limitations.md` and CLAUDE.md;
- comment-only changes to `verify-m5.sh` and `verify-m6.sh`.

**Relevance.** Still needed. Every dangling reference it fixes is still present in the
sanitised history, including on this branch (README 1, dependency inventory 1,
known-limitations 1, M4 report 2, CLAUDE.md 1).

**Duplication and conflict.** None with newer docs. It touches `DEVELOPMENT_STATUS.md` (one
table row) and `verify-m6.sh` (a comment line), both also edited here, so the merge is trivial.
This work followed its rules: the hosting ZIP was copied individually from the archive after
review. One attempted `git fetch` from the archive in IMP-0L failed and transferred nothing.

**Sensitivity.** The credential and personal-data scan of its diff is clean; the only match is
the secret scanner's own pattern definition. It **removes** a source-line detail from the M2
report. Its residual general advisory summaries are already in the published history (owner
decision pending since the GitHub-sync handoff).

**Proposal (not executed):** its parent is exactly `origin/claude/github-sync-docs`
(`646991f`). Push it unchanged to that branch as a **fast-forward**: no rewrite, no
cherry-pick, no merge. Then this branch and future branches merge `claude/github-sync-docs`.
This needs the owner's go-ahead.

## 10. Remaining limitations

- **Visual fidelity:** this is **not** full Stitch visual fidelity. Original screenshots,
  fonts and photographs are unavailable; output is the native v1 approximation, reviewed as such.
- **Platforms:** Linux only. macOS and Windows sandboxes are not implemented; import is
  unavailable there.
- **v1 limits:** export overflow remains (warned); image sizing differs between canvas and
  export; placeholders are omitted from exports (disclosed).
- **Abandoned imports** leave unreferenced private image entries (existing behaviour, S20).
- **Image decode** runs in the browser (existing limits). No automatic recompression; STILL's
  lossless WebP path is future image-review work.
- **One launcher session at a time** (S16). Imports reconnect in place, but a second window
  still takes over the session.
- **Text-retention** figures are occurrence matching, not fidelity scores.
- **The development launcher is not the production desktop architecture.** Packaging (D03)
  must carry the isolation controls.

## 11. Owner decisions

1. Release website import to existing installations: enable `--site-import` by default on
   Linux, or keep it opt-in.
2. The `29e0d06` fast-forward (§9).
3. Follow-up: canvas image sizing parity, and Profile 2 with DE-1.
4. Platform sandboxes for macOS and Windows (tied to packaging, D03).

## 12. Recommended next assignment

**IMP-1B (image review and replacement):**

- a before/after review for oversized and missing pictures, using the existing native image
  boundary;
- lossless WebP/PNG proposals, as proven on STILL;
- explicit acceptance;
- canvas image-size parity.

Then **IMP-2** (multi-page), only after a schema/ADR gate.
