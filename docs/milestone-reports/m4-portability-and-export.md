# Milestone 4 report: portable projects and static website export

- **Date:** 1 December 2026
- **Status:** all 25 acceptance criteria met (§2); remaining limitations in §18. Awaiting owner review. **Milestone 5 has not been started.**
- **Checkout:** `/mnt/holochain/openweb-studio`, branch `milestone-4-portability` (local; not
  merged; nothing pushed). `main` = M3 (tag `m3-private-persistence`).
- **Host:** Ubuntu 26.04.1 x86_64, 12 cores, 30 GiB RAM, Nix 2.25.4, Google Chrome 153
  (system, sandbox on).

## 1. Executive summary

**Websites can now leave OpenWeb Studio in two forms, and come back in one.**

**Editable project (`.openweb`).**
- What it is: one saved version of a website (page, design, images) in a small,
  documented ZIP format.
- **Import** turns it into a **new** private website in any installation, under any
  Holochain agent, which can then be edited and saved there.
- Tested with two separate installations (different agents): import, edit, save, full
  restart, everything intact.
- The backup carries no keys, salts, ids, hashes, timestamps or history: it is content
  portability, not identity recovery.

**Website files (`-website.zip`).**
- `index.html`, `styles.css`, the images and a canonical manifest. They run in any
  browser.
- Tested by serving them from a throwaway loopback server **with both conductors and
  launchers stopped**, at 1280/768/375 px: content, styles, images, in-page links, no
  external requests.
- **Deterministic:** the same saved version gives byte-identical files and the same
  SHA-256 content fingerprint across repeated exports, a full restart, another
  installation, and a separate process with a different directory, locale and time zone.

**Preview.**
- Shows the generated website itself, in a `sandbox=""` frame with no access to the app.
- Responsive behaviour was measured on rendered output: columns stack below 640 px.

**Import security.**
- Every archive is untrusted. A strict reader refuses ZIP tricks before decompressing:
  traversal, symlinks, overlaps, hidden or prepended data, ZIP64, encryption. It also
  aborts bombs that lie about their size while streaming.
- Then come the manifest, checksums, the M2 project validator and the M3 image sniffer.
- **75 committed hostile archives**, each changing exactly one thing, all refused at the
  intended layer.

**Revision performance (M4B): measured, explained, fixed without a DNA change.**
- **The cause** (found in the pinned sources): in Holochain 0.7.1, *any* query that
  includes entries loads **every entry on the chain, images included**. M3's coordinator
  did up to four such loads per save.
- **The fix:** the new coordinator reads an actions-only snapshot and fetches only what it
  needs with targeted local reads.
- **At 1,000 revisions:** a save of the website being edited takes **84 ms**, against **37.1 s** before (p50). The
  target was under 500 ms. Opening a website with its 4 images takes **154 ms** (17.2 s
  before). Listing websites takes **819 ms** (12.4 s before).
- **DNA hash unchanged:** `uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I`.
- **Not fixed:** listing websites and history still read every revision of the websites
  concerned, so that cost still grows with history, now linearly (§11). The DNA-changing index that
  would fix it is deferred, with evidence.

**Conductor advisories.**
- **The 11 reported advisories mostly don't apply to the binary we run:**
  - not in the binary: 9 (quinn-proto ×5, zip ×4);
  - present, low and local-only: 1 (SQLite);
  - probably absent, not proven: 1 (ruzstd).
- **But the conductor's actual QUIC library** (`noq-proto` 1.2.0, iroh's quinn fork)
  shares three of the quinn memory-exhaustion flaws, by source comparison. They are fixed
  in `noq-proto` 1.4/1.5.
- **Recommendation:** isolated development only (as you decided); require a release with
  `noq-proto` ≥ 1.5 before any real network.

**Also done:**
- **M3 integrated:** M3 was re-verified (19/19 steps) before a fast-forward merge into
  `main`; tag `m3-private-persistence`.
- **Approved cleanup:** exactly the 45 approved test directories were removed (3,013 MB),
  with their logs and configs preserved.

**Findings worth your attention** (details in §§8, 11, 15):
1. **The scope of the cleanup grew,** so I stopped and removed only the approved 45. My
   own pre-merge verification had created 20 more directories (1,209 MB). They await your
   approval.
2. **Advisory exposure is different from what the scanner said** (`noq-proto`, not
   `quinn-proto`).
3. **The M3 bottleneck was not what M3 reported.** It was whole-chain entry loads, images
   included, not revision scanning alone. A DNA index entry would *not* have fixed it.
4. **Testing found four of my own defects, all fixed:**
   - the first M4 listing kept every revision's JSON in memory, which made it
     super-linear (5.49 s at 1,000 revisions, now 819 ms);
   - the ZIP reader tolerated hidden data between entries;
   - adding Preview pushed Publish off the toolbar at 1440 px;
   - choosing a website ZIP for import gave an unhelpful message.

## 2. Acceptance criteria

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | All relevant previous regression tests pass | ✅ | §13: M1 Sweettest + smoke, M2 Playwright (editor/app/security, launcher), M3 Sweettest + persistence (host and offline), contract, auth regression, Vitest |
| 2 | M3 safely integrated | ✅ | Clean tree; `main` (e9a127d) strict ancestor; M3 verification re-run 19/19 before merge; fast-forward; tag `m3-private-persistence`; nothing pushed (§3) |
| 3 | Saved website exportable as an editable project | ✅ | Playwright "create, style and save… export it as an editable project"; screenshots 02, 06 |
| 4 | Archive contains all required assets | ✅ | `buildBackup` requires exactly the referenced images and self-checks by reading the archive back; Vitest; Playwright checks both image digests in the downloaded file |
| 5 | Import creates a functioning new website | ✅ | Playwright "import into the same installation…" (content, 48 px style, 2 images; original untouched); Sweettest `tests/import.rs` |
| 6 | A separate agent can import | ✅ | Playwright: second launcher + state dir, different agent key (signed ping), import, edit, save; Sweettest `another_installation_imports…` (authorship = B, different salts) |
| 7 | Imported content and images survive restarts | ✅ | Playwright: B's launcher + conductor fully restarted, fresh browser: content, 2 images decoded at 320 px; Sweettest restart |
| 8 | Import rejects malicious or malformed archives | ✅ | 75 hostile fixtures (Vitest, each at its intended layer); 10 through the real UI (Playwright); §8 |
| 9 | No silent overwrite | ✅ | Always a new website (new UUID). Name clash suggested as "(imported)"; existing websites unchanged (Sweettest + Playwright) |
| 10 | Interrupted imports have documented recovery | ✅ | Sweettest: interruption after each image, after all images + restart, failed stage 2 writes nothing, deduplicated retry, idempotent create; `formats/project-backup.md` §6 |
| 11 | Standalone HTML and CSS export | ✅ | `export/static-site.ts`; Playwright export; fixture `ui/tests/fixtures/exports/synthetic-bakery/` |
| 12 | Assets referenced correctly | ✅ | Relative `assets/<sha256>.<ext>`; Vitest (all `src` exist); standalone test (all images load) |
| 13 | Works without OpenWeb Studio or Holochain | ✅ | Playwright "standalone…": both launchers/conductors stopped and verified dead; throwaway static server; fresh browser; no external requests |
| 14 | Responsive layouts verified | ✅ | Rendered-layout measurements at 1280/768/375 px in the preview and standalone (columns stack only at 375; section padding 24→16 px; no horizontal overflow); canvas at 375 px |
| 15 | Deterministic contents and manifest digest | ✅ | Repeats (byte-identical ZIP), restart, another installation (B's export = Node-generated digest), separate process with another dir/locale/TZ, committed fixture; §10 |
| 16 | No credentials or unnecessary private data | ✅ | Format excludes them by design; tests scan backups and websites for keys, hashes, salts, tokens, ids, paths, dates; §8 |
| 17 | Works without external internet | ✅ | Portability suite in `unshare --net` (loopback only), first test proves TCP/DNS fail (§9) |
| 18 | Preview accurately represents output | ✅ | Preview = exported `index.html` + `styles.css` with only two documented substitutions (reversal test); isolation test |
| 19 | Revision performance measured and assessed | ✅ | §11: 1/10/40/100/500/1,000 revisions, both implementations on the same chain, latency, reads, memory, storage |
| 20 | Optimisation preserves history and concurrency | ✅ | All 16 M3 persistence Sweettests unchanged (8-way race → 1 commit, stale, replay, restore, isolation, restart) + 4 window tests + 3 import tests; Playwright persistence suite |
| 21 | DNA transition documented and non-destructive | ✅ | No DNA change (hash checked at the start and end of `verify-m4.sh`); index entry deferred with evidence; `database-transition.md` |
| 22 | Advisories investigated | ✅ | `security/advisory-assessment.md`; §15 |
| 23 | Save/export/preview/publish states differentiated | ✅ | "Saved in your local Holochain", "Exported as an editable project / as website files … not published", "Previewing does not save, export or publish anything", Publish unavailable; screenshots 04, 07, 08, 11 |
| 24 | Docs and inventories updated | ✅ | §16 |
| 25 | Unrelated projects unaffected | ✅ | §14: project processes only; Downloads copy untouched; other `/mnt/holochain` projects untouched |

## 3. Integration, decisions and reconciliation

**M3 integration:**
- tree clean;
- `main` = `e9a127d` was a strict ancestor of the branch (9 commits ahead, 0 behind);
- no other worktrees or design-agent changes found anywhere under `/mnt/holochain`;
- `verify-m3.sh` re-run: 19/19 exit 0 (logs: `.dev/logs/verify-m3-premerge-m4/`; the
  original M3 logs were preserved first);
- `git merge --ff-only`; annotated tag `m3-private-persistence`;
- M4 work on `milestone-4-portability`.

**Owner decisions applied** (recorded in DECISIONS.md §A1):
- **AssetSalt / `restored_from` / `op_id`:** approved. Documented in
  `security/private-data.md`: entropy (256-bit OS CSPRNG via `getrandom`), scope (per
  agent, never rotated), persistence, deduplication, confirmation-attack resistance,
  remaining metadata, and how import uses the importer's own salt.
- **Recovery copy and databases:** kept.
- **Encryption at rest:** open. Nothing custom was added.

**Differences from the M3 report's M4 plan (§20):**

| M3 plan | This milestone | Why |
|---|---|---|
| Backup with full revision history | One selected (latest saved) revision | Owner M4 §6 |
| Import idempotent by original `site_id` | Always a new identity; idempotent per import attempt | Owner M4 §8 ("new local website identity") |
| fflate | Own strict ZIP (`shared/zip.ts`) | Determinism, strictness, no new dependency (ADR 0012) |
| New typed launcher endpoint for downloads | Browser download of in-memory bytes; **no new endpoint, function or capability** | Smaller attack surface; import uses existing `put_asset` + `create_site` |
| Optional private index entry (DNA change) | Coordinator-only targeted reads; index deferred | Owner preference; evidence §11 |

## 4. Implemented features

**Dashboard: Import project.**
- The file size is checked before reading; then full validation and a real image decode;
  then a review step with an editable name (a name clash is noted and suggested as
  "(imported)").
- Progress is shown ("Storing image 2 of 3…").
- On success the new website opens. Errors are recoverable ("Try again" reuses the same
  attempt, so no duplicate is possible).
- A website-files ZIP chosen by mistake is explained ("These are exported website files…").

**Editor: Export.** A dialog with two clearly described choices:
- **Editable project** — continue editing in OpenWeb Studio.
- **Website files** — host your website anywhere (with a language field).

Behaviour:
- **Unsaved changes:** the dialog offers "Save, then export" or "Export the last saved
  version (saved at HH:MM:SS)". There is no plain Export button in that state, so nothing
  is saved silently and no older version is passed off as current.
- **Never saved:** the export is unavailable until the website is saved.
- **During the export:** progress messages.
- **Success** states what was exported (file, size, number of images, which saved
  version) and gives the content fingerprint. It warns if a newer version saved elsewhere
  was exported.
- **A failure** leaves everything unchanged and offers "Try again".
- **The status bar** then shows "Exported as … at HH:MM · not published".

**Editor: Preview.**
- Shows the generated website from the current edits (labelled as such) at 1280/768/375 px.
- It says what is left out (empty image placeholders) and which images lack a description.

**Publish** stays unavailable: "Publishing is not available yet. It arrives in Milestone
5. Exporting does not publish anything." It is reachable by keyboard.

**Shared site styles.**
- One base stylesheet for the canvas and the export.
- New responsive rules (columns stack and section padding shrinks below 640 px).
- In the editor, the canvas-width buttons become icon-only below 1600 px so the toolbar
  fits.

**Coordinator:** targeted reads (§11). **No new zome function, launcher endpoint or grant
entry.**

## 5. Screenshots (real application, real conductor, system Chrome with sandbox)

`ui/tests/capture-m4-screenshots.ts` → [`m4-screenshots/`](m4-screenshots/):

| File | Shows |
|---|---|
| 01-dashboard-import-action.png | Dashboard with Import project and Create website |
| 02-export-choose-format.png | Export: Editable project vs Website files, with descriptions |
| 03-export-website-files-language.png | Website files selected; language field |
| 04-export-done-website-files.png | Success: file, size, saved version, content fingerprint, "did not publish or host" |
| 05-export-unsaved-changes-choice.png | Unsaved changes: "Save, then export" / "Export the last saved version (saved at …)" |
| 06-export-done-editable-project.png | Success for the editable project |
| 07-editor-status-exported-not-published.png | Status bar: "Exported as … · not published" |
| 08–10-preview-{desktop,tablet,mobile}.png | Generated website at 1280/768/375 px; columns stacked at 375 |
| 11-publish-unavailable.png | Publish unavailable, with the reason |
| 12-import-review-name-clash.png | Import review: checked file, suggested "(imported)" name |
| 13-imported-website-open.png | The imported website open in the editor, image intact |
| 14-dashboard-two-websites.png | Original and imported websites side by side |
| 15-import-hostile-archive-refused.png | A path-traversal archive refused: "Nothing was saved" |
| 16-import-website-files-explained.png | A website ZIP chosen for import: plain explanation |

Additional evidence screenshots from the test runs (standalone website at three widths,
preview at three widths) are in `.dev/t/m4-*/` (not committed; regenerated by every run).

## 6. Example editable project archive (`ui/tests/fixtures/archives/valid/synthetic-bakery.openweb`, 9,829 bytes)

```
manifest.json                                                                    1 file entry list
project.json                                                                      openweb-project/1, canonical
assets/77dc54f01f9c38e5ed5b9403617a7dfd0f65426a6c20c8b2f41b4dc66d11fec3.jpg      4,627 B
assets/b55556fad0902c1b711d70124067337d9333544148fde48a86bd7cce0d98deb0.png      1,500 B
```

`manifest.json` (canonical, shortened):

```json
{"format":"openweb-studio-project","formatVersion":1,"projectSchema":"openweb-project/1","editor":"grapesjs/0.23.9",
 "website":{"name":"Synthetic Bakery"},
 "files":[{"path":"assets/77dc…fec3.jpg","mediaType":"image/jpeg","bytes":4627,"sha256":"77dc…fec3"},
          {"path":"assets/b555…deb0.png","mediaType":"image/png","bytes":1500,"sha256":"b555…deb0"},
          {"path":"project.json","mediaType":"application/json","bytes":…,"sha256":"…"}]}
```

## 7. Example static website (`ui/tests/fixtures/exports/synthetic-bakery/`, 9,334 bytes)

```
index.html                  semantic HTML5: lang, charset, viewport, title, one stylesheet, no scripts
styles.css                  shared base styles (+ @media (max-width: 640px)) + the website's #id rules
assets/77dc…fec3.jpg        unchanged image bytes
assets/b555…deb0.png
openweb-manifest.json       {"format":"openweb-static-site","formatVersion":1,"generator":"openweb-studio-static/1","files":[…sorted…]}
```

Content fingerprint (SHA-256 of the canonical manifest):
`8df5057caf837d312dd7879e48a8412d58e9a51323673fdd912c2f3230cbb996`. It is identical on
every regeneration (`synthetic-bakery.manifest-digest.txt`; checked by Vitest and by step
09 of the verification).

## 8. Portable format specification and import/export security

- **Specifications** (sufficient for an independent implementation):
  [`formats/project-backup.md`](../formats/project-backup.md),
  [`formats/static-website.md`](../formats/static-website.md).
- **Decision record:**
  [ADR 0012](../adr/0012-portable-project-and-static-export-formats.md).
- **Security model:** [`security/import-security.md`](../security/import-security.md),
  14 layers.

**Findings.**
1. **Hidden interior data (fixed).** The first strict reader refused data before the first
   entry but tolerated unaccounted bytes *between* entries. A unit test found it. Entries
   must now tile the file exactly, from byte 0 to the central directory.
2. **Every hostile fixture now proves its intended layer.** In the first version, the
   "lying size" bomb was refused by an earlier size check, so it never exercised the
   streaming limit. It now declares the manifest's size, so only the streaming counter
   can stop it. The same rule applies to all fixtures: each changes exactly one thing.
3. **What exports contain.** Exports contain only the website. They have no keys, hashes,
   salts, site or op ids, timestamps (fixed ZIP times) or paths, and the tests scan for
   them. Exporting reads only; it writes nothing to Holochain.
4. **Executable content.**
   - Exported HTML has no scripts, handlers, iframes, forms, `<base>` or inline styles.
   - External links carry `rel="noopener noreferrer"` and the page sets a no-referrer
     policy.
   - CSS has only class and `#id` selectors and no `url()`, `@import` or `@font-face`.
   - Links are navigation only; nothing loads automatically from another origin.
5. **Preview isolation, tested:**
   - `window.origin === "null"`;
   - parent document, `localStorage` and `cookie` access all blocked;
   - 0 scripts;
   - the app CSP applies.

**Hostile fixture coverage** (75 archives, `ui/tests/fixtures/archives/malicious/`):

| Category | Cases |
|---|---|
| ZIP structure | path traversal, absolute, backslash and drive paths, symlink, duplicate and case-duplicate paths, prepended data, overlapping entries, CRC mismatch, encryption flag, ZIP64, unsupported method, truncated, not-a-zip, empty |
| Bombs | DEFLATE lying about its size (stopped by streaming), declared oversize, too many entries |
| Unexpected content | script file, HTML file, executable entry (mode 0755), nested ZIP file, macOS metadata, SVG file |
| Disguised content | nested ZIP named as a PNG, ELF executable as an image, shell script as an image, PNG+HTML polyglot (all with consistent manifests and checksums, so only content checks can stop them) |
| Manifest | missing, malformed JSON, `__proto__` pollution, extra field (agent key), wrong format, newer version, unknown project schema, bidi-override name, media-type mismatch |
| Integrity | checksum mismatch, size mismatch, listed file missing, unlisted file, referenced image missing, unused image |
| Project | not JSON, plus **all 30 existing malicious project fixtures** (scripts, handlers, `javascript:`/`data:` URLs, remote and tracking CSS, iframes, SVG, prototype pollution …) |

## 9. Cross-agent portability and offline operation

**Cross-agent** (Playwright and Sweettest):
- **Two installations, two agents.** Two launchers with separate state directories, so
  separate Lair keystores. Their agent keys differ, verified by a real signed ping in
  Settings.
- **B imports A's backup.** B's first export equals the digest generated independently
  in Node from the same backup. B then edits ("Edited by agent B") and saves (2 versions).
- **B fully restarts** (launcher + conductor); a fresh browser finds the content and both
  images (320 px decoded). The export after the restart equals the one before it.
- **A is unchanged** (3 saved versions).
- **At the zome level** (`tests/import.rs`):
  - every record on B's side is authored by B;
  - the same image has different (salted) entry hashes on A and B, so A's salt was not
    transferred;
  - A's chain length is unchanged;
  - A's locators are refused on B's chain (`INVALID`), and A's website hash is
    `NOT_FOUND` there;
  - only one revision is transferred, not A's history.

**Offline:** the whole portability suite ran inside `unshare --user --map-root-user --net`
(`ip -brief link`: only `lo`), with Chrome dropped back to the real uid so its sandbox
stays on.
- The first test proves the conditions: external TCP gives `ENETUNREACH` and DNS fails.
- Then, with no external network at all, it passed **11/11** (verification step 19):
  - export (editable project and website files);
  - import (same installation and a second agent);
  - preview;
  - hostile archives;
  - restart;
  - the standalone website.
- The M3 persistence suite also passed offline (13/13, step 18).
- Every browser test also aborts and fails on any non-loopback request.

## 10. Standalone website verification and deterministic export

**Standalone** (Playwright `standalone…`):
- **Isolation.** Both launchers were stopped, and their conductor and bootstrap PIDs were
  verified dead.
- **Server.** A throwaway Node HTTP server on 127.0.0.1 serves only the 5 exported files.
- **Browser.** A fresh browser context loads the site at 1280, 768 and 375 px.
- **Checked at each width:**
  - title, heading text, 48 px heading style and section padding (24 → 16 px at 375);
  - both images decoded (320 px);
  - columns side by side at 1280 and 768, stacked at 375;
  - no horizontal overflow;
  - the in-page `#contact` link navigates without a request.
- **Requests:** exactly `/index.html`, `/styles.css` and the two images. **No external
  request** (all non-loopback requests aborted and recorded: none).

**Determinism evidence:**

| Check | Result |
|---|---|
| Repeated generation (Vitest) | identical files and digest |
| Committed fixture vs fresh generation (Vitest, verify step 09) | identical bytes, digest `8df5057c…` |
| Separate Node process, cwd = `/tmp`, `TZ=Pacific/Kiritimati`, `LANG=tr_TR.UTF-8`, minimal environment | identical digest |
| Two exports through the UI (Playwright) | identical digest and **byte-identical ZIP** |
| Another installation and agent (B) vs Node generation from the same backup | identical digest |
| Before vs after a full launcher + conductor restart | identical digest |

**Remaining sources of variation (by design):**
- the language chosen;
- a new generator version;
- a future project-schema converter.

## 11. Revision performance: benchmark results (M4B)

**Method** (`scripts/m4-revision-bench.sh`, Sweettest `tests/revision_bench.rs`):
- **One conductor and one agent.** Three websites on one chain:
  - A: a ≈40 KB project with 4 images of ≈150 KB;
  - B: ≈15 KB with 2 images;
  - C: ≈5 KB with 1 image.
  The 1-revision case uses website A alone.
- **Workload.** Revisions are added mostly to A, every 10th to B, and every 100th to C.
- **Same chain, both implementations.** At each checkpoint, the **unmodified M3
  coordinator** (built from the tag) and the **M4 coordinator** are both attached to the
  same cell, and each performs, on the same chain:
  - 5 real saves of A and 5 of C;
  - 10 (M4) or 5 (M3) repetitions of every read;
  - read accounting through its instrumented twin.
- **Memory:** process peak RSS, reset per implementation.
- **Storage:** the database directory against the logical payload.
- **Quiet runs.** The final runs used a machine with nothing else running.
- **The checkpoint is the number of revisions on the chain when measuring starts.**
  Measured saves add more.

### Latency: M3 (before) → **M4 (after)**, p50 / p95 / max, same chain, same moment

| Operation | 1 rev. | 10 rev. | 40 rev. | 100 rev. | 500 rev. | 1000 rev. |
|---|---|---|---|---|---|---|
| Save (website being edited) | 78 ms / 93 ms / 93 ms → **33 ms** / 33 ms / 33 ms | 86 ms / 111 ms / 111 ms → **37 ms** / 38 ms / 38 ms | 194 ms / 202 ms / 202 ms → **38 ms** / 39 ms / 39 ms | 598 ms / 659 ms / 659 ms → **43 ms** / 44 ms / 44 ms | 9.82 s / 10.35 s / 10.35 s → **63 ms** / 64 ms / 64 ms | 37.05 s / 37.62 s / 37.62 s → **84 ms** / 88 ms / 88 ms |
| Save (least recently edited website) | 79 ms / 95 ms / 95 ms → **34 ms** / 35 ms / 35 ms | 59 ms / 67 ms / 67 ms → **25 ms** / 33 ms / 33 ms | 108 ms / 132 ms / 132 ms → **27 ms** / 62 ms / 62 ms | 266 ms / 279 ms / 279 ms → **33 ms** / 33 ms / 33 ms | 3.53 s / 3.77 s / 3.77 s → **54 ms** / 55 ms / 55 ms | 12.98 s / 14.76 s / 14.76 s → **79 ms** / 83 ms / 83 ms |
| Retrieve latest revision (A) | 23 ms / 23 ms / 23 ms → **5.5 ms** / 6.1 ms / 6.1 ms | 22 ms / 22 ms / 22 ms → **6.4 ms** / 7.8 ms / 7.8 ms | 56 ms / 61 ms / 61 ms → **7.1 ms** / 7.3 ms / 7.3 ms | 186 ms / 190 ms / 190 ms → **9.5 ms** / 11 ms / 11 ms | 4.07 s / 4.13 s / 4.13 s → **18 ms** / 20 ms / 20 ms | 13.71 s / 13.88 s / 13.88 s → **32 ms** / 34 ms / 34 ms |
| Retrieve latest revision (C) | 23 ms / 23 ms / 23 ms → **5.5 ms** / 5.6 ms / 5.6 ms | 22 ms / 22 ms / 22 ms → **5.0 ms** / 5.8 ms / 5.8 ms | 55 ms / 62 ms / 62 ms → **5.8 ms** / 6.4 ms / 6.4 ms | 190 ms / 202 ms / 202 ms → **8.1 ms** / 8.4 ms / 8.4 ms | 3.71 s / 4.12 s / 4.12 s → **19 ms** / 19 ms / 19 ms | 13.79 s / 14.08 s / 14.08 s → **32 ms** / 34 ms / 34 ms |
| List websites | 25 ms / 29 ms / 29 ms → **7.7 ms** / 14 ms / 14 ms | 26 ms / 30 ms / 30 ms → **10 ms** / 18 ms / 18 ms | 67 ms / 68 ms / 68 ms → **16 ms** / 33 ms / 33 ms | 200 ms / 215 ms / 215 ms → **56 ms** / 66 ms / 66 ms | 3.34 s / 4.14 s / 4.14 s → **380 ms** / 408 ms / 408 ms | 12.44 s / 12.48 s / 12.48 s → **819 ms** / 838 ms / 838 ms |
| Website summary (A; editor open) | 22 ms / 23 ms / 23 ms → **7.3 ms** / 7.6 ms / 7.6 ms | 22 ms / 22 ms / 22 ms → **11 ms** / 13 ms / 13 ms | 62 ms / 69 ms / 69 ms → **15 ms** / 17 ms / 17 ms | 190 ms / 214 ms / 214 ms → **54 ms** / 56 ms / 56 ms | 4.04 s / 4.18 s / 4.18 s → **370 ms** / 381 ms / 381 ms | 13.75 s / 14.05 s / 14.05 s → **816 ms** / 844 ms / 844 ms |
| Revision history (A) | 23 ms / 23 ms / 23 ms → **7.2 ms** / 7.4 ms / 7.4 ms | 22 ms / 22 ms / 22 ms → **8.9 ms** / 9.2 ms / 9.2 ms | 56 ms / 62 ms / 62 ms → **15 ms** / 16 ms / 16 ms | 196 ms / 210 ms / 210 ms → **54 ms** / 58 ms / 58 ms | 4.09 s / 4.14 s / 4.14 s → **365 ms** / 374 ms / 374 ms | 13.28 s / 14.19 s / 14.19 s → **802 ms** / 834 ms / 834 ms |
| Revision history (C) | 23 ms / 23 ms / 23 ms → **7.4 ms** / 8.0 ms / 8.0 ms | 22 ms / 22 ms / 22 ms → **8.9 ms** / 9.4 ms / 9.4 ms | 55 ms / 60 ms / 60 ms → **17 ms** / 21 ms / 21 ms | 186 ms / 199 ms / 199 ms → **53 ms** / 53 ms / 53 ms | 4.11 s / 4.15 s / 4.15 s → **366 ms** / 368 ms / 368 ms | 13.88 s / 14.26 s / 14.26 s → **808 ms** / 832 ms / 832 ms |
| Asset resolution: one image | 7.1 ms / 7.7 ms / 7.7 ms → **5.2 ms** / 5.4 ms / 5.4 ms | 7.5 ms / 7.6 ms / 7.6 ms → **5.5 ms** / 6.3 ms / 6.3 ms | 9.3 ms / 9.7 ms / 9.7 ms → **6.4 ms** / 7.3 ms / 7.3 ms | 12 ms / 25 ms / 25 ms → **8.6 ms** / 9.3 ms / 9.3 ms | 492 ms / 511 ms / 511 ms → **20 ms** / 21 ms / 21 ms | 1.00 s / 1.02 s / 1.02 s → **31 ms** / 32 ms / 32 ms |
| Open A: latest + all 4 images | 51 ms / 52 ms / 52 ms → **27 ms** / 28 ms / 28 ms | 52 ms / 53 ms / 53 ms → **28 ms** / 29 ms / 29 ms | 104 ms / 119 ms / 119 ms → **33 ms** / 34 ms / 34 ms | 272 ms / 283 ms / 283 ms → **44 ms** / 46 ms / 46 ms | 5.56 s / 5.75 s / 5.75 s → **95 ms** / 97 ms / 97 ms | 17.17 s / 18.04 s / 18.04 s → **154 ms** / 158 ms / 158 ms |
| Image upload, duplicate (dedup) | 9.6 ms / 9.9 ms / 9.9 ms → **8.1 ms** / 8.3 ms / 8.3 ms | 9.7 ms / 11 ms / 11 ms → **8.1 ms** / 8.5 ms / 8.5 ms | 11 ms / 12 ms / 12 ms → **9.1 ms** / 10 ms / 10 ms | 15 ms / 26 ms / 26 ms → **11 ms** / 12 ms / 12 ms | 479 ms / 518 ms / 518 ms → **21 ms** / 22 ms / 22 ms | 1.01 s / 1.01 s / 1.01 s → **33 ms** / 34 ms / 34 ms |

### What one operation reads from the chain (instrumented builds; full table in `.dev/logs/m4/bench-tables-final.md`)

Columns:
- **"M3 host loaded"** is what the conductor read for M3's entry queries: the whole chain
  each time, the behaviour of 0.7.1.
- **"M4"** shows its entry-loading queries (always 0), its targeted local reads (count and
  bytes), and the actions in its one metadata snapshot.

| Operation | Revisions | M3: entry queries · host loaded · returned to zome | M4: entry queries · targeted reads (bytes) · actions in snapshot |
|---|---|---|---|
| Save (website being edited) | 1 | 4 · 120 entries, 6.2 MB · 51 entries, 2.5 MB | 0 · 2 (41 KB) · 43 |
| Save (website being edited) | 100 | 4 · 536 entries, 21.3 MB · 249 entries, 9.1 MB | 0 · 3 (47 KB) · 251 |
| Save (website being edited) | 1000 | 4 · 4136 entries, 155.9 MB · 2049 entries, 76.4 MB | 0 · 3 (47 KB) · 2051 |
| Retrieve latest revision (A) | 1 | 2 · 60 entries, 3.1 MB · 24 entries, 941 KB | 0 · 2 (41 KB) · 21 |
| Retrieve latest revision (A) | 100 | 2 · 268 entries, 10.6 MB · 123 entries, 4.3 MB | 0 · 3 (47 KB) · 125 |
| Retrieve latest revision (A) | 1000 | 2 · 2068 entries, 77.9 MB · 1023 entries, 37.9 MB | 0 · 3 (47 KB) · 1025 |
| List websites | 1 | 2 · 60 entries, 3.1 MB · 24 entries, 941 KB | 0 · 12 (449 KB) · 21 |
| List websites | 100 | 2 · 268 entries, 10.6 MB · 125 entries, 4.3 MB | 0 · 113 (4.0 MB) · 125 |
| List websites | 1000 | 2 · 2068 entries, 77.9 MB · 1025 entries, 37.9 MB | 0 · 1013 (37.6 MB) · 1025 |
| Revision history (A) | 1 | 2 · 60 entries, 3.1 MB · 24 entries, 941 KB | 0 · 12 (449 KB) · 21 |
| Revision history (A) | 100 | 2 · 268 entries, 10.6 MB · 123 entries, 4.3 MB | 0 · 111 (4.0 MB) · 125 |
| Revision history (A) | 1000 | 2 · 2068 entries, 77.9 MB · 1023 entries, 37.9 MB | 0 · 1011 (37.6 MB) · 1025 |
| Asset resolution: one image | 1 | 1 · 30 entries, 1.5 MB · 1 entries, 150 KB | 0 · 1 (150 KB) · 21 |
| Asset resolution: one image | 100 | 1 · 134 entries, 5.3 MB · 1 entries, 150 KB | 0 · 1 (150 KB) · 125 |
| Asset resolution: one image | 1000 | 1 · 1034 entries, 39.0 MB · 1 entries, 150 KB | 0 · 1 (150 KB) · 1025 |
| Image upload, duplicate (dedup) | 1 | 1 · 32 entries, 1.6 MB · 1 entries, 0 KB | 0 · 1 (0 KB) · 23 |
| Image upload, duplicate (dedup) | 100 | 1 · 136 entries, 5.4 MB · 1 entries, 0 KB | 0 · 1 (0 KB) · 127 |
| Image upload, duplicate (dedup) | 1000 | 1 · 1036 entries, 39.0 MB · 1 entries, 0 KB | 0 · 1 (0 KB) · 1027 |

### Memory (process peak RSS, conductor included, during each implementation's measured operations) and storage

| Revisions | M3 peak RSS | M4 peak RSS | DB on disk (delta) | Logical payload | Ratio |
|---|---|---|---|---|---|
| 1 | 681 MB | 668 MB | 130.4 MB | 1.6 MB | 81.18× |
| 10 | 712 MB | 700 MB | 133.2 MB | 1.9 MB | 69.70× |
| 40 | 756 MB | 729 MB | 134.8 MB | 3.0 MB | 44.32× |
| 100 | 783 MB | 723 MB | 138.3 MB | 5.3 MB | 26.11× |
| 500 | 918 MB | 709 MB | 125.7 MB | 20.0 MB | 6.29× |
| 1000 | 1074 MB | 783 MB | 141.5 MB | 38.5 MB | 3.68× |


**Interpretation.** 
- **Saves, opening, latest revision and images** no longer depend on stored image bytes
  or on other websites' history.
  - What remains grows slowly with chain length: the per-call actions-only snapshot,
    ≈0.3 KB per action, about 2,050 actions at 1,000 revisions.
  - Save p50: 33 → 84 ms from 1 to 1,000 revisions. **Target met: 84 ms ≪ 500 ms at
    1,000.**
  - The least recently edited website (C) saves just as fast (79 ms). Its window holds
    the revisions after its own expected parent, and each is read once.
- **Listing websites, a website summary and history read every revision of the
  website(s) concerned, once each.**
  - At 1,000 revisions: 1,013 targeted reads, 37.6 MB. They grow **linearly**: 56 ms at
    100, 380 ms at 500, 819 ms at 1,000.
  - The editor no longer needs the summary to open a saved website (§4).
- **A super-linear cost found and fixed in M4.** The first M4 version kept each
  revision's JSON in WASM memory while listing: 5.49 s at 1,000 revisions (first final
  run, kept as `bench-v1-*`). Dropping the JSON once it is measured gives 819 ms.
- **M3's saves are slower for the website being edited (A) than for C at the same chain
  size** (37 s vs 13 s at 1,000). A's revisions reference 4 images, which M3 re-verified by
  loading the whole chain again.
- **Memory:** M3's peak grew with history (681 → 1,074 MB process RSS, conductor
  included); M4 stayed flat (668–783 MB).

**Verification that targeted reads eliminate unnecessary loading:**
- **In the benchmark:** for every measured M4 operation at every checkpoint, the
  instrumented build reports **0 entry-loading queries** and **0 whole-chain entries
  loaded by the host**. The benchmark *asserts* this (`BENCH_EXPECT_TARGETED=1`).
- **Content is still what decides:** website membership is read from content (Sweettest
  `lookup.rs`, interleaved websites).

**Storage growth.** Unchanged by M4: the same entries are written, so each save still adds one action and
one full copy of the project JSON, and each image is stored once.
- **The on-disk numbers in the memory table are not reliable growth figures in this
  harness.**
  - The baseline includes the compiled-WASM cache of four coordinators (≈130 MB).
  - SQLite checkpoints its WAL in bursts and never shrinks it. That is why 500 revisions
    show less than 100.
  - The databases cannot be opened with the system SQLite to count used pages (SQLCipher).
- **Reliable figure:** the end-to-end M3 measurement still applies, about 1.8× the logical
  payload as an upper bound. The logical payload committed here was 38.5 MB at 1,000
  revisions.

**Earlier sequential baseline run (kept for transparency).**
- **What it was.** My first baseline ran M3 alone and built its own chain. It reached 500
  revisions after 25 minutes; at 500, a save was ≈10 s at the median.
- **Why I stopped it.** Each save kept growing, so reaching 1,000 would have taken hours.
- **What replaced it.** The side-by-side method above.
- **Contamination.** A low-priority Playwright run overlapped its 500-revision
  measurement window. Its numbers are not used in the tables
  (`.dev/logs/m4/bench-baseline-sequential-stopped-after-500.json`).

**Extrapolation (not measured).** From the measured linear trends:
- at 5,000 revisions of these sizes, saves would take ≈ 0.25–0.35 s;
- listing websites or a 5,000-revision history would take ≈ 4 s.
A private index entry read with targeted gets would bring listing to roughly 5,000 small
reads. It is deferred (§12) and needs your approval.

## 12. DNA changes and migration
- **None.** The DNA hash is `uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I`
  before and after (`verify-m4.sh` steps 02 and 23, and after every coordinator build).
  Existing data directories need no transition.
- **The index-entry alternative is deferred** (ADR 0013). The reasons:
  1. With 0.7.1's query behaviour an index only helps when read by targeted gets, so most
     of its benefit is already delivered without it.
  2. It would need a DNA change plus a transition. The verified backup moves the **latest
     content only**, not signed history or identities, so it would not be a full
     migration.
  3. A new integrity entry type needs your approval.
- **A tested content-transition path exists:** export → import into another
  installation and agent, with content and images intact across a restart. It is not a
  full migration.

## 13. Test commands and actual results

Final run: `nix develop -c bash scripts/verify-m4.sh` (logs: `.dev/logs/verify-m4/`).

**All 27 steps exited 0.** Total ≈ 9.3 min of steps.

| Step | Exit | Wall | Peak RSS | Result |
|---|---|---|---|---|
| 01-build-happ | 0 | 1 s | 134 MB | built |
| 02-dna-hash-unchanged | 0 | 0 s | 18 MB | `uhC0k1Png…DB67I` = M3 hash (asserted) |
| 03-dna-reproducible | 0 | 17 s | 455 MB | REPRODUCIBLE: clean `git archive` rebuild at another path → identical hash |
| 04-sweettest | 0 | 230 s | 4529 MB | **36 passed**: persistence 16, import 3, lookup 4, ping 4, integrity 9; 0 failed |
| 05-typecheck | 0 | 3 s | 535 MB | scripts + shared + ui (strict): 0 errors |
| 06-cargo-fmt | 0 | 1 s | 41 MB | clean |
| 07-clippy-wasm | 0 | 0 s | 134 MB | **0 warnings** |
| 08-unit-vitest | 0 | 1 s | 197 MB | **405 passed** in 12 files |
| 09-fixtures-stable | 0 | 0 s | 95 MB | regenerated fixtures byte-identical to the committed ones (no git changes) |
| 10-ui-build | 0 | 3 s | 527 MB | built |
| 11-e2e-playwright-host | 0 | 66 s | 478 MB | **56 passed**, 2 skipped (offline-only checks), 0 failed, 0 flaky (editor 24, launcher 10, persistence 12+1, portability 10+1) |
| 12-contract-real-adapter | 0 | 6 s | 462 MB | **7 passed** |
| 13-smoke-host-1 | 0 | 5 s | 456 MB | 17/17 checks + 1 known UDP WARN (F6); no secret in logs |
| 13-smoke-host-2 | 0 | 6 s | 461 MB | 17/17 checks + 1 known UDP WARN (F6); no secret in logs |
| 13-smoke-host-3 | 0 | 5 s | 447 MB | 17/17 checks + 1 known UDP WARN (F6); no secret in logs |
| 14-smoke-netns-1 | 0 | 6 s | 459 MB | 17/17 checks + 1 known UDP WARN (F6); no secret in logs |
| 14-smoke-netns-2 | 0 | 8 s | 477 MB | 17/17 checks + 1 known UDP WARN (F6); no secret in logs |
| 14-smoke-netns-3 | 0 | 7 s | 478 MB | 17/17 checks + 1 known UDP WARN (F6); no secret in logs |
| 15-auth-regression-host | 0 | 40 s | 280 MB | 10/10 cycles, 30/30 explicit rejections, 0 timeouts |
| 16-auth-regression-netns | 0 | 40 s | 280 MB | 10/10 cycles, 30/30 explicit rejections, 0 timeouts |
| 17-e2e-launcher-netns | 0 | 15 s | 466 MB | **10/10** |
| 18-e2e-persistence-offline | 0 | 46 s | 481 MB | **13/13**; only `lo`; "external TCP → ENETUNREACH; DNS lookup failed" |
| 19-e2e-portability-offline | 0 | 22 s | 496 MB | **11/11**; only `lo`; offline check passed; standalone served 5 files with no external request |
| 20-perf-m3 | 0 | 28 s | 439 MB | M3 perf script against the M4 coordinator (40 saves): completed |
| 21-npm-audit | 0 | 1 s | 101 MB | 0 vulnerabilities |
| 22-cargo-audit-offline | 0 | 0 s | 48 MB | the same 11 advisories as M3 (assessed in §15) + 8 warnings; local DB 12 Nov 2026, no fetch |
| 23-dna-hash-final | 0 | 0 s | 18 MB | unchanged at the end (asserted) |


**Test inventory:**

| Suite | Tests | New in M4 |
|---|---|---|
| Sweettest `persistence.rs` (M3) | 16 | — (unchanged, run against the new coordinator) |
| Sweettest `import.rs` | 3 | all |
| Sweettest `lookup.rs` | 4 | all |
| Sweettest `ping.rs` (M1) | 4 | — |
| Integrity unit tests | 9 | — |
| Sweettest `revision_bench.rs` | 1 (ignored; benchmark) | new |
| Vitest | 405 in 12 files | +163: ZIP layer, backup build/read + 75 hostile archives, static export, determinism, preview reversal |
| Playwright `editor` (M2) | 24 | 1 test updated (below) |
| Playwright `launcher` (M2) | 10 | — |
| Playwright `persistence` (M3) | 13 | — |
| Playwright `portability` | 11 (10 host + 1 offline-only) | all |
| Contract vs real adapters | 7 | — |
| M1 smoke | 17 checks ×6 | — |

**Intentional test changes:**
- **`repository-contract.test.ts`.** The "exporter … reports UNSUPPORTED" assertion was
  removed because the exporter now exists. The "releases report UNSUPPORTED" assertion is
  kept.
- **`editor.spec.ts`, canvas-width note.** The old note said "responsive layouts have not
  been tested", which is no longer true. The test now checks the new note, and
  additionally that columns really stack at 375 px in the canvas.

**Failures during development** (all fixed; the final run is clean):
- *Real defects:*
  - hidden interior data tolerated by the ZIP reader;
  - the toolbar overflowed at 1440 px;
  - an unhelpful message when a website ZIP was imported;
  - an hdk 0.7.1 API mismatch (`Action` has no `Create` variant; I used `action_type()`);
  - two clippy doc-list warnings (clippy back to 0).
- *Test-only mistakes:*
  - a fixture that exercised the wrong layer;
  - `aria-disabled` buttons are treated as disabled by Playwright (I used the keyboard,
    as a person would);
  - a helper that assumed the dashboard navigation on the Welcome screen;
  - the screenshot script assumed the export dialog's default format.

## 14. Resource usage and host safety

| Activity | Wall time | Peak memory |
|---|---|---|
| Final verification (27 steps) | ≈ 9.3 min of steps | Sweettest 4.53 GB; every other step ≤ 0.54 GB |
| System memory available during verification (111 samples, every 5 s) | | min 19.6 GB, max 24.3 GB (of 30.5 GB) |
| Final benchmark, 100 → 1,000 revisions (both implementations) | 24 min 15 s | 1.31 GB (test process, conductor included) |
| Release build of the conductor crate for the benchmark (first time) | 6 min 14 s | — |

**Disk:**
- `target/`: 16 GB (9.1 GB in M3). The increase is the release-profile conductor build used
  by the benchmark (+6 GB) and the instrumented coordinator builds.
- `.dev/`: 3.6 GB in total, including:
  - `.dev/m3-baseline-target`: 526 MB (M3 coordinator builds for the benchmark);
  - `.dev/m3-baseline`: 5.7 MB (worktree source);
  - the test-run data below.
- `node_modules`: 150 MB (unchanged).
- Project drive: 642 GB free. Root/Nix store: 57 GB free.
- No new Nix store paths, and no npm or crate downloads.

**Host safety:**
- **Processes:** only project-owned processes were started and stopped. My sequential
  baseline benchmark (pid 367433) was the only process I stopped deliberately, and it
  was my own.
- **System:** no sudo, no system configuration change, no AppArmor or sandbox change, no
  global Nix GC.
- **Other services:** no other conductor, Caddy, bootstrap or relay was touched.
- **Downloads recovery copy:** untouched (read-only listing only).
- **Network:** no external network use (offline advisory scan; no downloads; every
  browser test aborts and fails on non-loopback requests).
- **Git worktree.** A worktree of tag `m3-private-persistence` was created at
  `.dev/m3-baseline` (git-ignored) to build the M3 baseline coordinator for the
  benchmark. It holds only source and the 19-line instrumentation patch
  (`scripts/m4-baseline-instrumentation.patch`); nothing is committed from it.

**Cleanup (approved):**
- **The script was inspected** and every resolved path was verified: all inside
  `.dev/{r,t}/*/c`, no symlinks, no processes using them, no `.dev/dna-*` directory and
  no developer websites.
- **The scope differed from the report:** 65 directories / 4,221 MB, because my
  pre-merge verification had created 20 more. Per your instruction, I deleted only the
  approved **45 (3,012.5 MB)**, by explicit list rather than through the script.
- **Preserved first:** the conductor logs and configs of those 45
  (`.dev/logs/cleanup-m4/`, 332 KB), plus a full inventory of their files.
- **Disk:** 2.9 GB freed.
- **Awaiting your approval:** the 20 newer directories (1,209 MB), and the further
  disposable directories created by M4 test runs (§16).

## 15. Security advisory assessment

**Full document:** [`security/advisory-assessment.md`](../security/advisory-assessment.md).

**Sources.** The conductor's dependency versions were verified **independently of our
`Cargo.lock`**, from two sources:
- its Nix derivation's source `Cargo.lock` (tag holochain-0.7.1);
- 243 crate paths embedded in the binary.

**The 11 advisories:**

| Advisory | Crate | In the conductor binary? | Reachability | Status |
|---|---|---|---|---|
| RUSTSEC-2026-0459 (CVE-2026-119375) | libsqlite3-sys 0.35 (SQLCipher on SQLite 3.46.1) | **yes** | local only: a tampered database plus `-wal` file in our data directory | real, low; never import databases (our format has none) |
| RUSTSEC-2026-0185, -0338, -0339, -0340, -0342 | quinn-proto 0.11.14 | **no linked code**: pinned in `holochain_p2p` only to hold Windows resolution | none | scanner findings |
| RUSTSEC-2026-0344 | ruzstd 0.8.3 | not detected | would need reading attacker-compressed objects | scanner finding (medium certainty) |
| RUSTSEC-2026-0367, -0368, -0369, -0429 | zip 8.6.0 | **no**: a Windows-only dependency | none on Linux | scanner findings |

**The related issue in the binary** (source-level similarity, **not a confirmed
exploit**):
- `noq-proto` 1.2.0 (iroh's QUIC) contains the patterns of RUSTSEC-2026-0185, -0342 and
  -0339, all remote memory exhaustion.
- They are fixed in `noq-proto` 1.4/1.5.
- They are reachable by any host that completes a QUIC handshake, because UDP binds all
  interfaces (S3).

**No 0.8 prerelease was considered and no dependency was changed.**

**Recommendations:**
- **Now:** isolated development only (the namespace is preferred; otherwise a host
  firewall for inbound UDP).
- **Before any real network:** require a conductor resolving `noq-proto` ≥ 1.5 and rusqlite
  ≥ 0.41. Our own Sweettest build already links holochain 0.7.1 with those QUIC versions,
  and the full suite passes. That suggests a 0.7.x rebuild is compatible, but it needs
  your approval.
- **Upstream:** a draft report is prepared and **not submitted**:
  `upstream-drafts/05-noq-proto-in-holochain-0.7.1.md`.

## 16. Documentation and dependency changes

**New documents:**
- formats: `formats/project-backup.md`, `formats/static-website.md`;
- security: `security/import-security.md`, `security/advisory-assessment.md`;
- ADRs: 0012 (formats), 0013 (revision lookup);
- upstream draft 05;
- the verbatim M4 authorisation in `docs/plan/`;
- this report and 16 screenshots.

**Updated documents:**
- README, CLAUDE.md (portability invariants), DECISIONS.md (§A1);
- architecture (§7), schema (lookup strategy, formats);
- `security/private-data.md` (AssetSalt, `restored_from` and `op_id`; exports);
- `security/known-limitations.md` (S17/S18 revised; S19–S22);
- `database-transition.md` (no DNA change);
- the dependency inventory.

**Dependencies:**
- **npm:** none.
- **Rust:** no new crate or version. One new dev-dependency edge (`serde_json`, already
  pinned). Coordinator feature `io-stats` (benchmark-only).
- `npm audit`: 0 vulnerabilities.

**Disposable data created by M4 test runs** (not deleted): disposable test-conductor directories under `.dev/{r,t}/*/c` with synthetic keys and
data only:
- 20 from the M4 pre-merge verification (1,209 MB);
- 32 created by later M4 test and verification runs (2,072 MB).
They await your approval.

## 17. Git commits (branch `milestone-4-portability`, local only)

| Commit | Summary |
|---|---|
| `bb9351e` | Portable formats: strict ZIP, editable backup (.openweb), static exporter, hostile-archive fixtures |
| `e7a7b0e` | Coordinator: targeted own-chain reads (no whole-chain entry loads); import, lookup and benchmark Sweettests |
| `14e1700` | UI: import project, export dialog (editable project / website files), sandboxed preview; Playwright portability suite |
| `9418a19` | Tests: canvas-width note test updated for M4 (intentional: responsive layouts now exist); asserts columns stack at 375 px |
| `7ec36f0` | Benchmark: M3 and M4 coordinators side by side on one chain (+ get_site); editor opens saved websites without the history-length summary call |
| `fede691` | Coordinator: listings keep metadata only (drop each revision's project JSON once measured) |
| `be2f709` | Benchmark script: rebuild the M3 instrumented twin every run from the current io.rs |
| (this commit) | Docs: M4 report, formats, ADRs 0012–0013, import security, advisory assessment, private data, schema, architecture, inventory, README, CLAUDE.md, DECISIONS.md |


- **No commit changes the DNA hash.**
- **Commit-message gap.** `9418a19` also contains the first versions of the CLAUDE.md,
  DECISIONS.md and `security/private-data.md` updates. A `git commit -am` swept them in,
  and its message mentions only the test change. History was left as is, not rewritten.

## 18. Known limitations
- **Backups hold one revision**, not the signed history. Importing never restores an
  identity (open decision).
- **Listing websites and history still read every revision** of the websites concerned,
  so the cost grows with history (§11). The index entry is deferred.
- **Every zome call still loads all chain actions** (metadata only); this is linear and
  cheap at 1,000 revisions.
- **Abandoned imports leave unreferenced private image entries.** They are bounded,
  reused on retry, and not deletable.
- **`op_id` reuse is detected within the save window only** (S22).
- **Exported HTML sets no CSP** (host headers are M6). The export is a single page.
  Responsive rules cover the built-in layout only; widths a person sets explicitly can
  overflow on phones.
- **Prototype size limits:**
  - static export: 5 MiB;
  - backup: 32 MiB of content / 33 MiB file;
  - images: 1 MiB;
  - project: 256 KiB.
  Larger output is refused, never degraded.
- **Language** is set per export (default `en`) and not saved with the project.
- **Image placeholders** (image elements with no picture) are left out of website files.
  The dialog says so.
- **Test coverage limits:** only Chromium was tested, and there has been no screen-reader
  audit.
- **Carried over from M3:** single launcher session; no encryption at rest; public
  activity metadata.
- **Conductor advisories:** §15. The UDP wildcard bind (S3) is unchanged.

## 19. Outstanding owner decisions
1. **Test-data cleanup:** approve removal of the 20 directories created by the M4
   pre-merge verification (1,209 MB) and the further disposable M4 test-run directories
   (§16).
2. **Downloads recovery copy:** keep or delete (unchanged).
3. **Conductor upgrade path:** authorise a compatibility review of a 0.7.x conductor with
   `noq-proto` ≥ 1.5 / rusqlite ≥ 0.41, or wait for upstream. Also decide whether to send
   upstream draft 05.
4. **Revision index entry:** approve a new private integrity entry type (DNA change)
   later, if the listing cost in §11 matters, together with a history-preserving
   migration design.
5. **Merge:** merge `milestone-4-portability` into `main` (local) after your review.
6. **Formats:** the `.openweb` extension and names are reversible engineering choices.
   Confirm, or rename before external users.
7. **Still open:** audience (D01), licence (D07, including CAL-1.0), governance (D09),
   packaging/OS, identity recovery, collaboration, encryption at rest.

## 20. Recommended Milestone 5 plan: signed public releases
1. **Public integrity types:**
   - `PublishedSite` (public identity created at first publish);
   - `Release` with the SHA-256 manifest digest from §10, the previous-release link and
     the schema version;
   - author = site author, immutable, plus validation of links.
   This is a DNA change: design first (ADR), then a separate commit, and a transition
   using the M4 backup for latest content, stated honestly.
2. **Publish flow.**
   - Review what becomes public: the digest and an optional display name; no private
     project data.
   - Explicit signing.
   - Distinct states: saved / exported / release committed locally / observed by a peer /
     hosted.
   - Retry of an identical release; competing heads surfaced.
3. **A second agent observes the release** on an isolated network, with bounded polling.
   That agent cannot read drafts (extend the two-agent Sweettest).
4. **Verification tooling:** recompute the manifest digest from website files and compare
   it with a release.
5. **Prerequisite:** the conductor upgrade decision (§19.3) before any multi-machine test.
6. **Optional:** the revision index entry, if listing cost matters, designed together
   with a migration that preserves history.
