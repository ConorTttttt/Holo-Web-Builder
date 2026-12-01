# Data schema

_Status: Milestone 4 (no DNA change since Milestone 3)._ The DNA defines four **private** entry types. Design and
rationale: [ADR 0010](adr/0010-private-persistence-schema.md). Save semantics and the
launcher boundary: [ADR 0011](adr/0011-save-concurrency-and-persistence-boundary.md).
What peers can and cannot see: [security/private-data.md](security/private-data.md).

## 1. DNA

**DNA** `site_builder` (`dnas/site_builder/workdir/dna.yaml`), `network_seed: null`
(each launcher data directory and each test run installs with its own random seed),
no properties.

| | DNA hash (bundle, before the network seed) |
|---|---|
| Milestones 1–2 | `uhC0kY3ZpukXrCdIlgRHAq_IY71zpXWU43sM4r5L-Qc-ohnh7Zg1j` |
| **Milestone 3 and 4** | **`uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I`** (M4 changed only the coordinator: verified unchanged by `verify-m4.sh` steps 02 and 23) |

The hash is path-independent (ADR 0005). `scripts/check-dna-reproducible.sh` rebuilds a
`git archive` of HEAD at another path, with a separate target directory, and compares.
Integrity dependencies: hdi `=0.8.1`, serde, holochain_serialized_bytes `=0.0.57`, plus
(M3) serde_json `=1.0.154`, sha2 `=0.10.9`, serde_bytes `=0.11.19`.

## 2. Entry types (integrity zome `site_builder_integrity`)

All four are `visibility = "private"`, `schema_version: u16 = 1`. Records are immutable:
updates are invalid, and deletes are invalid except an author deleting their own
`CapGrant` (ADR 0004).

| # | Type | Fields | Meaning |
|---|---|---|---|
| 0 | `SiteDraft` | `schema_version`, `site_id: String` (UUID v4, lowercase), `name: String` | A website's stable private identity. **ProjectId = this create-action hash.** `site_id` is portable (M4 backup/import) and makes `create_site` idempotent. `name` is the name at creation. |
| 1 | `DraftRevision` | `schema_version`, `site: ActionHash`, `parent: Option<ActionHash>`, `name: String`, `project_json: String`, `assets: Vec<AssetLink>`, `restored_from: Option<ActionHash>`, `op_id: String` | One immutable saved state. `parent` is the previous latest revision (`None` only for the first). `name` records renames without rewriting anything. `restored_from` marks a restore. `op_id` is the client's idempotency key (22 base64url characters). |
| 2 | `AssetBlob` | `schema_version`, `sha256: [u8;32]`, `mime: String`, `width: u32`, `height: u32`, `salt: [u8;32]`, `data: bytes` | One image. The type is sniffed from the bytes. `salt` is the owner's `AssetSalt`. |
| 3 | `AssetSalt` | `schema_version`, `salt: [u8;32]` | Random and private to the owner. It makes public entry hashes of images unguessable while keeping per-owner deduplication (ADR 0010). |

`AssetLink { sha256: [u8;32], blob: ActionHash }`: sorted by `sha256`, unique, at most
200 per revision. Byte fields are msgpack `bin` (`serde_bytes`).

### 2.1 Validation rules and where they run

Private content is validated **only by its author**, during inline validation of the
`CreateEntry` op. That op is never transmitted. Remote validators receive the action
only (`CreatePrivateEntry`). This was verified in the holochain 0.7.1 and hdi 0.8.1
sources (ADR 0010).

| Rule | Author | Remote |
|---|---|---|
| Create only; no update; delete only of own `CapGrant` | ✅ | ✅ |
| Our entry types are private (a record carrying app content is invalid) | ✅ | ✅ |
| `schema_version == 1` | ✅ | — |
| `site_id` UUID v4; name 1–120 characters, not blank, no control/bidi/zero-width characters; `op_id` format | ✅ | — |
| `project_json` ≤ 262,144 bytes (256 KiB), a JSON object with only `assets/styles/pages/symbols/dataSources`, exactly one page | ✅ | — |
| The set of `data-asset` digests in the JSON equals `assets[*].sha256`; assets sorted and unique | ✅ | — |
| `site` is a `SiteDraft` Create by the same author | ✅ | — |
| `parent`, `restored_from` are `DraftRevision` Creates by the same author, earlier on the chain, **of the same site** | ✅ (reads the author's own private parent entry; verified by Sweettest) | — |
| Each `assets[*].blob` is an `AssetBlob` Create by the same author whose `sha256` matches | ✅ | — |
| AssetBlob: 1 B–1 MiB; `sha256(data) == sha256`; one of PNG/JPEG/WebP/GIF by signature and **complete container structure** (no truncation, no trailing bytes); declared MIME equals sniffed; header dimensions 1–8192 px per side, ≤ 32 MP, ≤ 500 frames | ✅ | — |

Entries over 4 MB are refused by Holochain's system validation everywhere.

## 3. Coordinator zome `site_builder` (functions callable by the launcher)

**Lookup strategy (Milestone 4, ADR 0013).** Each call takes ONE actions-only snapshot of
the caller's own chain (`query` without entries) and fetches only the records it needs
with a targeted local `get` (`GetOptions::local()`, no network) of actions found in that
snapshot. It never queries with `include_entries(true)`: in holochain_state 0.7.1 that
loads every entry on the chain, images included. Which website a revision belongs to is
always read from its content. Saves evaluate replay, staleness and "unchanged" over the
window "expected parent + every revision after it".

Every read is of the **caller's own** source chain. Nothing is fetched from the
network, so another agent's hashes always resolve to `NOT_FOUND`. Every write uses the
default `Strict` chain-top ordering: a concurrent write makes the call fail with
`HeadMoved`, and nothing is written.

| Function | Input | Output | Writes |
|---|---|---|---|
| `ping` | `{message}` ≤ 256 B | agent, DNA hash and name | — |
| `create_site` | `{site_id, name, first?: {project_json, assets, op_id}}` | `{summary, created}` | SiteDraft (+ first DraftRevision, atomically); none if `site_id` exists |
| `list_sites` | `()` | `[SiteSummary]`, most recently saved first | — |
| `get_site` | `{site}` | `SiteSummary` | — |
| `list_revisions` | `{site}` | `[RevisionMeta]`, newest first (no content) | — |
| `load_revision` | `{site, revision?}` | `{meta, project_json, assets}` (latest if `revision` is absent) | — |
| `save_revision` | `{site, expected_parent, name, project_json, assets, op_id}` | `{status: created\|unchanged\|replayed, revision}` | DraftRevision, or nothing |
| `restore_revision` | `{site, revision, expected_parent, op_id}` | as above; `restored_from = revision` | DraftRevision, or nothing |
| `put_asset` | `{mime, sha256, data}` | `{blob, sha256, mime, width, height, bytes, deduplicated}` | AssetBlob (+ AssetSalt on first use), or nothing |
| `get_asset` | `{blob}` | `{meta, data}` | — |

`SiteSummary = {site, site_id, name, created_at, latest_revision?, latest_saved_at?, revision_count}`.
`RevisionMeta = {revision, site, parent?, restored_from?, name, saved_at, chain_seq, project_bytes, asset_count}`.

**Save algorithm** (`save_revision` and `restore_revision`):
1. replay (same `op_id`, same content → `replayed`; different content → `INVALID`), among
   the expected parent and the revisions after it (where a genuine retry always lands);
2. stale (`expected_parent` ≠ latest → `STALE`);
3. unchanged (same name, JSON and assets as the latest → `unchanged`);
4. asset bindings checked;
5. commit.

Guest errors start with a machine code: `INVALID | STALE | OVERSIZED | NOT_FOUND |
UNSUPPORTED_MEDIA`. The launcher maps them to typed `AppError` codes (§5). Their text
never reaches the browser.

**Test-only coordinator** `site_builder_testkit`: it is never in `dna.yaml` and never
shipped. Sweettest attaches it to forge commits and to probe the network; attaching it
does not change the DNA hash (asserted).

## 4. Project data schema v1 (`openweb-project/1`)

The GrapesJS 0.23.9 project JSON is restricted by `ui/src/project/schema.ts` and enforced
by `validateProject()` in the browser **and** in the launcher, before saving and after
loading. Full rules: [`security/project-validation.md`](security/project-validation.md).

```
{ assets: [], styles: Rule[], pages: [Page], symbols: [], dataSources: [] }
Page  = { frames: [{ component: Wrapper, id? }], type?: "main", id? }
Wrapper = { type: "wrapper", stylable?, head?: {type:"head"}, docEl?: {tagName:"html"}, components?: Block[] }
Block = { type: OwType, tagName?, attributes?: {id?, "data-ow", …per type}, components? }
Rule  = { selectors: ["#<existing id>"], style: { <28 allowlisted properties> } }
```

| Type | Tag | Children | Extra attributes |
|---|---|---|---|
| `ow-section`, `ow-container`, `ow-column` | `section`/`div` | flow | — |
| `ow-columns` | `div` | 2–4 × `ow-column` | — |
| `ow-heading` / `ow-paragraph` / `ow-button` | `h1`–`h4` / `p` / `a` | text | button: `href` (approved destinations) |
| `ow-image` | `div` (`role="img"`) | none | `aria-label` (plain text); **M3:** `data-asset` = lowercase SHA-256 hex of a stored image |
| `ow-spacer` / `ow-divider` | `div` / `hr` | none | — |

**Image bytes are never in project JSON.** `data-asset` holds only the digest. The
revision's `assets` list maps each digest to its AssetBlob. URLs, data URIs and anything
that is not 64 lowercase hex digits are rejected. The canvas shows images from
same-origin `blob:` URLs built from verified bytes.

The canonical stored form is `JSON.stringify` of the validator's rebuilt object (fixed
key order). That gives a stable content comparison for unchanged-save detection.

## 4a. Portable formats (Milestone 4)

- **Editable project backup** `openweb-studio-project` v1 (`.openweb`):
  [formats/project-backup.md](formats/project-backup.md).
- **Static website** `openweb-static-site` v1 with its canonical manifest and SHA-256
  content digest: [formats/static-website.md](formats/static-website.md).
- Both are independent of Holochain records. Import uses the existing `put_asset` and
  `create_site` functions: there is no new zome function or launcher endpoint, and the
  grant is unchanged.

## 5. Development launcher API (development only)

`shared/launcher-api.ts`. All endpoints are `POST`, `application/json`, same origin, and
use Bearer auth (except `/api/session`). Each persistence endpoint calls exactly one
allowlisted zome function. There is **no** generic zome-call endpoint.

| Path | Zome function | Body limit | Response `value` |
|---|---|---|---|
| `/api/session` | — | 4 KiB | `{sessionToken, idleTimeoutSeconds}` |
| `/api/status` | — | 4 KiB | `{launcher, conductor, network, appInstalled, allowedFunctions, projectPersistence: "holochain-private", dnaHash}` |
| `/api/holochain/ping` | `ping` | 4 KiB | `{roundTripMs, agentShort, dnaName}` |
| `/api/sites/list` | `list_sites` | 4 KiB | `SiteSummaryDto[]` |
| `/api/sites/get` | `get_site` | 4 KiB | `SiteSummaryDto` |
| `/api/sites/create` | `create_site` | 288 KiB | `{summary, created}` |
| `/api/revisions/list` | `list_revisions` | 4 KiB | `RevisionMetaDto[]` |
| `/api/revisions/load` | `load_revision` | 4 KiB | `{meta, project (re-validated), assets}` |
| `/api/revisions/save` | `save_revision` | 288 KiB | `{status, revision}` |
| `/api/revisions/restore` | `restore_revision` | 4 KiB | `{status, revision}` |
| `/api/assets/put` | `put_asset` | ≈1.33 MiB (base64) | `AssetMetaDto` |
| `/api/assets/get` | `get_asset` | 4 KiB | `{meta, dataBase64}` (re-sniffed) |
| `/api/session/end` | — | 4 KiB | `null` |

DTO conventions: hashes are HoloHash base64url strings (`uhCkk…`, 53 characters), digests
are lowercase hex, and times are milliseconds. Request bodies must have **exactly** the
documented keys.

Errors are `{ ok: false, error: AppError }`. Codes and statuses: `INVALID_INPUT` 400,
`NOT_FOUND` 404, `STALE_REVISION`/`CONFLICT` 409, `OVERSIZED` 413,
`UNSUPPORTED_MEDIA` 415, `VALIDATION_FAILED` 422, `CONDUCTOR_UNAVAILABLE`/`STARTING` 503,
`TIMEOUT`/`SAVE_OUTCOME_UNKNOWN` 504, others 502. Guard failures (401/403/405/415/421)
are unchanged from M2.

## 6. Migration considerations

- Any change in §1–2 is a new DNA hash, and therefore a new network and a new cell.
  Existing data is never rewritten in place.
  - The launcher binds each data directory to one DNA and refuses others
    ([database-transition.md](database-transition.md)).
  - Moving data between DNA versions means reading the old cell and re-creating the data
    in the new one. M4's portable backup is the intended vehicle.
- Stable across DNAs: `site_id` (UUID) and SHA-256 image digests. **Not** stable:
  action hashes (ProjectId, RevisionId, asset locators). Exports must therefore key on
  `site_id` and digests.
- `schema_version` lets a future integrity zome accept versions 1 and 2 side by side. A
  future `openweb-project/2` needs a converter in the browser that runs before
  validation.
- Public publishing types (`PublishedSite`, `Release`, `SiteReleases` link) remain
  planned for M5. Public records must not contain private site ids, revision hashes,
  asset content or credentials.

## 7. Publishing DNA (Milestone 5)

**Separate DNA and app** (ADR 0014, accepted): `openweb_publishing`.
- Bundle hash: `uhC0kWmDqBXtUB8gxlMFlWfhg-xXMtBThuhB1vLe7CE8iXS_ZGTDs`.
- Properties: `{ protocol: "openweb-publishing/1" }`.

The full specification is in [`formats/publishing-protocol.md`](formats/publishing-protocol.md).

| Record | Visibility | Fields |
|---|---|---|
| `PublishedSite` | public | `schema_version` |
| `Release` | public | `schema_version`, `site`, `previous?`, `manifest_format`, `digest_algorithm`, `manifest_digest[32]` |
| `PublishBinding` | **private** | `schema_version`, `nonce[32]`, `op_id`, `private_site_id`, `private_revision`, `published_site`, `release` |
| `SiteReleases` link | public | site → release, empty tag |

**Where each rule runs:**
- **Every validator:** types, versions, format, algorithm and digest length; same-author
  site and previous references; same-site previous; link base, target, author and tag;
  immutability (except the own-`CapGrant` delete).
- **Agent-activity authorities and the author:** release ordering (ADR 0016).
- **Author only:** `PublishBinding` content.

Coordinator functions: §5 of the protocol document. Launcher endpoints:
`/api/publish/{status,state,prepare,confirm}`, `/api/verify/evidence`.
