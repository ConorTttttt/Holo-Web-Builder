# Data schema

_Status: Milestone 2._ **No application entry types or link types exist yet** (the DNA is
unchanged since Milestone 1). This file records the current DNA state, the approved v0
target schema that Milestones 3–5 will implement (every change in section 2 changes the
DNA hash), and, from Milestone 2, the editor's project-data schema (section 3) and the
launcher API (section 4).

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

## 3. Project data schema v1 (`openweb-project/1`, Milestone 2)

Project data is GrapesJS 0.23.9 project JSON restricted by `ui/src/project/schema.ts` and
enforced by `validateProject()` before anything reaches GrapesJS. Full rules and limits:
[`security/project-validation.md`](security/project-validation.md).

```
{ assets: [], styles: Rule[], pages: [Page], symbols: [], dataSources: [] }
Page  = { frames: [{ component: Wrapper, id? }], type?: "main", id? }
Wrapper = { type: "wrapper", stylable?, head?: {type:"head"}, docEl?: {tagName:"html"}, components?: Block[] }
Block = { type: OwType, tagName?, attributes?: {id?, "data-ow", …per type}, components? }
Text children = { type: "textnode", content: string } | { tagName: b|strong|i|em|br, components? }
Rule  = { selectors: ["#<existing id>"], style: { <28 allowlisted properties> } }
```

| Type | Tag | Children | Extra attributes |
|---|---|---|---|
| `ow-section` | `section` | flow (no section) | — |
| `ow-container` | `div` | flow (no section) | — |
| `ow-columns` | `div` | 2–4 × `ow-column` | — |
| `ow-column` | `div` | flow (no section, no columns) | — |
| `ow-heading` | `h1`–`h4` | text | — |
| `ow-paragraph` | `p` | text | — |
| `ow-button` | `a` | text | `href` (approved destinations) |
| `ow-image` | `div` (`role="img"`) | none | `aria-label` (plain text) |
| `ow-spacer` | `div` | none | — |
| `ow-divider` | `hr` | none | — |

This JSON is what M3 will store as `DraftRevision.project_json`, which is why it must stay
within the 256 KiB draft-revision limit.

## 4. Development launcher API (Milestone 2, development only)

`shared/launcher-api.ts`. All endpoints are `POST`, `application/json`, same origin.

| Path | Auth | Response `value` |
|---|---|---|
| `/api/session` | body `{launchSecret}` (single use, 120 s) | `{sessionToken, idleTimeoutSeconds}` |
| `/api/status` | Bearer | `{launcher:"development", conductor, network:"loopback-isolated", appInstalled, allowedFunctions, projectPersistence:"not-available"}` |
| `/api/holochain/ping` | Bearer | `{roundTripMs, agentShort, dnaName}` |
| `/api/session/end` | Bearer | `null` |

Errors: `{ ok: false, error: AppError }` with HTTP 400/401/403/404/405/413/415/421/502/503.
