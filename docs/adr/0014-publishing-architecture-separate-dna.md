# ADR 0014: Publishing architecture: a separate publishing DNA beside the unchanged website DNA

- **Status:** **ACCEPTED** by the owner on 1 December 2026
  (`docs/plan/2026-12-01-milestone-5-implementation-authorisation.md` §2). Implemented in
  Milestone 5: `dnas/publishing/`, app `openweb_publishing`, publishing DNA bundle hash
  `uhC0kWmDqBXtUB8gxlMFlWfhg-xXMtBThuhB1vLe7CE8iXS_ZGTDs`. The website DNA is unchanged
  (`uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I`).
- **Differences between this proposal and the implementation:**
  - the release-ordering rule was added after the stricter-validation investigation
    (ADR 0016);
  - `properties: { protocol: "openweb-publishing/1" }` in the DNA;
  - the coordinator refuses a reused `op_id` with different content (`OP_ID_CONFLICT`),
    and checks the confirmed public identity (`expected_site`);
  - the ADR 0004 own-`CapGrant` delete rule is kept;
  - the launcher installs the app on a **local-only** network by default. Synthetic test
    networks need explicit configuration.
  The text below is the proposal as approved, kept for the record.
- **Supersedes (if approved):** the single-DNA default T03 in `DECISIONS.md` ("One DNA, one
  integrity/coordinator pair"). That default would remain true for the private website
  DNA, and publishing would become a second DNA. This is a deliberate change to an
  approved architecture, so it needs explicit approval.
- **Owner instruction:** M5 authorisation §5–§11 and supplementary §4–§5
  (`docs/plan/2026-12-01-milestone-5-authorisation.md`).
- **Evidence:** Sweettest `experiments/m5-publishing-feasibility/zomes/coordinator/tests/feasibility.rs`
  (F1–F5), real-process test `experiments/m5-publishing-feasibility/real-conductor.test.ts`,
  logs in `.dev/logs/m5/`. Gate report: `docs/milestone-reports/m5-architecture-gate.md`.

## 1. Decision requested

**Recommended: option B, implemented as variant B1.**
- Keep the Milestone 4 website DNA (`site_builder`) **byte-for-byte unchanged**.
- Add a **separate publishing DNA** in its **own installed app**
  (`openweb_publishing`), installed **additively** into the existing conductor **for the same
  agent key**.
- The launcher coordinates the two cells. Publishing **reads** the website cell and
  **writes only** the publishing cell, in one atomic zome call.

## 2. Facts that decide the question (verified in the pinned 0.7.1 sources)

| # | Fact | Source |
|---|---|---|
| H1 | An installed app's roles are fixed. The admin API has no request that adds a role to an installed app; the only in-place change is `UpdateCoordinators` (coordinators only, never integrity). | `holochain_conductor_api-0.7.1/src/admin_interface.rs` |
| H2 | `CellProvisioning::UseExisting` (a role that reuses another app's cell) is **deprecated since 0.6.0-dev.17**: "For calling cells of other apps, use bridge calls." | `holochain_types-0.7.1/src/app/app_manifest/app_manifest_v0.rs:160` |
| H3 | **Uninstalling an app deletes its cell databases** (`remove_cells` then `delete_cell_databases`). | `holochain-0.7.1/src/conductor/conductor.rs:1486-1500` |
| H4 | `install_app` accepts an existing `agent_key` (it must be in the keystore). Only an **identical cell** (same DNA hash **and** agent) is refused (`CellAlreadyExists`). So two apps with different DNAs can share one agent. | `conductor.rs:1234-1300` |
| H5 | The source chain lives in a per-DNA store (`get_dht_store(dna_hash)`; `dump_state(dht_store, agent)`). A second DNA never writes the first DNA's database. | `sweet_conductor.rs:786`, `conductor.rs:3158` |
| H6 | **Each launcher installation gives the website DNA a random network seed** (`openweb-dev-<128-bit hex>`, `state.json`). Every user's website cell therefore has its **own DNA hash and its own network of one**. | `scripts/launcher/holochain-runtime.ts` (`persistentState`) |
| H7 | Changing integrity code, integrity dependencies, `dna.yaml` or the network seed changes the DNA hash, which means a **new cell with a new, empty source chain**. | ADR 0005; CLAUDE.md tripwire |

## 3. Option A: extend the existing website DNA with publishing entry types

**What it would take.** New public entry and link types in `site_builder_integrity` →
new DNA hash (H7) → every installation gets a **new website cell with an empty chain**.

**Why it fails the brief:**
1. **Signed history cannot be carried across.**
   - The M4 chain stays in the old cell.
   - The new cell can receive only *content*: export → import of the latest revision
     (M4 backup). M4 measured that this path moves one revision, no history and no
     signatures.
   - The owner has stated that this is not equivalent (§5, §6).
   - Keeping the old cell installed **alongside** would leave two website DNAs per user, the
     worst of both options.
2. **Releases would be invisible to other agents (H6).**
   - Each installation's website DNA has a private network seed.
   - Records committed there replicate to nobody. To make releases retrievable, the new
     website DNA would need **one shared network seed for everyone**.
3. **A shared website network leaks private activity metadata.**
   - With that shared seed, every peer would receive the **public action metadata of
     every user's private drafts and images** (§8 of the brief): authorship, timestamps,
     entry types, counts and private entry hashes.
   - Today this metadata never leaves the user's own network.
   - Hosting providers (M6) that join to serve releases would become validators of other
     people's private editing activity.
4. **Coupled evolution.**
   - Every future change to the publishing protocol (trust records, attestations,
     schema v2) would change the website DNA again.
   - Each change would break history again (H7).

**Advantages of A:**
- one cell;
- atomic writes spanning drafts and releases;
- validation could reference private revisions directly.

None of these is needed (§5): publishing never writes the website cell, so there is
nothing to make atomic across cells.

## 4. Option B: preserve the website DNA, add a publishing DNA

Three ways to attach a second DNA in 0.7.1:

| Variant | How | Verdict |
|---|---|---|
| **B1: second app, same agent** | `installApp(openweb_publishing, agent_key = existing agent)` beside the untouched `openweb_studio` app | **Recommended.** Additive. Measured (§6). |
| B2: one hApp with two roles, reinstalled | Uninstall `openweb_studio`, install a two-role bundle | **Rejected:** uninstall deletes the website cell's databases (H3). |
| B3: one hApp, website role `UseExisting` | New app whose website role points at the existing cell | **Rejected:** deprecated (H2); adds a cross-app dependency that complicates uninstall; no benefit over B1. |

New installations also use B1 (two apps). That gives one lifecycle for everyone and keeps
the website app identical to M4.

## 5. Architecture under B1

```
 Browser (sandboxed UI) ──typed, authenticated endpoints──▶ Launcher (Node)
                                                             │  read only            │  write (one call)
                                                             ▼                       ▼
                         app "openweb_studio"  (UNCHANGED)          app "openweb_publishing"  (NEW)
                         role site_builder                          role publishing
                         DNA uhC0k1Png…DB67I + per-install seed     publishing DNA + one shared network seed
                         private drafts, revisions, images          PublishedSite, Release (public)
                         network of one (H6)                        PublishBinding (private), SiteReleases link
                                         └──────── same agent key (H4) ────────┘
```

**Identity.**
- Both cells belong to the same agent public key, so a release is signed by the key that
  owns the website chain. Measured: same key, release `author` = website chain author (F2).
- This is **not** a real-world identity (supplementary §4).

**Ownership** is derived from validated action authorship only:
- a `Release` must reference a `PublishedSite` **created by the same author**;
- `previous` must be a `Release` by the same author, of the same site, earlier on the chain;
- `SiteReleases` links must be authored by the site owner and must target their own
  release of that site.
No caller-supplied owner field exists. Measured at the integrity layer with the
coordinator bypassed (F4, F5).

**Private-to-public binding.**
- A **private** `PublishBinding` in the publishing cell records:
  - the private website UUID;
  - the private revision action hash;
  - the public site and release;
  - the operation id;
  - a 32-byte random nonce.
- It survives restarts (F1) and drives recovery:
  - the stable public identity per private website;
  - idempotent retries;
  - stale detection.
- The **nonce** prevents known-content confirmation. The entry hash in the public action
  could otherwise be recomputed by anyone who guessed the other fields.

**Cross-cell coordination; no cross-cell transaction is needed:**
1. The launcher **reads** the selected saved revision and its images from the website cell
   (existing M4 functions).
2. It builds the deterministic export and computes the manifest digest (existing M4 code).
3. It shows the summary, and the person confirms that exact revision and digest.
4. **One** zome call to the publishing cell commits all of the following in a single
   source-chain commit, or nothing (F3):
   - `PublishedSite` (first time only);
   - `Release`;
   - the `SiteReleases` link;
   - `PublishBinding`.

The website cell is never written during publishing (F1: chain byte-identical after
publishing). The atomic unit is therefore one cell.

**Failure points:**
- **Before step 4:** nothing public exists.
- **During step 4:** all or nothing.
- **Response lost after step 4:** the retry with the same `op_id` returns the committed
  result (replay before stale, the M3 rule).

**Network isolation.**
- The website DNA keeps its per-installation seed (unchanged).
- The publishing DNA has **one shared network seed per deployment**. In development and
  tests this is a random loopback-only test seed, on project-owned bootstrap/relay only.
- Peers of the publishing network **never join any website network** (F5: B has no cell of
  A's website DNA, and website hashes are absent from the publishing DHT).

**Hosting providers (M6).**
- A provider joins **only** the publishing DNA. There it can:
  - hold and validate public records;
  - fetch releases;
  - verify the files it serves against them.
- It needs **no access to, or knowledge of, any website DNA**.
- The separation also allows a later trust DNA (ADR 0015) without touching either.

**Upgrade.**
- The publishing app is installed **additively** at first launch of M5. The website app,
  its data directory, `state.json` binding and agent are unchanged.
- No database is migrated, reset or deleted.

**Rollback:**
- **Disable** the publishing app; never uninstall it, because uninstalling deletes its
  database (H3), including the private bindings. Public records may persist on peers.
- The **unmodified M4 launcher** opens a data directory that contains the publishing app.
  Measured: identical websites, revisions, contents and image after the round trip (real
  process test), because M4 only looks up `openweb_studio`.
- A disabled publishing app stays disabled across restarts, and the website is
  unaffected (F1).

## 6. Measured feasibility (synthetic data, isolated, loopback only)

Feasibility DNA (synthetic, **not** the final schema): bundle hash
`uhC0kls171ATWzO0jEx9dUOKOHAByvUL08GeIlqGV3kiiJaTsmQB0` (after `cargo fmt`; the first build, before formatting, was `uhC0kMzr0…`). Website DNA bundle hash unchanged:
`uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I`.

| Test | What was proved | Result |
|---|---|---|
| F1 (Sweettest) | Real M4 WASM builds a history: an image, a website, 5 revisions including a restore. The **full signed chain** (each record's action hash, signature, action and entry) is serialized. Then: restart, publishing app added for the same agent, a release published, a new M4 save, restarts, publishing disabled, restart while disabled, re-enabled. Every M4 revision and image is read back through the M4 coordinator at each step. | **Pass.** Chain identical at every step (after a save, the old prefix is identical and one record is appended). The private binding survives restarts. Retry after rollback replays. |
| F2 (Sweettest) | Identity across cells | **Pass.** Same agent key; different DNA hashes; release author = website chain author |
| F3 (Sweettest) | Atomicity and retries | **Pass.** A fault injected after site / release / link / binding commits **nothing** (chain length unchanged each time). A full publication = 4 records in one commit. Replay with the same `op_id` writes nothing. Stale `expected_previous` → `STALE_PREVIOUS_RELEASE`. Two **simultaneous** publications against the same previous: exactly **one** commits; the other is refused by the conductor (`HeadMoved`). Stable public identity: no second `PublishedSite`. |
| F4 (Sweettest) | Integrity rules with the coordinator bypassed | **Pass.** Refused: wrong schema version, manifest format, digest algorithm, 31-byte digest; a release as site; a site as previous; previous from another site; a link to another site's release; update; delete. The well-formed forged record is accepted (so refusals are about content). |
| F5 (Sweettest, 2 conductors) | Two agents with separate website networks and a shared publishing network | **Pass.** B retrieved A's release after **3.95–4.15 s** (4 runs), with author = A and the digest = the M4 fixture digest. B sees the site's history. A's site draft, revision and image are **not found** in the publishing network. The binding action is visible as metadata, but its **content is not**. B has no cell of A's website DNA. B cannot release into A's site, or link onto it (integrity: "belongs to another agent"). |
| Real process | **Real M4 launcher** + pinned `holochain` 0.7.1 binary create data. Then the same binary installs the publishing hApp for the same agent and publishes. Then the **unmodified M4 launcher** reopens the directory. | **Pass** (10.6–12 s, 3 gate runs + a candidate-binary run). 14 signed website records identical before and after (admin `dumpFullState`). Website cell `uhC0kde8o…`, publishing cell `uhC0ksqsz…`. M4 shows identical websites, 5 revisions, contents and image. `CONDUCTOR_READY`. |

**Measurement notes:**
- **Harness assumption.** The Sweettest batch helper `exchange_peer_info` waits until
  **every** DNA space holds an agent of every conductor. With per-installation website
  networks this can never happen, by design. F5 injects peer info and waits for the
  shared publishing space only; connectivity is then proven by actual retrieval.
- **Dump comparison.** The admin dump re-serializes a `CapGrant`'s listed functions (a
  set) in arbitrary order, so the real-process test compares the action hash, signature
  and action exactly, and the entry after canonical ordering. The entry hash inside the
  signed action already fixes the stored content.
- **Security note.** `dumpFullState` returns capability secrets (of revoked grants too).
  It is admin-only and must never be logged. The test keeps the dumps in memory only.

## 7. Proposed final publishing schema (for approval; NOT committed)

Integrity zome `publishing_integrity`. All records immutable: no updates, no deletes,
except the ADR 0004 own-`CapGrant` delete, which the launcher needs to revoke session
grants.

| Record | Visibility | Fields | Notes |
|---|---|---|---|
| `PublishedSite` | public | `schema_version: u16` | Identity = create-action hash. Owner = validated author. Deliberately **no name** (supplementary §5: no speculative fields; brief §9: unpublished names are not exposed). The website's own files carry its title. |
| `Release` | public | `schema_version: u16`, `site: ActionHash`, `previous: Option<ActionHash>`, `manifest_format: String` (`"openweb-static-site/1"`), `digest_algorithm: String` (`"sha-256"`), `manifest_digest: bytes[32]` | **No locator** (hosting is M6). Format and algorithm are named for crypto agility. |
| `PublishBinding` | **private** | `schema_version`, `nonce: bytes[32]` (CSPRNG), `op_id`, `private_site_id` (UUID), `private_revision: ActionHash` (website DNA), `published_site`, `release` | Never transmitted. The private revision is not validated (it lives in another DNA); its integrity rests on author-only inline validation and the launcher. |
| `SiteReleases` link | public | base `PublishedSite`, target `Release`, empty tag | History via `get_links`. |

**Enforced by every validator** (deterministic; only public dependencies, fetched with
`must_get_*`):
- entry types;
- schema versions;
- format, algorithm and digest length;
- site and previous references:
  - type, same author, same site, earlier sequence;
- link base and target types;
- link author = site author = release author;
- immutability.

**Enforced only by the author:** `PublishBinding` shape and own references.

**Coordinator policy (not distributed invariants)** — another coordinator could do otherwise:
- `op_id` replay and deduplication;
- one `PublishedSite` per private website;
- `expected_previous` stale detection;
- refusing to publish a revision other than the confirmed one.

**Linearity.**
- Integrity guarantees that `previous` is an earlier release of the same site by the same
  author. It does **not**, by default, stop a modified coordinator from creating two
  releases with the same `previous` (a branch).
- **Proposal:** add a `RegisterAgentActivity` rule that uses `must_get_agent_activity`
  (hash-bounded by the action's own `prev_action`, hence deterministic) to require that
  `previous` is the author's latest earlier release of that site.
- This is **not yet prototyped**. The Holochain docs are inconsistent on agent-activity
  retrieval in validation, so it will be measured before any claim is made.
- If it cannot be made reliable, the limitation is documented: "linear per author under
  the official coordinator; branches are detectable (two releases sharing a `previous`),
  not prevented."

**Visibility of invalid records.**
- Holochain 0.7 issues **warrants** for invalid actions, to agent-activity authorities.
- Documentation describes automatic blocking as a future feature.
- Clients must therefore treat validation of fetched records as Holochain's. They must
  not assume an invalid record is globally hidden from every peer.

## 8. Privacy (what publishing makes public)

**Public, permanently** (may persist on peers after files are removed from any host):
- the agent key;
- action timestamps;
- the number and order of releases;
- the site-to-release links;
- the manifest digests.

The digest lets anyone holding the website files confirm that they match. That is the
purpose.

**Not public:**
- private website UUIDs;
- revision hashes;
- project JSON;
- salts and image bytes;
- names;
- paths, credentials, secrets and tokens.

Measured: B cannot obtain the binding content or any website record.

**Known-content confirmation:**
- `PublishedSite` content is identical for everyone, so its hash reveals nothing.
- `Release` content is public by design.
- `PublishBinding` includes a 256-bit random nonce.

**Linkability.**
- The same agent key authors the private website chain and the public releases. Website
  networks are private, so the link between them is visible only to the user's own
  devices.
- Another agent can see that this key published, and when. It cannot see what else this
  key does privately.

## 9. Consequences

**Positive:**
- complete M4 signed history kept, untouched;
- private activity metadata never enters a shared network;
- publishing and trust protocols can evolve without touching the website DNA;
- hosting providers can participate without seeing drafts;
- simple rollback.

**Negative:**
- two apps per installation for the launcher to manage (install, enable, grants, status);
- no validation-time link between a release and the private revision it came from (by
  design; the binding is private);
- two DNAs to version and document;
- uninstalling the publishing app would delete its private bindings (mitigated: disable
  only; never uninstall automatically).

**DNA hashes:**
- Website: unchanged, `uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I`.
- Publishing: new, recorded when the approved schema is committed.

**After approval:**
1. Commit the publishing integrity zome in its own commit `[NEW DNA]`.
2. Coordinator, launcher endpoints and UI follow in separate commits.
3. Move the experiment's tests into the product suite.
