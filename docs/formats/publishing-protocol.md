# Publishing protocol `openweb-publishing/1`

_Status: implemented in Milestone 5. Decisions:
[ADR 0014](../adr/0014-publishing-architecture-separate-dna.md) (separate DNA),
[ADR 0016](../adr/0016-release-ordering-validation.md) (release ordering),
[ADR 0015](../adr/0015-authenticity-extensibility.md) (future authenticity records).
Verification: [`release-verification.md`](release-verification.md)._

This document is written so that an **independent application** can join a publishing
network, read releases and verify website files without OpenWeb Studio's editor.

## 1. Identifiers and verification context

| Identifier | What it is | Form |
|---|---|---|
| **Publishing network** | The publishing cell's DNA hash. It is derived from the publishing DNA bundle (integrity code + `properties`) **and** the network seed. Agents with different seeds are on different networks. | `uhC0k…` (53 chars) |
| Publishing DNA bundle hash | The bundle without a network seed: identifies the protocol implementation | `uhC0kWmDqBXtUB8gxlMFlWfhg-xXMtBThuhB1vLe7CE8iXS_ZGTDs` (M5) |
| **Public website** | The create-action hash of a `PublishedSite`. Its **owner** is that action's author. | `uhCkk…` |
| **Release** | The create-action hash of a `Release` | `uhCkk…` |
| **Publisher** | An agent public key (Ed25519). A *cryptographic* identity: it is **not** a person, an organisation or a domain. | `uhCAk…` |
| Content fingerprint | SHA-256 of the canonical `openweb-manifest.json` bytes of `openweb-static-site/1` website files | 64 lowercase hex |

**The verification context** needed to identify a release unambiguously is:

> **(publishing network, public website, release)** and, where known, **(publisher)**.

- A release hash is unique, but it is only meaningful with the network it was retrieved
  from.
- "Same files" (same fingerprint) never means "same website": identical content
  released by two agents gives two different public websites and two publishers.

**Networks:**
- **Development default:** each installation has a *local-only* publishing network
  (`openweb-publishing-local-<random>`). No other agent can reach it.
- **Synthetic test networks:** `openweb-publishing-test-<random>`, explicitly configured
  with `--publishing-network` and a project-owned loopback bootstrap.
- **No public network** is configured, and none is allowed while the conductor
  advisories are open.

## 2. DNA

| Item | Value |
|---|---|
| DNA name | `openweb_publishing` |
| `properties` | `{ protocol: "openweb-publishing/1" }` |
| Integrity zome | `publishing_integrity` |
| Coordinator zome | `publishing` (does not affect the DNA hash) |
| App | `openweb_publishing`, role `publishing`. A separate app from the website app `openweb_studio`; same agent key. |

## 3. Records (all immutable)

### `PublishedSite` (public)
```text
schema_version: u16 = 1
```
- Identity = create-action hash.
- **No name, no locator, no private data.**

### `Release` (public)
```text
schema_version:   u16 = 1
site:             ActionHash      the author's own PublishedSite
previous:         Option<ActionHash>  the author's latest earlier release of the same site; None only for the first
manifest_format:  String = "openweb-static-site/1"
digest_algorithm: String = "sha-256"
manifest_digest:  bytes[32]       SHA-256 of the canonical manifest
```
- No hosting locator: hosting is a later milestone.

### `PublishBinding` (PRIVATE: author's chain only, never transmitted)
```text
schema_version:   u16 = 1
nonce:            bytes[32]  CSPRNG; prevents known-content confirmation via the public entry hash
op_id:            String (22 base64url chars)  client operation id: same id => same publication
private_site_id:  String (UUID v4) the private website (website DNA)
private_revision: ActionHash       the private saved revision whose files were released
published_site:   ActionHash
release:          ActionHash
```

### Link `SiteReleases` (public)
- Base: `PublishedSite` action.
- Target: `Release` action.
- Empty tag.
- It is a **discovery index**, not the source of truth for ordering (§4).

Serialization: MessagePack (Holochain `SerializedBytes`, field names as above).

## 4. Validation rules

**Run by every validator:**
1. Entry types only from the list above. **No updates. No deletes**, except the author
   deleting their own `CapGrant` (session capability revocation, ADR 0004).
2. `Release`:
   - `schema_version == 1`, `manifest_format == "openweb-static-site/1"`,
     `digest_algorithm == "sha-256"`, `len(manifest_digest) == 32`;
   - `site` is a `PublishedSite` create by the **same author**, earlier on the chain;
   - if `previous` is present: it is a `Release` by the same author, earlier on the chain,
     of the **same site**.
3. `SiteReleases`:
   - the base is a `PublishedSite` and the target a `Release`, both by the link author;
   - the target belongs to that base;
   - the tag is empty.
4. **Ordering** (agent-activity authorities, and the author's inline validation):
   - walk the author's chain from the release's `prev_action` down to its anchor (the
     `previous` release, or for a first release the site's creation);
   - no other release of the same site may lie in between.
   - It is deterministic (hash-bounded); missing data gives "unresolved", never "invalid".

**Run by the author only** (private content): `PublishBinding` shape (nonce 32 bytes, op
id, UUID) and its own references.

**Not distributed invariants** — these are coordinator policies of OpenWeb Studio:
- one `PublishedSite` per private website;
- `op_id` replay, and refusing the same `op_id` with different content;
- `expected_site` and `expected_previous` checks;
- never publishing an unconfirmed revision.

**Not guaranteed:**
- Global linearity against a modified conductor that skips inline validation. Such a
  release is invalid at agent-activity authorities (warrant), but record authorities may
  still serve it. Verifiers detect conflicts (two releases with the same `previous`).
- That an observer sees the **latest** release: visibility is partial and eventual.

## 5. Coordinator API (`publishing` zome; OpenWeb Studio's implementation)

| Function | Input → output | Writes |
|---|---|---|
| `publish` | `{op_id, private_site_id, private_revision, expected_site?, expected_previous?, manifest_digest}` → `{site, release, previous, committed_at, replayed}` | **One atomic commit:** [site] + release + link + binding. Errors: `STALE_RELEASE`, `SITE_MISMATCH`, `OP_ID_CONFLICT`, `INVALID`. |
| `my_publication` / `my_publications` | owner's private view (bindings + releases, incl. private revision) | — |
| `get_release(hash)` | validated `Release` record from the network, or None | — |
| `site_info(hash)` | `{site, author, created_at}` | — |
| `site_history(site)` | releases linked from the site, `unavailable` count, `truncated` (max 1,000) | — |
| `release_receipts(release)` | distinct **other** agents that signed a validation receipt | — |

**An independent verifier** needs only:
- `get_release`, `site_info` and `site_history`, or an equivalent coordinator;
- the integrity zome, because the DNA hash must match.

## 6. Versioning and future evolution

- **New fields or rules** → a new integrity zome → a new DNA hash → a **new publishing
  network**. Old releases stay on the old network and stay verifiable there.
- **Version markers:**
  - entries carry `schema_version`;
  - the DNA carries `protocol` in its properties;
  - releases name their manifest format and digest algorithm.
  A verifier refuses unknown values instead of guessing.
- **Website files:** a new `openweb-static-site` version needs a new `manifest_format`
  value **and** a new DNA, because this DNA accepts only `/1`.
- **Out of scope for this protocol**, by design (ADR 0015):
  - domains, organisations and credentials;
  - key rotation, ownership transfer and revocation;
  - hosting;
  - security assessments and reports.
  Future protocols reference a `PublishedSite` and/or `Release` from their own networks.
- **Project format:** `.openweb` is unchanged by M5. Future editable-format versions
  follow `project-backup.md` §8, and are independent of this protocol.
