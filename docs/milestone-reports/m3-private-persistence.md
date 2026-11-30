# Milestone 3 report: private Holochain persistence and local-first operation

- **Date:** 30 November 2026
- **Status:** all 21 acceptance criteria met (§2). Awaiting owner review. **Milestone 4 has not been started.**
- **Checkout:** `/mnt/holochain/openweb-studio`, branch `milestone-3-private-persistence`
  (local only; not merged into `main`; nothing pushed).
- **Host:** Ubuntu 26.04.1 x86_64, 12 cores, 30 GiB RAM, Nix 2.25.4, Google Chrome 153 (system).

## 1. Executive summary

**Websites are now really saved.** OpenWeb Studio stores websites, their full revision
history and their images as **private entries on the owner's own Holochain source chain**.
The browser and the dev launcher keep nothing persistent of their own. A user can:
- create a website, edit it, add their own images and save it (button or Ctrl+S);
- close it and reopen it from the dashboard;
- restart the launcher and conductor and find everything intact;
- view earlier versions and restore one (as a new version; nothing is deleted).

All of this works with **no external network** (proven in a network namespace).

How it is built:
- **DNA change.** Four private, immutable entry types: `SiteDraft`, `DraftRevision`,
  `AssetBlob`, plus a small `AssetSalt`. DNA hash `uhC0kY3Z…Zg1j` →
  **`uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I`**, reproducible from a clean
  rebuild at another path.
- **Validation where it can actually run.**
  - *Found in the 0.7.1 sources:* Holochain validates private **content** only on the
    author's node; remote validators see only the action. The schema doc states which
    rule runs where.
  - *Tested:* every content rule holds against **forged commits** that bypass the
    coordinator, using a test-only coordinator that does not change the DNA hash.
- **No silent overwrites.** A save checks the expected parent and commits in **one** zome
  call with `Strict` chain-top ordering. Holochain itself rejects the commit if anything
  else was written in between.
  - **8** racing zome calls → **1** commit.
  - **4** racing API saves → 1 OK and 3 `STALE_REVISION`.
  - Operation ids make retries idempotent. An ambiguous result is reconciled (the same
    request is re-sent first) before newer edits are saved.
- **Privacy.**
  - A second agent on the same isolated network first **proved** connectivity by
    retrieving the first agent's action metadata.
  - It could not read site content, project JSON, revisions or image bytes, either by
    direct `get` or through the application API.
- **Database transition.** The launcher binds each data directory to one DNA. Older data
  is refused, never reset, and stays byte-identical (tested).

**Findings worth your attention** (§11):
1. **An image check bug found by testing.** The first image validator (header-only) accepted a **truncated PNG**
   and a **PNG with HTML appended**. It now verifies the complete container structure in
   the zome, the launcher and the browser.
2. **A concurrency error-mapping bug found by testing.** The concurrency test found that Holochain's `HeadMoved` error reached the launcher as
   `INTERNAL` (I had matched the Rust variant name, not its display text). Integrity
   held: exactly one save committed. Losing saves are now correctly retried and reported as
   stale.
3. **First Rust advisory scan** (offline, local RustSec DB). **No** vulnerable crate in
   the DNA's WASM. 11 advisories in the Holochain conductor's own dependency graph
   (`quinn-proto` DoS, SQLite CVE, `zip`, `ruzstd`). These are likely present in the
   pinned conductor binary too: an upstream matter, pre-existing, and low exposure in
   our loopback-only dev setup.
4. **Single session.** The dev launcher still allows one browser session at a time. "Two
   windows" works through take-over plus **reconnect in place**: pasting a new launch link
   keeps unsaved edits. True concurrency is tested at the API and zome levels.

## 2. Acceptance criteria

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | All relevant previous regression tests pass | ✅ | Sweettest M1 4/4; M2 Playwright editor/app/security 24/24, launcher 10/10 (host) + 10/10 (namespace); smoke 17/17 ×6; auth regression host + namespace; Vitest M2 suites (§13) |
| 2 | New DNA builds reproducibly | ✅ | `check-dna-reproducible.sh`: `git archive HEAD` rebuilt at another path with a separate target dir → identical hash (§6) |
| 3 | Database transition documented and non-destructive | ✅ | [`database-transition.md`](../database-transition.md); `transition.spec.ts` 3/3: other-DNA and M2-style directories refused, byte-identical |
| 4 | Create and save a real website | ✅ | Sweettest `create_*`/`save_*`; Playwright "create, edit, insert an image, save…"; screenshots 03–05 |
| 5 | Dashboard retrieves saved websites from Holochain | ✅ | `list_sites` queries the owner's chain; Playwright dashboard cards; screenshot 07 |
| 6 | Content survives editor reloads | ✅ | Close → dashboard → reopen (Playwright); fresh browser context after restart |
| 7 | Content survives conductor restarts | ✅ | Sweettest `…survive_conductor_restart`; Playwright "full restart…" and "conductor unavailable…"; perf restart check (byte-identical image) |
| 8 | Local images persisted and restored | ✅ | PNG/JPEG/WebP/GIF stored as private `AssetBlob`s; rendered and decoded after reopen and restart (Playwright) |
| 9 | Identical assets deduplicated | ✅ | Sweettest (no chain growth on repeat puts); Playwright ("already stored"); perf (5 of 5 duplicates, §10) |
| 10 | Revision history available | ✅ | `list_revisions` / `load_revision`; History dialog (inspect); screenshots 08–09 |
| 11 | Restoring preserves history | ✅ | Restore adds a revision (`parent` = latest, `restored_from`); 3 revisions after restore (Sweettest, Playwright, contract) |
| 12 | Invalid and oversized data rejected | ✅ | Forged-commit integrity tests; 256 KiB boundary (exactly-at-limit accepted, +1 rejected); 1 MiB assets; 30 malicious projects through the API (Playwright) and launcher validator (Vitest); hostile images |
| 13 | Stale and concurrent saves cannot silently overwrite | ✅ | 8-way zome race → 1 commit; 4-way API race → 1 OK + 3 STALE; two-window UI flow (stale notice, explicit choice, both versions in history) |
| 14 | Another agent cannot retrieve private content | ✅ | Two-agent Sweettest with connectivity proof (§8) |
| 15 | No external internet needed | ✅ | Persistence suite 10/10 inside `unshare --net` (only `lo`); first test proves external TCP → `ENETUNREACH` and DNS fails (§9) |
| 16 | Failed saves preserve unsaved changes | ✅ | Conductor killed mid-session: honest error, edits kept, reconnect, save succeeds (Playwright); SaveController tests |
| 17 | No signing credentials or raw conductor errors reach the browser | ✅ | Launcher architecture unchanged (ADR 0007); error mapping tests; API test asserts no raw text (`Guest`, `HeadMoved`, hashes…) in errors; smoke "error boundary strips capability secret" ×6 |
| 18 | Network-isolation protections remain effective | ✅ | Smoke (loopback TCP, project-owned bootstrap), namespace runs, Playwright fails on any non-loopback request in every suite |
| 19 | Automated tests evidence the behaviour | ✅ | §13 |
| 20 | Documentation and dependency inventories updated | ✅ | §16 |
| 21 | Existing unrelated projects unaffected | ✅ | §15: project-owned processes only; Downloads recovery copy untouched; no system changes |

## 3. Reconciliation with the Milestone 2 plan (§16 of the M2 report)

| M2 plan item | This authorisation | What was done |
|---|---|---|
| SiteDraft, DraftRevision (+ AssetBlob "decision point") | AssetBlob **required** | All three, plus `AssetSalt` (see the next row) |
| — | (not specified) | **`AssetSalt`, a fourth private type.** Every action publishes its entry hash. Without a salt, anyone holding a known image could confirm that an owner stores it. Reversible until external peers exist (ADR 0010) |
| "Same-author checks … via `must_get_action`" | Ownership from authorship; no cross-project refs | Done, plus same-site parent/`restored_from` checks via the author's own private entry (verified that this works inline) |
| `save_revision(expected_parent)` with STALE | Use source-chain transaction semantics, not just a latest query | Strict chain-top ordering makes check+commit atomic (verified in source and by races); plus op-id idempotency and reconciliation |
| Start with a fresh dev conductor, `.dev/launcher` **deleted** | Preserve existing data; new isolated directory; no destructive reset | **Not deleted.** A per-DNA data directory, DNA binding, refusal of mismatches. (`.dev/launcher` did not exist at the start; §7) |
| Launcher re-validates with the same validator | Validate on both sides | Done: Node imports `ui/src/project` directly, plus the shared image sniffer |
| Temporary workspaces kept, explicit conversion | New unsaved workspace clearly distinguished | Kept as "Temporary · not saved". The first Save converts in place |

**Architectural blockers:** none. Two constraints shaped the design, and both are now
documented:
- private content can be validated only by its author;
- the launcher allows a single session.

## 4. Implemented features
- **Dashboard:**
  - saved websites listed from the owner's source chain (name, last saved, version count,
    Open);
  - loading, empty, error-with-retry and not-connected states;
  - a separate "Not saved yet" section;
  - deletion omitted, with a note that removing a website would not erase its history.
- **Create website:** opens a temporary workspace with a pre-chosen UUID. The first save
  creates the private website and its first revision in **one atomic commit**, then the
  editor's address changes to `/sites/<id>` without remounting (undo history kept).
- **Save:**
  - Save button and Ctrl/Cmd+S (also inside the canvas);
  - "Saved to your local Holochain at HH:MM:SS" only after confirmation;
  - "No changes to save" (no redundant revision);
  - renames recorded in the next revision.
- **Unsaved changes:** status bar; leave dialog (Stay / Leave without saving / Save and
  leave); `beforeunload` warning; dirty means a difference from the last **confirmed**
  save (undoing back clears it).
- **Save problems** (the editor keeps the content in every case):
  - **stale** → "Save mine as the newest version" or "Discard mine and load the latest";
  - **not confirmed** → "Check and save again" (re-sends the same operation);
  - **failed** → "Try again" or "Reconnect".
- **Reconnect in place:** paste a new launch link without reloading, after a session ends
  or after a full launcher and conductor restart.
- **Images:**
  - choose, replace or remove on an Image element;
  - PNG/JPEG/WebP/GIF up to 1 MiB;
  - the type comes from the bytes, the header limits are checked before decoding, and a
    real browser decode is required;
  - SHA-256 in the browser, launcher and zome;
  - deduplicated per owner; project JSON stores only the digest;
  - the canvas shows verified `blob:` URLs.
- **History:**
  - list of versions (time, name, size, images, "restored from…", Current);
  - **Inspect** shows a text outline and the image count;
  - **Restore** saves a new version (warns about unsaved changes).
- **Settings:** the persistence location, an accurate privacy statement (peers see
  activity; not encrypted on disk), the DNA hash and the permitted functions.
- **Kept from M2:** all nine components, styling, undo/redo, keyboard paths, preview
  widths, the validation boundary and CSP. Export and Publish stay disabled and labelled
  (M4/M5).

## 5. Persistence architecture

See [`architecture.md` §6](../architecture.md) (diagram), [ADR 0010](../adr/0010-private-persistence-schema.md) and
[ADR 0011](../adr/0011-save-concurrency-and-persistence-boundary.md).

```
Editor ─► validateProject ─► SaveController ─► ProjectRepository/AssetRepository (holochain.ts)
   ─► launcher (exact-shape checks, same validator + image sniffer, SHA-256, body limits)
   ─► one allowlisted zome fn ─► coordinator (own-chain queries; replay → stale → unchanged
   → asset binding → commit, Strict ordering) ─► integrity (author: content rules;
   everyone: create-only, private, immutable) ─► owner's source chain (authoritative)
```

## 6. Final entry schemas and DNA hashes

| | |
|---|---|
| Previous DNA hash (M1–M2) | `uhC0kY3ZpukXrCdIlgRHAq_IY71zpXWU43sM4r5L-Qc-ohnh7Zg1j` |
| **New DNA hash (M3)** | **`uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I`** |
| Reproducibility | clean `git archive HEAD` rebuild at `.dev/repro/<id>/a-different-checkout-path` with its own `CARGO_TARGET_DIR` → identical hash |
| DNA-changing commit | `7476c70` "Integrity: … [DNA HASH CHANGE]" (separate from coordinator/UI/test commits) |

| Type | Visibility | Fields |
|---|---|---|
| `SiteDraft` | private | `schema_version: u16`, `site_id: String` (UUID v4), `name: String` |
| `DraftRevision` | private | `schema_version`, `site: ActionHash`, `parent: Option<ActionHash>`, `name`, `project_json: String`, `assets: Vec<{sha256: [u8;32], blob: ActionHash}>`, `restored_from: Option<ActionHash>`, `op_id: String` |
| `AssetBlob` | private | `schema_version`, `sha256: [u8;32]`, `mime`, `width: u32`, `height: u32`, `salt: [u8;32]`, `data: bytes` |
| `AssetSalt` | private | `schema_version`, `salt: [u8;32]` |

Validation rules, the author-versus-remote split, coordinator responsibilities and
migration notes: [`schema.md`](../schema.md) §2–§6.

## 7. Database transition
- **Default data directory.** It is now `.dev/dna-<DNA hash prefix>/`, for example
  `.dev/dna-1Png_QbXJTmE/`. `state.json` records the DNA.
- **Mismatches are refused, not reset.** A directory recorded for the old DNA, or an
  M2-style directory with conductor data but no recorded DNA, is refused before any
  process starts. Its files stay byte-identical (SHA-256 of every file; tested).
- **Inventory at the start.**
  - `.dev/launcher` did **not exist**, in this checkout or in the Downloads copy, and
    there is no record that it was ever created (M2's tests used `.dev/t/`).
  - `.dev/r` (1.0 MB) and `.dev/t` (420 KB) hold only M1/M2 reports and logs (conductor
    data had already been cleaned). They are kept.
  - The Downloads recovery copy (7.7 GB) is untouched.
- Nothing was deleted by any M3 code or command, except the disposable
  `.dev/repro/<id>` rebuild directory, which the check removes after it passes.

## 8. Private data findings and two-agent privacy results

**What was found in the pinned sources:**
- The holochain 0.7.1 `inline_validation` validates a private record's `CreateEntry` op
  **with content** on the author's node. That op is never transmitted.
- All other ops are privatised.
- hdi 0.8.1 flattens a content-less private record to `CreatePrivateEntry`, and treats a
  private record that carries content as an error.

**Consequences:**
- All content rules are author-side only. Remote validators can enforce create-only,
  private visibility, no updates, and deletes only of the author's own CapGrant.
- I verified by test that `must_get_entry` of the author's own private parent works
  inline. That is why the cross-project rule is enforceable at all.

**Two-agent test** (`another_agent_cannot_read_private_drafts_revisions_or_images`: two
conductors, in-process loopback rendezvous, real WASM):

| Step | Result |
|---|---|
| Connectivity proof: Bob's network `get_agent_activity(Alice)` contains Alice's SiteDraft, DraftRevision and AssetBlob action hashes | ✅ |
| Bob `get(action_hash, network)` for each | found, author = Alice, private type, **no entry content** |
| Bob `get(entry_hash)` / `get_details(entry_hash)` for each | **nothing** |
| Bob's app API (`get_site`, `list_revisions`, `load_revision`, `get_asset` with Alice's hashes) | all `NOT_FOUND`; Bob's `list_sites` is empty |
| Bob forges a revision on Alice's site (bypassing his coordinator) | rejected by integrity: "site belongs to another agent" |
| Bob saves a revision referencing Alice's image | rejected (`INVALID`) |

**Public metadata, stated plainly:**
- **Visible to peers:** author key, timestamp, sequence, entry type, entry hash and
  chain order of every save and upload. So save frequency and activity are visible.
- **Salting:** entry hashes are salted or randomised, so content cannot be confirmed by
  guessing.
- **Not claimed:** encryption at rest, secure deletion, anonymity.

Details: [`security/private-data.md`](../security/private-data.md).

## 9. Offline operation evidence

`unshare --user --map-root-user --net` gives a network namespace with **only `lo`**
(`ip -brief link`). Chrome is dropped back to the real uid in a nested user namespace, so
its **sandbox stays on**.

- Inside it, the full persistence suite ran with real launchers and conductors: **10/10**.
  The first test asserts that external TCP to 1.1.1.1:443 fails with `ENETUNREACH` and
  that DNS resolution fails.
- The tested workflow:
  1. create a website, edit, insert local images, save;
  2. close and reopen;
  3. restore a version;
  4. detect a concurrent change;
  5. kill the conductor and keep the edits;
  6. restart the launcher and conductor, reconnect and save;
  7. fresh browser, full recovery.
- External-network unavailability and conductor unavailability are distinguished in the
  UI:
  - the conductor-down message is "The local Holochain service is not running";
  - the network itself is never needed.

**Final verification run** (`verify-m3.sh`, every step inside a fresh namespace):

| Step | Result |
|---|---|
| 17: persistence + transition suites, offline | ✅ **13/13**. `ip -brief link`: `lo` only. Test output: "offline check: external TCP → ENETUNREACH; DNS lookup failed" |
| 16: M2 launcher suite | ✅ 10/10 |
| 13: M1 smoke ×3 | ✅ 17/17 each (+1 known UDP WARN, F6) |
| 15: auth regression, 10 restarts | ✅ 10/10 cycles, 30/30 explicit rejections, 0 timeouts |


## 10. Performance and storage

`scripts/m3-perf.ts` measured everything through the **same handlers the HTTP API
uses** (validation included), with a real conductor. Host: 12 cores; final run on 30
Nov 2026. Raw data: `.dev/logs/m3/perf.json`. The synthetic projects are valid
`openweb-project/1` documents of repeated sections (heading + paragraph): small 4.3 KB,
medium 60.6 KB, large 240 KB (close to the 256 KiB limit).

| Operation | Result |
|---|---|
| First launcher start (new data dir: conductor + install + grant) | 3.9 s |
| Create website (empty) | p50 13 ms, p95 125 ms |
| Create website with first revision (small / medium / large) | 26 / 39 / 140 ms |
| **Save** small, 10 saves | p50 23 ms, p95 122 ms |
| **Save** medium, 40 saves (history 1 → 41) | **p50 117 ms, p95 236 ms** |
| **Save** large, 10 saves | p50 190 ms, p95 258 ms |
| Save with unchanged content (no write; 64 revisions on the chain) | 180 ms |
| **Reopen** (load latest) small / medium / large | p50 9 / 82 / 177 ms |
| Reopen a website with a 0.9 MB image (content + image) | 226 ms |
| **Revision history** list: 11 small / 41 medium / 11 large revisions | 8 / 75 / 169 ms |
| List websites (9 websites, 64 revisions) | 188 ms |
| **Image insertion** 0.9 MB / 20 KB | 246 / 145 ms |
| Duplicate image upload (5×, deduplicated) | p50 69 ms; **5 of 5 deduplicated; 0 bytes written** |
| Image retrieval 0.9 MB | p50 36 ms |
| **Conductor restart recovery** | conductor ready in 1.5 s; first listing 289 ms; 9/9 websites; image bytes identical |

**Bottleneck (reported, not hidden).** Saving, history and listing read **every revision
entry on the owner's chain**. There is no index, by design for M3: no extra
infrastructure.
- Latency therefore grows with the total history size, not with the size of the current
  project. Medium saves go from about 60 ms early on to about 240 ms after 40 revisions.
  Listing 64 revisions takes 188 ms.
- Extrapolated (not measured): about 1,000 medium saves would put listing and saving in
  the 2–4 s range.
- Remedy: a tiny private per-save header entry (site, parent, time, size) written in the
  same commit, so that listing and stale checks read headers only. This is recommended
  for M4 (§20, item 4). It is a DNA change, so it is your call when.

**Storage growth** (append-only):
- **The cell's database.** It grew by **11.1 MB on disk for 6.11 MB of committed payload**
  (64 revisions of project JSON plus two images): **≈ 1.8× upper bound**.
- **Why only an upper bound.** The databases cannot be opened with the system SQLite to
  count used pages ("unsupported file format"). SQLite also never shrinks its WAL and
  checkpoints in bursts. The figure therefore includes reusable WAL space, and
  short-phase deltas are approximate: for example, one 10-save phase showed no growth
  because it reused WAL pages.
- **Each save** adds exactly one action plus its entry. The project JSON is stored as a
  full copy each time; there is no delta encoding.
- **Images** are stored once per owner. Duplicates write nothing.
- **The compiled-WASM cache dominates a fresh install.** All database files reach about
  92 MB, of which ≈ 78 MB is the compiled-WASM cache (`wasm.db` + WAL). It is not website
  data.
- **Nothing can be deleted** (immutable entries). Growth only stops when the data
  directory is removed.


## 11. Security findings
1. **Image structure (fixed).** Truncated and appended-payload images passed the first,
   header-only checks. All three layers now require a complete container structure
   (Sweettest, Vitest, Playwright).
2. **`HeadMoved` classification (fixed).** It was mapped to `INTERNAL`, so the launcher
   did not retry. Integrity was never at risk. Now `CONFLICT`, then a retry, then
   `STALE_REVISION`.
3. **Rust advisories** (first scan, offline DB of 12 Nov 2026).
   - WASM graph: 0 vulnerabilities, 3 unmaintained compile-time crates.
   - Conductor graph (tests, and likely the conductor binary): 11 advisories.
     Pre-existing; upstream; dev exposure is loopback-only.
     [Inventory §2.1](../dependency-inventory.md).
4. **Privacy wording (fixed before release of the screenshots).** Settings had said
   "other people cannot read your drafts". It now says what is true: peers cannot read
   content but can see activity, and data is not encrypted on disk.
5. **Kept from M2 and re-tested:** launcher guards (10/10), CSP, no browser storage,
   validator (30 malicious fixtures now also refused through the save API), error
   boundary (a real capability secret is stripped from a real conductor error in every
   smoke run).
6. **New launcher surface:** exactly 9 typed endpoints (each tested for malformed input
   that never reaches the zome), per-path body limits (413 tested), and no generic
   zome-call path (404 tested).
7. **Stored content cannot execute or track.**
   - Images are refused unless they are one of the four formats with a valid structure.
     They are displayed only as CSS backgrounds from `blob:` URLs of the sniffed type.
   - Projects are re-validated on every load in the launcher **and** the browser.
   - The CSP still blocks remote loads.
   - Every Playwright test fails on any non-loopback request or CSP violation.

## 12. Save concurrency and retry results

| Scenario | Level | Result |
|---|---|---|
| 8 concurrent `save_revision` from one parent | Sweettest (real conductor) | 1 created; 7 failed with `HeadMoved` (Strict ordering); history +1 |
| 4 concurrent API saves from one parent | Playwright → launcher → conductor | 1 OK; 3 `STALE_REVISION` (each `HeadMoved` retried, then stale) |
| Stale save (another window saved first) | Sweettest, Vitest, Playwright UI | STALE, nothing written; UI keeps the edits; explicit "save mine as newest" adds a revision on top; both versions in history |
| Lost response after commit | Vitest (fault injection) | Retry with the same op → `replayed`; no duplicate revision |
| Lost response, then more edits | Vitest | Reconcile first (`replayed`), then save the newer content (`created`) |
| Lost response on the first save (create) | Vitest | Reconciled by `site_id`; one website, not two |
| Same `op_id` reused for different content | Sweettest | Refused (`INVALID`) |
| Unchanged content | Sweettest, Playwright, perf | `unchanged`; chain length unchanged |
| Conductor killed during editing | Playwright | "Save not confirmed": the local Holochain service is not running; edits kept; reconnect after restart; save succeeds |

## 13. Test commands and actual results

Final run: `nix develop -c bash scripts/verify-m3.sh` (logs: `.dev/logs/verify-m3/`).

All **19 steps** exited 0. Wall time is ≈ 7.6 min (455 s of steps). Peak RSS is per
step.

| Step | Result | Wall | Peak RSS |
|---|---|---|---|
| 01 `npm run build:happ` | ✅ | 0 s (incremental) | 135 MB |
| 02 `hc dna hash` | ✅ `uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I` | 0 s | 18 MB |
| 03 `check-dna-reproducible.sh` | ✅ REPRODUCIBLE: identical DNA hash | 17 s | 456 MB |
| 04 `npm test` (integrity unit + Sweettest) | ✅ **9 + 16 + 4 passed**, 0 failed | 151 s | 4.74 GB |
| 05 `npm run typecheck` (scripts + shared + ui, strict) | ✅ | 3 s | 506 MB |
| 06 `cargo fmt --all -- --check` | ✅ | 0 s | 40 MB |
| 07 `npm run lint:zomes` (clippy) | ✅ **0 warnings** (was 19) | 0 s | 135 MB |
| 08 `npm run test:unit` (Vitest) | ✅ **242 passed** in 9 files | 1 s | 197 MB |
| 09 `npm run build:ui` | ✅ | 3 s | 500 MB |
| 10 Playwright, all projects (host) | ✅ **46 passed, 1 skipped** (offline-only check), 0 failed, 0 flaky | 64 s | 462 MB |
| 11 contract vs real adapters | ✅ **7 passed** | 5 s | 463 MB |
| 12 M1 smoke, host ×3 | ✅ 17/17 + 1 WARN (UDP, F6), each | 5–6 s | 0.45 GB |
| 13 M1 smoke, namespace ×3 | ✅ 17/17 + 1 WARN, each | 6–7 s | 0.48 GB |
| 14 auth regression, host, 10 restarts | ✅ 10/10 cycles; 30/30 explicit rejections (0.19–1.08 ms); 0 timeouts | 40 s | 280 MB |
| 15 auth regression, namespace, 10 restarts | ✅ 10/10 cycles; 30/30 explicit rejections (0.20–1.12 ms); 0 timeouts | 40 s | 279 MB |
| 16 Playwright launcher, namespace | ✅ 10/10 | 13 s | 461 MB |
| 17 Playwright persistence + transition, **offline** namespace | ✅ **13/13** | 46 s | 465 MB |
| 18 `m3-perf.ts` | ✅ | 35 s | 452 MB |
| 19 `npm audit` | ✅ 0 vulnerabilities | 1 s | 101 MB |

**After the run:**
- `m3-perf.ts` was re-run once more with a corrected **storage** metric. The step-18 run
  had counted the WASM cache and WAL files; timings were unaffected. §10 uses the
  corrected run.
- `cargo audit` (offline, local DB of 12 Nov 2026) was run separately (§11.3).
- Vitest per file: validate 101, launcher-guards 36, app-errors 33 (+9),
  persistence 24 (new), repository-contract + save controller 20 (was 6), image-sniff 11
  (new), roundtrip 7, app-auth-probe 6, operations 4.


**Test inventory:**

| Suite | Tests | New in M3 |
|---|---|---|
| Sweettest `persistence.rs` | 16 | all |
| Sweettest `ping.rs` (M1) | 4 | — |
| Integrity unit tests (native) | 9 | all |
| Vitest | 242 in 9 files | +58: persistence boundary 24, image sniffer 11, error mapping 9, repository contract + save controller 20 (replacing 6) |
| Contract vs real adapters (`test:contract`) | 7 | all |
| Playwright `editor` project (app, editor, security) | 24 | 3 app tests updated (below) |
| Playwright `launcher` (M2) | 10 | — |
| Playwright `persistence` (persistence 10 + transition 3) | 13: host 12 pass + 1 skipped (offline-only check); **offline namespace 13/13** | all |
| M1 smoke | 17 checks ×6 runs | — |

**Changed M2 tests (intentional behaviour changes):**
- `app.spec.ts`:
  - the dashboard's saved section now shows "Not connected…" without a launcher (it no
    longer says "arrives in Milestone 3");
  - the create dialog states that the website cannot be saved until connected;
  - the storage label text changed;
  - the "no screen claims saved" test now expects the connection-required message.
- Each still asserts that nothing claims to be saved without a confirmed save.

**Skipped:** one test, by design. "The run's network conditions are what they claim to
be" is skipped on the host run; it runs (and passes) in the namespace run.

**Failures during development** (all fixed; the final run is clean):
- *Real defects:*
  - the truncated/appended-image acceptance and the `HeadMoved` classification (§11);
  - the image style was lost after the canvas reloaded on restore;
  - the history outline counted placeholder images;
  - a test double merged two `get` methods;
  - the DNA-mismatch check compared against the network-seeded cell hash.
- *Test-only mistakes:*
  - `page.goto` reloads and ends the session;
  - Playwright treats `aria-disabled` buttons as disabled;
  - racing the JSON dialog fill.

## 14. Known limitations
- **Concurrency.** It is per agent chain. Single-user editing only; collaboration is an
  open owner decision.
- **One launcher session at a time** (development launcher). Reloading ends the session
  and loses unsaved edits; the app warns first.
- **Listing and loading cost.** These read all revision entries of the chain (no index),
  so latency grows with history (§10). The remedy is a small private index entry per
  save.
- **Storage.**
  - Append-only: every save stores a full project copy.
  - Images are stored once each, and nothing is ever deleted (and there is no secure
    deletion).
  - The SQLite databases preallocate space: an almost empty cell already takes ≈ 79 MB.
- **Not implemented:** deleting or archiving websites (omitted and labelled), multiple
  pages, export/backup (M4), publishing (M5).
- **No encryption at rest.** Activity metadata is public (§8).
- **Images.** Header-declared dimensions are checked before decoding, and the browser
  decode is checked against them. The zome and launcher do not decode pixels.
- **Responsive previews.** Preview widths are not responsive design (unchanged from M2).
  Only Chromium is tested. There has been no screen-reader audit.
- **Content rules run only on the author's node** (Holochain design; S14 in
  [known-limitations](../security/known-limitations.md)).

## 15. Resource usage and host safety

| Activity | Wall time | Peak memory |
|---|---|---|
| Final verification (19 steps) | ≈ 7.6 min | Sweettest 4.74 GB (two-agent and restart tests); all other steps ≤ 0.51 GB |
| System memory available during verification (91 samples, every 5 s) | | min 17.6 GB, max 22.8 GB (of 30.5 GB) |
| Cold rebuild of the zome graph at another path (reproducibility) | 17 s | 0.46 GB |

**Disk:**
- `target/` 9.1 GB (6.5 GB in M2; +2.6 GB for the test-only coordinator and native test
  builds of the new crates).
- `node_modules/` 149 MB (unchanged).
- `.git` 5.3 MB.
- `ui/dist` 1.5 MB.
- **`.dev/` 2.9 GB**: almost all disposable conductor data from M3 test runs (45
  directories, 3,013 MB by the cleanup dry run; synthetic keys and data only).
  **Not removed:** the cleanup command was declined in this session, which fits your
  "do not delete databases" emphasis. To remove them: `nix develop -c npm run
  dev:clean-runs`. It touches only `.dev/r/*/c` and `.dev/t/*/c` and keeps reports and
  logs.
- Project drive: 650 GB free. Root/Nix store: 58 GB free, unchanged. No new Nix store
  paths and no new npm or crate downloads.


**Host safety:**
- **Processes:** every process started was project-owned and stopped.
  - After each run, `pgrep` showed no `holochain`, bootstrap or launcher process left.
  - The only processes killed were our own: a test conductor (SIGKILL, chosen by its
    `/proc` marker) and launcher children on shutdown.
- **System:** no sudo, no system configuration change, no AppArmor or sandbox change, no
  global Nix GC. No other conductor, Caddy, bootstrap or relay service was touched. The
  Downloads recovery copy was only read (`du`, `ls`).
- **Network:**
  - no public bootstrap or relay;
  - no external network use at all in M3: no dependency installs, and the advisory scan
    ran offline;
  - every browser test blocks and fails on non-loopback requests, and none occurred.

## 16. Documentation and dependency changes
- **New:**
  - ADR 0010 (schema, written before the code, plus verified results);
  - ADR 0011 (save concurrency and the persistence boundary);
  - `database-transition.md`;
  - `security/private-data.md`;
  - the verbatim M3 authorisation in `docs/plan/`;
  - this report and 14 screenshots.
- **Updated:** README, CLAUDE.md (persistence invariants), architecture (§6 persistence),
  schema (rewritten), dependency inventory (new integrity crates, first Rust advisory
  scan), frontend architecture, editor integration, project validation, dev launcher,
  known limitations (S10 closed; S14–S18 added).
- **Rust:** serde_json 1.0.154, sha2 0.10.9 and serde_bytes 0.11.19 are now direct
  integrity-zome dependencies (all MIT OR Apache-2.0). They were already in the locked
  graph, so no new crate versions were added. A test-only `site_builder_testkit` crate
  was added.
- **npm:** no changes.

## 17. Git commits (local branch `milestone-3-private-persistence`, no remote)

| Commit | Summary |
|---|---|
| `98711e8` | Docs: M3 authorisation recorded verbatim; ADR 0010 schema, written **before** the code |
| `7476c70` | **Integrity: private SiteDraft, DraftRevision, AssetBlob, AssetSalt with validation [DNA HASH CHANGE]**. Only integrity, workspace `Cargo.toml` and `Cargo.lock` |
| `01acfd7` | Coordinator: own-chain functions; test-only testkit coordinator; 16 Sweettests; image fixtures (coordinator changes do not affect the DNA hash) |
| `5389c27` | Launcher: typed persistence endpoints, shared validators and image sniffer, error codes, DNA-bound data directories; perf script; +43 Vitest |
| `a2f24e2` | UI: Holochain adapters, SaveController, dashboard, editor save/images/history/reconnect; Playwright persistence suite; M2 test updates |
| `6f8b9dc` | Tests: real-adapter contract, database transition, screenshots script, reproducibility check, `verify-m3.sh`; accurate privacy wording |
| `e71c367` | Perf: storage measured as cell database against committed payload |
| `9235471` | Docs: this report, schema, architecture, ADR 0011, transition, private data, inventory, README, CLAUDE.md, screenshots |

Only `7476c70` changes the DNA hash. The hash was re-verified after every later commit
(it is step 02 of the verification run) and is unchanged since then.

## 18. Screenshots (real running application)
Captured by `ui/tests/capture-m3-screenshots.ts` from the real launcher and conductor, in
system Chrome with its sandbox on: [`m3-screenshots/`](m3-screenshots/).

| File | Shows |
|---|---|
| 01-dashboard-no-saved-websites.png | Connected, honest empty state |
| 02-create-dialog-saved-on-save.png | "Saved when you choose Save" |
| 03-editor-new-website-not-saved-yet.png | "Temporary · not saved", "Not saved yet / Unsaved changes" |
| 04-editor-image-added.png | Local image inserted; "Image stored in your local Holochain" |
| 05-editor-saved-to-local-holochain.png | After Ctrl+S: badge, status, `/sites/<id>` |
| 06-leave-with-unsaved-changes.png | Leave dialog |
| 07-dashboard-saved-websites.png | Saved website from Holochain, "2 saved versions", no-delete note |
| 08-history-inspect-and-restore.png | History: inspect outline, restore confirmation |
| 09-history-after-restore.png | 3 versions, "restored from …", Current |
| 10-svg-image-refused.png | SVG refused with plain explanation |
| 11-reconnect-keeps-edits.png | Reconnect dialog (paste link; edits kept) |
| 12-stale-save-detected.png | Stale save: explicit choices, nothing overwritten |
| 13-conductor-unavailable-edits-kept.png | Conductor stopped: "Save not confirmed", edits kept |
| 14-settings-private-persistence.png | Persistence statement, DNA hash, permitted functions |

## 19. Outstanding owner decisions
1. **`AssetSalt`** (a fourth private type, added for privacy) and the extra
   `restored_from`/`op_id` fields: confirm, or ask for a different approach. They are
   reversible until external peers exist.
2. **Branch:** M3 is on the local branch `milestone-3-private-persistence`. Should it be
   fast-forward merged into `main` (local only)?
3. **Downloads recovery copy** (7.7 GB): delete it when you are satisfied (still
   untouched).
4. **Conductor advisories** (§11.3): accept them for development, or prioritise checking
   for an upstream Holochain release that updates `quinn-proto`/SQLite.
5. Still open, unchanged:
   - audience (D01);
   - licence (D07, including CAL-1.0 for hdk/hdi in the DNA);
   - governance (D09);
   - packaging and the first desktop OS;
   - identity recovery;
   - collaboration;
   - encryption at rest (new: relevant before real user data).
6. Upstream drafts: retained, not sent (unchanged).

## 20. Recommended Milestone 4 plan: portable backup and static export
1. **Portable editable backup.**
   - A versioned archive (fflate, pinned and audited) containing `manifest.json`
     (schema version, `site_id`, revision chain with digests, timestamps), every
     revision's project JSON, and images by SHA-256.
   - Keyed on `site_id` and digests, **not** action hashes (they change across DNAs).
   - Import re-validates everything (ADR 0008 and the image sniffer) and re-creates the
     website as new revisions. It is idempotent by `site_id`, and conflicts ask the user.
   - This is also the vehicle for future DNA migrations.
2. **Static export (`WebsiteExporter`).**
   - Deterministic HTML/CSS from the validated project: `ow-image` becomes
     `<img src="assets/<sha256>.<ext>" alt="…">`.
   - A canonical manifest (sorted, SHA-256, no timestamps).
   - No scripts, no external references; this is checked by tests that parse the
     output.
3. **Local download and save path** through a new typed launcher endpoint (no
   filesystem access from the browser), with size limits.
4. **Optional index entry**, decided with the §10 numbers: a small private per-save
   header entry to make listing O(sites) instead of O(revision bytes), if you consider
   the measured growth significant.
5. **Tests:**
   - round trip backup → import into a fresh agent → identical content and images;
   - exports byte-identical across runs;
   - Playwright for export and download;
   - offline namespace runs continue.
6. **Owner decision points:** archive format and extension, and whether the backup
   includes full revision history or only the latest (the default proposal is full
   history).
