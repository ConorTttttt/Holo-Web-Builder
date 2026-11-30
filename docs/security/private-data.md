# Private data boundaries (Milestone 3)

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
