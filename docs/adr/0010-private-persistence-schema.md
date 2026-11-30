# ADR 0010: Private persistence schema (SiteDraft, DraftRevision, AssetBlob)

- **Status:** accepted for Milestone 3. Written before the implementation (owner §6:
  "document the schema before finalising its implementation") and updated with the
  verified results at the end of the milestone.
- **Changes the DNA hash.** Previous: `uhC0kY3ZpukXrCdIlgRHAq_IY71zpXWU43sM4r5L-Qc-ohnh7Zg1j`.
  The new hash is recorded in `docs/schema.md` and the M3 report.

## Context

M3 makes the owner's own source chain the authoritative store for websites, revisions
and images. All three must be private. Three facts were verified in the pinned sources,
not recalled from memory:

1. **Private content is validated only by its author.** In holochain 0.7.1,
   `call_zome_workflow::inline_validation` validates a private record's
   `ChainOpType::CreateEntry` with the content present (`record_to_op`: "we don't want to
   hide private data for a CreateEntry … a private CreateEntry will never be
   transmitted"). Every other op type is `privatized()`. hdi 0.8.1 flattens a private
   record **without** content to `OpRecord::CreatePrivateEntry { app_entry_type, action }`,
   and treats a private record **with** content as an error (`op.rs`
   `get_app_entry_type_for_record_authority`).
   **Consequence:** rules about entry *content* run only at authoring time on the owner's
   node. Remote validators see the action only.
2. **Chain writes are compare-and-swap.** The default `ChainTopOrdering::Strict` makes
   the flush fail with `SourceChainError::HeadMoved` if the chain head moved after the
   zome call began (`holochain_state` 0.7.1 `SourceChain::flush`). Nothing is written in
   that case.
3. **Public metadata includes the entry hash.** Every action (author, sequence number,
   timestamp, previous action, entry type, **entry hash**) is published, even for private
   entries. An entry hash is a hash of the content. If the content can be guessed, its
   hash can be confirmed.

## Decision

### Entry types (integrity zome `site_builder_integrity`; all `visibility = "private"`)

| # | Type | Fields | Purpose |
|---|---|---|---|
| 0 | `SiteDraft` | `schema_version: u16` (=1), `site_id: String` (UUID v4, lowercase), `name: String` | Stable private identity of a website. The **ProjectId** is the SiteDraft's create-action hash. `site_id` is a portable identity for M4 backup/import. |
| 1 | `DraftRevision` | `schema_version: u16` (=1), `site: ActionHash`, `parent: Option<ActionHash>`, `name: String`, `project_json: String`, `assets: Vec<AssetLink>`, `restored_from: Option<ActionHash>`, `op_id: String` | One immutable saved state of a website. |
| 2 | `AssetBlob` | `schema_version: u16` (=1), `sha256: [u8;32]`, `mime: String`, `width: u32`, `height: u32`, `salt: [u8;32]`, `data: bytes` | One image in the owner's repository. |
| 3 | `AssetSalt` | `schema_version: u16` (=1), `salt: [u8;32]` | A random value private to the owner, included in every AssetBlob. **This is a fourth type beyond the three named by the owner.** It defeats confirmation of known images through public entry hashes (fact 3), while keeping identical images deduplicated per owner. |

`AssetLink { sha256: [u8;32], blob: ActionHash }`: sorted by `sha256`, unique.
Byte fields use `serde_bytes` (msgpack `bin`, not an integer array).

**Renaming:** a new name is recorded in the next `DraftRevision.name`. `SiteDraft.name`
keeps the original name and is never rewritten. The current name is the latest
revision's name, or the SiteDraft's if no revision exists yet. A rename with otherwise
identical content creates a revision (it is a real change).

**Project JSON** is the validated `openweb-project/1` document (`docs/schema.md` §3), with
one M3 addition: `ow-image` may carry `data-asset="<sha256 hex>"`. Image bytes are
**never** in the JSON. Each revision's `assets` maps every referenced digest to the
AssetBlob that holds it.

### Validation: where each rule can be enforced

| Rule | Author (inline, content visible) | Remote validators (action only) |
|---|---|---|
| Entry type is one of ours; create only | ✅ | ✅ (`CreatePrivateEntry`) |
| No update of any app entry; no delete except own `CapGrant` (ADR 0004) | ✅ | ✅ (`UpdatePrivateEntry`/`Delete`: action and `must_get_action` of the target) |
| `schema_version == 1` (others rejected) | ✅ | ❌ content hidden |
| Field formats and bounds: UUID, name 1–120 characters with no control/bidi/zero-width characters, `op_id` 22-char base64url | ✅ | ❌ |
| `project_json` ≤ 256 KiB (262,144 bytes) | ✅ | ❌ (an entry over 4 MB is refused by sys validation everywhere) |
| `project_json` is a JSON object with only the five allowed top-level keys and exactly one page | ✅ | ❌ |
| The set of `data-asset` digests in `project_json` equals `assets[*].sha256` (no dangling or unused reference) | ✅ | ❌ |
| `site`, `parent`, `restored_from` and `assets[*].blob` are Create actions of the right type **by the same author** (`must_get_action`, public metadata) | ✅ | ❌ (needs the hidden field values) |
| `parent` is earlier on the chain than the revision | ✅ | ❌ |
| `parent`/`restored_from` belong to the same site (cross-project) | ✅ (`must_get_entry` of the author's own private entry works during inline validation: verified by Sweettest `cross_project_references_are_rejected`) | ❌ |
| AssetBlob: ≤ 1 MiB; `sha256(data) == sha256`; MIME is one of four, **sniffed from the signature**, matches the declared type; header dimensions 1–8192 px per side and ≤ 32 MP; GIF/WebP ≤ 500 frames; no SVG | ✅ | ❌ |

**Ownership is never a field.** It always comes from action authorship: the validator
compares `must_get_action(x).author` with the new action's author. All coordinator
reads are **queries of the caller's own source chain** (`query`); the production
coordinator never calls `get` on the network. Another agent's hashes therefore resolve
to `NOT_FOUND`, even when that agent's actions are present locally through gossip.

**What content rules protect:** the content rules run only on the author's node, so they
protect the owner from bugs and from malformed input arriving through the launcher. They
do not protect against an owner who replaces their own coordinator. Such an owner can
only damage their own private data, and every load re-validates the project before it
reaches GrapesJS (ADR 0008).

### Coordinator responsibilities (`site_builder`)

| Function | Writes | Behaviour |
|---|---|---|
| `create_site {site_id, name, first?: {project_json, assets, op_id}}` | SiteDraft (+ first DraftRevision, atomically in the same call) | Idempotent by `site_id`: an existing site with that id is returned unchanged |
| `list_sites` | — | Own chain: SiteDraft + DraftRevision queries |
| `get_site {site}` | — | Summary, or `NOT_FOUND:` |
| `list_revisions {site}` | — | Metadata only (no content) |
| `load_revision {site, revision?}` | — | Latest when `revision` is absent |
| `save_revision {site, expected_parent, name, project_json, assets, op_id}` | DraftRevision | See below |
| `restore_revision {site, revision, expected_parent, op_id}` | DraftRevision with `restored_from` | Copies the content; the parent is the current latest |
| `put_asset {mime, sha256, data}` | AssetBlob (+ AssetSalt the first time) | Deduplicated per owner |
| `get_asset {blob}` | — | Bytes and metadata from the own chain only |

**Save algorithm**, evaluated in one zome call against one chain snapshot:
1. The site must be on the caller's chain. Otherwise: `NOT_FOUND`.
2. **Replay:** if a revision of this site already carries `op_id`, return it as
   `replayed`. If its content differs from the input, return `INVALID: op_id reused`.
3. **Stale check:** if the latest revision is not `expected_parent`, return
   `STALE: expected parent is not the latest revision` (nothing is written).
4. **Unchanged:** if the content (name, JSON, assets) equals the latest revision's,
   return the latest as `unchanged` (no redundant revision).
5. **Assets:** every `assets[*].blob` must be an AssetBlob on the caller's chain whose
   `sha256` matches. Otherwise: `INVALID`.
6. Commit with `Strict` ordering. A concurrent write anywhere on the chain makes the
   flush fail (`HeadMoved`). Steps 1–5 therefore cannot be invalidated between the check
   and the write.

Errors are prefixed with a machine code (`INVALID|STALE|OVERSIZED|NOT_FOUND|UNSUPPORTED_MEDIA`)
and mapped by the launcher to typed `AppError` codes. Raw text never reaches the browser.

### Idempotency and ambiguous results
- The browser creates `op_id` (128 random bits) when it starts a save. The id is bound
  to that exact snapshot and expected parent.
- If the outcome is unknown (timeout, lost response, launcher restart), the editor
  re-sends **the same snapshot with the same `op_id` and parent** before anything else.
  The result is either `replayed` (it had committed), `created`, or `STALE` (someone else
  saved first).
- `create_site` is idempotent through the browser-generated `site_id`.
- A `HeadMoved` failure is known to have written nothing. The launcher retries it up to
  3 times.

### Assets and deduplication
- The AssetBlob content is deterministic for a given owner: `(version, sha256, mime,
  width, height, owner salt, data)`.
- `put_asset` computes `hash_entry` and looks for an existing AssetBlob action with that
  entry hash (`ChainQueryFilter::entry_hashes`, no content loaded). If it finds one, it
  returns it with `deduplicated: true`.
- Different owners have different salts. Their entry hashes for the same image differ, so
  a peer cannot confirm that an owner stores a known picture.

## Persistence assumptions
- The source chain in the conductor's data directory is the only persistent store. The
  browser holds unsaved edits in memory only.
- Assets are append-only. There is no deletion: Holochain cannot erase committed entries,
  and a `Delete` action would only mark them. Every saved image stays in the owner's
  databases until the data directory itself is deleted.
- Listing reads all revision entries of the chain (no index). This is measured in the
  M3 report. An index entry is the documented remedy if it becomes a bottleneck.

## Migration considerations (future)
- `schema_version` lets a later integrity zome accept versions 1 and 2. Any such change
  is a new DNA hash, and therefore a new network and a new cell. Moving data means
  reading the old cell and re-creating the data in the new cell (M4's portable backup is
  the intended vehicle).
- `site_id` (UUID) and the SHA-256 asset digests are stable across DNAs. Action hashes
  are not.
- Projects use `openweb-project/1`. A future project schema needs a converter in the
  browser before validation.

## Consequences
- **Visible to peers:** the number, timing and sizes of an owner's saves, through action
  metadata. Content and image bytes are not visible. See `docs/security/private-data.md`.
- The fourth type (`AssetSalt`) and the `restored_from`/`op_id` fields go beyond the
  approved v0 table. They are reversible until the first external peer exists.

## Verified results (end of Milestone 3)

- **Integrity rules hold on their own.** Commits forged through a test-only coordinator,
  bypassing every coordinator check, are rejected:
  - bad `schema_version`, malformed or oversized JSON, dangling `data-asset` references
    and a bad `op_id`;
  - a parent or site of the wrong type, and a cross-site parent or `restored_from`;
  - an asset link to a blob with a different digest, and a blob whose SHA-256 does not
    match its bytes;
  - updates and deletes.
- **Inline validation can read the author's own private parent entry**
  (`must_get_entry`), so the cross-project rule is enforced on the author's node. An
  unresolvable parent makes the commit fail with nothing written.
- **Records are private.** An author's own `get` returns their private content, as
  designed. A second agent's `get`/`get_details` return the action without content, or
  nothing for the entry hash. This was tested after proving the second agent had
  synchronised the first agent's action metadata.
- **Concurrency.** 8 concurrent `save_revision` calls from one parent produce exactly 1
  commit; the other 7 fail with `HeadMoved`.
- **Image structure.** The image check validates the complete container structure. The
  first implementation read only headers and accepted a truncated PNG (found by
  Sweettest), and accepted a PNG with an HTML payload appended. Both are now refused.
- The DNA hash and the test evidence are in the M3 report.
