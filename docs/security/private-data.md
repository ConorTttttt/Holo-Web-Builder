# Private data boundaries (Milestones 3–4)

**Private entries hide content, not activity.** This page states what is protected,
what is not, and how it was tested.

## What stays private

| Data | Where | Who can read it |
|---|---|---|
| Website name and id (`SiteDraft`) | private entry, owner's source chain | the owner's conductor |
| Project JSON, names and image references (`DraftRevision`) | private entry | the owner's conductor |
| Image bytes and dimensions (`AssetBlob`) | private entry | the owner's conductor |
| Owner's asset salt (`AssetSalt`) | private entry | the owner's conductor |
| Unsaved edits | browser memory only | that browser tab |

Private entry content is never sent to other peers. Holochain does not publish
`StoreEntry` ops for private entries. `StoreRecord` and `RegisterAgentActivity` ops carry
the action with the entry hidden.

## What peers CAN see (public metadata)

Every action on the owner's chain is published:
- **Author** public key.
- **Timestamp** and **sequence number** of every save, image upload, website creation and
  session grant or revocation.
- **Entry type** (for example "DraftRevision of zome site_builder_integrity").
- **Entry hash.** This is a hash of the content. For revisions and websites the content
  includes random values (`op_id`, UUID), so the hash cannot be used to confirm guessed
  content. For images, the owner's random salt plays the same role (ADR 0010).
- **Previous action hash** (chain order).

From this, a peer can infer **how often and when** someone saves, how many images they
upload, and roughly how active they are. Entry sizes are not in actions, but timing is.
This is **not anonymity**.

## Tested (Sweettest, two agents on one isolated network)

`another_agent_cannot_read_private_drafts_revisions_or_images`, real WASM on two real
conductors:

1. **Connectivity first.** Bob's `get_agent_activity(alice)` from the network contains
   Alice's SiteDraft, revision and AssetBlob actions. So Bob *did* synchronise Alice's
   public metadata, and a failure to read content is not just a failure to connect.
2. **Direct retrieval.** For each of those actions:
   - `get(action_hash, network)` returns the record (found, author Alice, private type)
     with **no entry content**;
   - `get(entry_hash)` and `get_details(entry_hash)` return **nothing**.
3. **Application API.** Bob's coordinator answers `NOT_FOUND` for Alice's site, revision
   list, revision content and image, and his `list_sites` is empty. It only queries his
   own chain.
4. **No cross-agent references.** A revision by Bob referencing Alice's site is refused
   by integrity ("site belongs to another agent"), even through a forged commit. A save
   by Bob referencing Alice's image is refused (`INVALID`).

The UI path adds a layer: the browser reaches only the launcher, which can call only
the nine functions above for the owner's own cell.

## Approved schema fields: AssetSalt, `restored_from`, `op_id` (owner, Milestone 4)

The owner approved these three additions on 30 November 2026. What they are and what they
do and do not protect:

### `AssetSalt`
- **Entropy and randomness.**
  - 32 bytes (256 bits) from the conductor's `random_bytes` host function, which uses the
    operating system CSPRNG.
  - It is generated inside the same atomic zome call as the owner's first image, so it
    exists only if an image exists.
- **Scope and lifetime.**
  - One salt per **agent** (per source chain), shared by all that agent's websites.
  - It never changes: there is no rotation, because changing it would break
    deduplication of already-stored images.
- **Persistence.**
  - A private, immutable entry on the owner's source chain, created once.
  - It is never deleted (entries are immutable) and is lost only with the data directory.
  - Like all conductor data it is **not encrypted at rest** (see "Not claimed").
- **Deduplication.**
  - Every `AssetBlob` includes the salt, so the same image bytes from the same owner
    always produce the same entry, and `put_asset` finds it from action metadata alone
    (the salted entry hash).
  - Duplicates write nothing.
  - Two different owners storing the same image produce different entries: there is no
    deduplication across agents, by design.
- **Resistance to known-content confirmation.**
  - Every action publishes its entry hash.
  - Without the salt, anyone holding a picture could compute the entry hash and check
    whether a given agent stored it.
  - With 256 unknown random bits in the hashed content, that check is infeasible. The
    integrity zome checks only that `sha256` matches the bytes; the salt is opaque to
    validators.
- **Remaining public metadata.** Peers still see that an image was stored: author,
  timestamp, chain position, entry type `AssetBlob`, and an entry hash that is
  meaningless without the salt. Image sizes are not in actions, but timing is visible.
- **Interaction with portable import.**
  - Backups never contain the salt. The format has no field for it, and tests assert that
    exports contain no "salt".
  - An import stores the images under the **importing** agent's own salt, so the same
    picture has different public entry hashes on the two chains (Sweettest
    `another_installation_imports…` asserts this).
  - An imported website therefore cannot be linked to its original through image entry
    hashes.
- **Limitations.**
  - **It does not hide activity, counts or timing.**
  - **It does not protect against anyone who can read the owner's conductor database:**
    the salt is stored there unencrypted.
  - **It does not help against a peer who already holds the owner's private entries.**

### `restored_from` (on `DraftRevision`)
- **Purpose.** Restoring an earlier version creates a **new** revision. Its `parent` is
  the current latest; `restored_from` points to the restored revision. History is never
  rewritten, and the UI can say "restored from …".
- **Validation.** It runs on the author only: it must be an earlier `DraftRevision` by
  the same author, **of the same website**.
- **Privacy.** It is inside the private entry; peers cannot see it.
- **Limitations.**
  - It is an action hash, so it is meaningless in another DNA or for another agent.
  - It is **not exported** in backups (one revision, no history).

### `op_id` (on `DraftRevision`)
- **Purpose.** An idempotency key (128 random bits, 22 base64url characters) chosen by
  the browser for each save attempt. A retried save after a lost response is recognised
  as `replayed` instead of creating a duplicate (ADR 0011).
- **Privacy.** It is private content, and random, so it also randomises the revision's
  entry hash (no known-content confirmation).
- **Scope** (M4, ADR 0013).
  - A replay is recognised among the revisions committed after the save's expected
    parent, plus that parent. A genuine retry always lands there, because it re-sends
    the same parent.
  - Reusing an `op_id` from an older, non-adjacent save is no longer detected. It would
    need a buggy client reusing a 128-bit random value, and would only mislabel that
    client's own history.
- **Limitations.**
  - Not exported.
  - Not validated for uniqueness by integrity, since that would require reading the
    whole chain on every commit.

## Exports (Milestone 4)
- **Editable backups contain only:** the website name, the project JSON and the image
  bytes, plus their sizes and SHA-256 values. They contain no keys, signatures, hashes,
  ids, salts, timestamps, tokens or database files.
- **Website files contain only:** the page, its styles and images.
- **Tests:** both are scanned in tests for agent keys, hashes, salts, tokens, paths and
  dates (Vitest and Playwright).
- **Exporting writes nothing** to the source chain and **creates no DHT records**: it
  only reads.

## Not claimed
- **Encryption at rest.** None. Conductor databases under `.dev/` are plain SQLite plus
  a Lair keystore (encrypted with a development passphrase stored in the same directory,
  mode 0600). Anyone with access to the user's account can read drafts.
- **Secure deletion.** None. Nothing is deleted. A Holochain `Delete` would only mark a
  record, and our rules forbid it anyway.
- **Anonymity.** None. See the public metadata above.
- **Protection against a malicious conductor host or modified coordinator on the owner's
  own machine.** Out of scope. Content rules run in the owner's own validation.

## Executable content and tracking
- **Images.** Images are accepted only as PNG, JPEG, WebP or GIF with a complete,
  bounds-checked container structure:
  - no trailing bytes, so a "polyglot" PNG with HTML appended is refused;
  - SVG and HTML are refused;
  - the declared type must equal the sniffed type.
  They are displayed from `blob:` URLs created with the sniffed image MIME type, as CSS
  backgrounds. Bytes are never parsed as HTML, and `X-Content-Type-Options: nosniff` and
  the CSP still apply.
- **Project JSON.** The ADR 0008 validator runs in the browser and launcher before saving,
  and again on every load in both places. Remote images, URLs in images, `url()`,
  `@import` and scripts are all refused. The CSP (`img-src 'self' data: blob:`,
  `connect-src 'self'`) blocks external loads even if markup slipped through. Browser
  tests fail on any request that leaves 127.0.0.1, in every suite.

## Publishing (Milestone 5)

**What becomes public when a person records a release** (publishing network peers only;
ADR 0014, `formats/publishing-protocol.md`):
- the `PublishedSite` record (no content) and the `Release` record:
  - public website id;
  - previous release;
  - manifest format and digest algorithm;
  - **the SHA-256 fingerprint of the website's file list**;
- the `SiteReleases` link;
- public action metadata of every publishing action:
  - the **publisher's agent key**;
  - **timestamps**;
  - chain sequence numbers;
  - the existence, but not the content, of private `PublishBinding` entries.

**What never becomes public** (tested: Sweettest two-agent tests, Playwright
evidence scan):
- private website UUIDs;
- private revision hashes;
- project JSON;
- website names;
- image bytes and salts;
- local paths;
- credentials, secrets and tokens.
The private binding (`PublishBinding`) stays on the author's chain. Another agent sees its
action, never its content.

**Known-content confirmation review:**

| Hash that becomes public | Could someone confirm a guess? | Mitigation |
|---|---|---|
| `PublishBinding` entry hash (in its public action) | Without a nonce: yes, by guessing private site id + revision + op id | 32-byte CSPRNG nonce: no |
| `PublishedSite` entry hash | Identical content for everyone (`{schema_version: 1}`), so it reveals nothing | — |
| `Release` content | Public by design | — |
| **The manifest fingerprint** | **Yes**: anyone holding candidate website files (e.g. a copy, or a guess built from a template plus a name) can check whether a release declares exactly those files | **Residual, by design.** Matching files is the purpose of the fingerprint. Release only websites you intend to make public: until it is hosted, a release still lets anyone with the exact files confirm what you released |

**Same agent key across networks.**
- The publishing key is the same agent key that signs the person's private website
  chain (ADR 0014).
- The website network is private to the installation, so today no stranger sees both.
- **Separate networks are not cryptographic unlinkability.** Anyone who ever sees both,
  such as the person's own future devices, a backup, or a future shared website network,
  can link private activity to public releases.
- A separate publishing key is possible later, together with the open identity-recovery
  and rotation decision.

**Permanence.**
- Release records are immutable and may remain on peers indefinitely.
- Removing website files from a host later does not remove the release record, which
  keeps declaring that those files were released.
- OpenWeb Studio does not promise anonymity or removal.

**Disabling or rollback** disables the publishing app. It never uninstalls it:
uninstalling deletes the private bindings (`database-transition.md`).
