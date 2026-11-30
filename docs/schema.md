# Data schema

_Status: Milestone 1._ **No application entry types or link types exist yet.** This file
records the current DNA state and the approved v0 target schema that Milestones 3–5 will
implement. Every change listed in section 2 changes the DNA hash.

## 1. Current (Milestone 1)

**DNA** `site_builder` (`dnas/site_builder/workdir/dna.yaml`), `network_seed: null`
(tests override it per run), no properties.
DNA hash: `uhC0kY3ZpukXrCdIlgRHAq_IY71zpXWU43sM4r5L-Qc-ohnh7Zg1j`.

**Integrity zome** `site_builder_integrity` (hdi 0.8.1)
- Entry types: none. Link types: none.
- `validate`: the scaffold placeholder (all app entry and link ops invalid), plus
  `validate_delete`, which allows only an author's own `CapGrant` deletion (ADR 0004).
  `genesis_self_check` / `validate_agent_joining`: always valid.

**Coordinator zome** `site_builder` (hdk 0.7.1)

| Function | Input | Output | Writes? |
|---|---|---|---|
| `ping` | `PingInput { message: String }` (≤ 256 bytes UTF-8) | `PingOutput { message, agent_pub_key: AgentPubKey, dna_hash: DnaHash, dna_name: String }` | No |
| `init` | — | `Pass` | No |

Error convention (adopted from M1): guest errors start with a machine code, e.g.
`OVERSIZED: message must be at most 256 bytes`. Planned codes:
`INVALID | STALE | OVERSIZED | UNAUTHORIZED | UNAVAILABLE | NOT_FOUND`.

## 2. Approved v0 target schema (not implemented)

| Entry | Visibility | Fields | Integrity validation |
|---|---|---|---|
| `SiteDraft` | private | `site_uuid`, `schema_version: u16`, `name` (≤120) | format/bounds; update and delete invalid |
| `DraftRevision` | private | `site_draft: ActionHash`, `parent: Option<ActionHash>`, `schema_version`, `project_json`, `asset_refs` | ≤ 256 KiB encoded; referenced actions are the correct type and same author (via `must_get_action`, public action metadata only); update and delete invalid |
| `AssetBlob` | private | `sha256`, `mime`, `bytes` | ≤ 1 MiB; MIME allowlist; hash matches bytes |
| `PublishBinding` | private | `site_uuid`, `published_site: ActionHash` | local mapping for publish retry |
| `PublishedSite` | public | `schema_version`, `display_name: Option<String ≤120>` | create only |
| `Release` | public | `published_site`, `previous: Option<ActionHash>`, `schema_version`, `digest_alg`, `manifest_digest: [u8;32]`, `locator: Option<String>` | same author as the PublishedSite; `previous` same author and site; no update or delete |
| Link `SiteReleases` | public | PublishedSite → Release | link author = base author; target is a Release for that base; no deletes |

Privacy constraints (owner §5):
- Integrity rules must never require remote validators to fetch private entry content.
  Validation of private entries runs on the author's own commit. Remote validators see
  only actions.
- Public records must not contain private site UUIDs, draft hashes, asset content or
  credentials.
- The `CapGrant` delete rule must carry over.
