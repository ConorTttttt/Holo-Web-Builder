# Milestone 5 report: verifiable decentralised publishing

- **Date:** 1 December 2026
- **Status:** complete; awaiting your review. **Milestone 6 has not been started.**
- **Checkout:** `/mnt/holochain/openweb-studio`.
  - Branch `milestone-5-publishing`: local; not merged; nothing pushed.
  - `main` = M4, tag `m4-portability-and-export`.
- **Earlier phase:** the architecture gate report, `m5-architecture-gate.md`.
- **Host:** Ubuntu 26.04.1 x86_64, 12 cores, 30 GiB RAM, Nix 2.25.4, Google Chrome 153
  (system, sandbox on).

## 1. Executive summary

**A person can now record a signed public release of one saved version of a website,
and anyone with the release can check website files against it.** Nothing is hosted.

**What the owner sees (Publish):**
1. Choose a **saved** version. Unsaved edits are never included, and never saved
   silently.
2. Review exactly what will be released:
   - the fingerprint;
   - the public website identity;
   - the release it replaces;
   - the publishing key and network;
   - a plain-language explanation of what becomes public, and of the fact that it may
     stay public.
3. Tick an explicit confirmation, then press **Record release**.

**Statuses are never conflated:**
- "Release recorded."
- "Waiting for another peer to receive this release." / "Received by N other peers"
  (signed validation receipts).
- "Your website is not hosted yet."
- "Publisher identity has not been independently verified."

**Release history** separates public releases from private saved versions, and lets the
owner export the files of any release.

**What happens underneath (ADR 0014, accepted):**
- **The M4 website DNA is byte-identical.** Hash `uhC0k1Png…DB67I`, the same private
  per-installation networks, the same agents.
- **Releases live in a separate publishing DNA and app** under the same agent key. That
  app is installed **additively**: never by uninstalling, which in Holochain 0.7.1 deletes
  databases.
- **One publication = one atomic commit** in the publishing cell. The website cell is
  only read.
- **Bound confirmation.** The launcher regenerates the website files itself and binds the
  confirmation to the exact saved version, files, fingerprint and public identity.

**Release ordering is now an integrity rule** (ADR 0016):
- Duplicate, stale and repeated-first releases are refused at the integrity layer, with
  the coordinator bypassed. They are refused even if the publication link is missing.
- Measured costs: normal publishing has no overhead. The worst case is linear (about
  1 ms per publishing action since the previous release). A newly joining validator
  catches up slowly (about 0.5 s per release).
- No global linearity is claimed. Verifiers still detect conflicts.

**Independent verification** (`openweb-release-verification/1`, ADR 0017):
- **Where it runs:** in the UI, in a CLI and as a library, independent of the editor.
- **What it reports:** 8 separate properties. Domain, identity, organisation,
  credentials, revocation and safety are always "Not checked".
- **Cloned files.** Identical files published by another key verify as identical but
  are **refused** as the expected website.
- **Unknown publishers.** A valid release from a key nobody named is never called
  "authorised".

**Proven with real conductors:**
- Two independent agents on an isolated synthetic test network: B retrieves A's release
  in about 1 s in the UI suite, and about 4 s after B was offline.
- B verifies separately supplied files. One altered byte fails.
- B never sees A's websites.
- Offline in a network namespace.
- After an M4 → M5 upgrade **run against the original M4 launcher code**, the entire M4
  signed chain is an unchanged prefix, and M4 still opens the data.

**Found and fixed in M5:**
1. **Dialogs closed when a file input fired its bubbling `cancel` event.** This affected
   the M4 Import dialog too.
2. **Two credential-handling slips of my own,** both synthetic and dead, both recorded
   (§13):
   - an admin dump written to a log at the gate;
   - a launch link captured in a log.
   A credential-shape scanner now checks every artifact on every verification run.
3. **An unrevoked grant in a feasibility test.** The test now revokes it.
4. **Unclear verification wording** ("Confirmed" next to "Conflicting histories"):
   replaced by "None observed".

**Still open:**
- **The conductor advisories** (`noq-proto` 1.2.0, SQLite 3.46.1, UDP wildcard bind)
  are **not resolved**. An official stable 0.7.x is awaited; the self-built candidate is
  not adopted.
- **Public networks** remain prohibited.

## 2. Acceptance criteria

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | Architecture reviewed and approved | ✅ | Gate report; your approval (`docs/plan/2026-12-01-milestone-5-implementation-authorisation.md`); ADR 0014/0015 accepted |
| 2 | M4 data and revision history preserved | ✅ | Sweettest F1 (feasibility); `m5-upgrade.test.ts` against the original M4 launcher: M4 chain an unchanged prefix (byte-exact action, signature, entry); M4 reopens the data; website DNA hash asserted at steps 02 and 29 |
| 3 | Editable project archives compatible | ✅ | No format change; Vitest 75 hostile + valid archives; Playwright portability import (host + offline) |
| 4 | Deterministic exports functional | ✅ | Fixture regeneration byte-identical (step 09); release fingerprint = "export last saved version" fingerprint (Playwright) |
| 5 | Explicit signed public release | ✅ | Playwright: review → tick → Record (keyboard); Sweettest publish |
| 6 | Cancel creates no public records | ✅ | Playwright: review → Cancel/Escape → history still empty; prepare writes nothing (unit test) |
| 7 | Public site ownership established | ✅ | Owner = author of `PublishedSite`; same author required for release, previous and link (Sweettest) |
| 8 | Unauthorised release fails integrity | ✅ | Sweettest: B's release into A's site, B's link onto A's site → "belongs to another agent" |
| 9 | Invalid references and links rejected | ✅ | Sweettest: 8 malformed releases, cross-site previous, missing site (commit refused), wrong-site link, tagged link, base not a site |
| 10 | Published records not silently rewritable | ✅ | Update / delete / delete-link invalid; branch and stale predecessor refused (ADR 0016) |
| 11 | Private content inaccessible to others | ✅ | Sweettest (binding content, private revision not retrievable; B has no website cell of A); Playwright: B lists no websites; evidence holds only public ids |
| 12 | Private ids and credentials not disclosed | ✅ | Evidence scan (Playwright); diagnostic-data tests; artifact and git-history scans: 0 findings |
| 13 | A second agent retrieves the release | ✅ | Sweettest two-agent; Playwright B (≈1 s); after B was offline (4.2 s) |
| 14 | Independent file verification succeeds | ✅ | Playwright B "Website files match the authorised release."; CLI on committed fixtures (step 22) |
| 15 | Modified files fail | ✅ | Playwright altered ZIP; Vitest altered / missing / unexpected / manifest manipulation; CLI altered fixture |
| 16 | Retries safe | ✅ | Sweettest replay (also after restart), `OP_ID_CONFLICT` for the same id with other content; launcher confirm replay; ambiguous outcome → retry reconciles |
| 17 | Interrupted publication recovery tested | ✅ | Experiment F3 (fault after each of 4 writes → nothing); Sweettest last-write failure; Playwright SIGKILL during confirm → atomic, linear, old confirmation refused |
| 18 | Concurrent publication tested and documented | ✅ | Sweettest 4 windows × 3 rounds → 1 each; Playwright 2 windows (stale → review again) and simultaneous API confirmations (1 OK, 1 `CONFLICT`) |
| 19 | Local commit vs peer receipt distinguished | ✅ | "Release recorded" / "Waiting for another peer…" / "Received by N other peers" from signed validation receipts (Sweettest + Playwright, receipts 0 while B offline) |
| 20 | Release history available | ✅ | Dialog history: latest known, timestamps, fingerprints, peer status, export files; verifier historical / latest known |
| 21 | Publishing vs hosting distinguished | ✅ | "Your website is not hosted yet." in review, done and status bar ("not hosted"); no hosting state exists |
| 22 | Existing security controls effective | ✅ | All M2–M4 launcher, auth-regression, security, CSP, sandbox and import suites pass (§12); new endpoints: exact keys, separate grant, read-only website access |
| 23 | Regression tests pass | ✅ | `verify-m5.sh` (§12) |
| 24 | Documentation and inventories updated | ✅ | §16 |
| 25 | Unrelated projects unaffected | ✅ | §15 |

**Additional demonstrations requested** (M5 implementation §16):
- exact M4 DNA;
- full signed history;
- the separate app;
- non-destructive install and rollback;
- transaction recovery;
- ordering semantics;
- conflicting histories reported;
- verification context;
- unexpected publishers and websites rejected;
- historical releases;
- no phishing claims;
- diagnostics;
- network isolation.

All are evidenced in §§3–14.

## 3. Final publishing architecture

```
 Browser (sandboxed UI) ── typed, authenticated endpoints ──▶ Development launcher (Node)
     │ never sees keys, cells, tokens                          │ reads only                      │ ONE atomic write
     │                                                        ▼                                  ▼
     │                         app openweb_studio (UNCHANGED)          app openweb_publishing (NEW)
     │                         website DNA uhC0k1Png…DB67I             publishing DNA uhC0kWmDq…ZGTDs
     │                         private drafts, revisions, images       PublishedSite, Release (public)
     │                         per-installation private network        PublishBinding (private), SiteReleases
     │                                         └──── same agent key ────┘  local-only network by default;
     └─ Verify: files read in the browser; evidence from the publishing cell   synthetic test network by flag
```

**ADRs:**
- 0014: separate DNA, accepted;
- 0015: authenticity extensibility, accepted in principle;
- 0016: release ordering, accepted;
- 0017: verification semantics, accepted.

**Specifications:** `docs/formats/publishing-protocol.md`,
`docs/formats/release-verification.md`.

**Lifecycle:**
- `publishing.json` is written first, then the additive install, enable and grant.
  Repeated starts do not reinstall. Partial installs recover.
- A data directory bound to another publishing DNA or network is refused without any
  change.
- `--publishing disabled` disables the app (data kept). **No code path uninstalls.**

## 4. DNA hashes and data preservation

| DNA | Bundle hash | Change |
|---|---|---|
| Website `site_builder` | `uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I` | **none** (asserted at the start and end of verification; reproducible at another path) |
| Publishing `openweb_publishing` | `uhC0kWmDqBXtUB8gxlMFlWfhg-xXMtBThuhB1vLe7CE8iXS_ZGTDs` | **new** (commit `c1d16ac` [NEW DNA]; reproducible at another path) |

**Each installation's network identity also depends on its seed:**
- the website network: per-installation (unchanged);
- the publishing network: local-only by default, or an explicit synthetic test seed.

**Preservation evidence** (all synthetic):

| Test | What was compared | Result |
|---|---|---|
| Real M4 launcher → M5 launcher (`m5-upgrade.test.ts`) | Full signed website chain via admin dump, in memory only: action hash, signature and action exactly; entry canonicalized | M4 chain = unchanged prefix. Only launcher session `CapGrant` / `Delete` pairs are appended, as on every launcher start since M2. Websites, 5 revisions, contents and image identical through M5, restarts, partial-install recovery and **rollback to the M4 launcher** |
| Feasibility F1 (Sweettest) | Same, through publish, restarts, disable / enable | identical |
| Candidate conductor round trip (gate) | pinned → candidate → pinned | identical |

## 5. Final entry schemas

The full specification is `publishing-protocol.md`.

**`PublishedSite`** (public): `schema_version: u16 = 1`.

**`Release`** (public):
- `schema_version: u16 = 1`;
- `site: ActionHash`;
- `previous: Option<ActionHash>`;
- `manifest_format = "openweb-static-site/1"`;
- `digest_algorithm = "sha-256"`;
- `manifest_digest: [u8; 32]`.

**`PublishBinding`** (**private**):
- `schema_version`;
- `nonce: [u8; 32]`;
- `op_id`;
- `private_site_id` (UUID);
- `private_revision`;
- `published_site`;
- `release`.

**Link `SiteReleases`:** site → release, empty tag.

**DNA properties:** `{ protocol: "openweb-publishing/1" }`.

## 6. Release ordering investigation (ADR 0016)

**The rule:** a hash-bounded `must_get_agent_activity` walk from the release's
`prev_action` down to its anchor (`previous`, or the site's creation). No other release of
the same site may lie in between.

**Correctness, with the coordinator bypassed** — all as expected:
- first and sequential releases accepted;
- a repeated first release refused;
- a duplicate predecessor refused;
- a stale predecessor refused;
- a cross-site predecessor refused;
- interleaved sites accepted;
- **unlinked** releases still count;
- the same-commit site + first release accepted;
- a missing dependency refuses the commit;
- a late-joining authority integrates with 0 invalid ops;
- concurrent attempts: one commits.

**Cost** (p50 latency per release commit; control = the same DNA without the rule):

| History | Next same-site release | After n/5 other-site releases | First release of a site created before all |
|---|---|---|---|
| 10 | 15 → 15 ms | 16 → 18 ms | 13 → 49 ms |
| 100 | 18 → 18 ms | 20 → 40 ms | 17 → 241 ms |
| 500 | 23 → 24 ms | 25 → 135 ms | 24 → 1,049 ms |

**Propagation to a second agent** (control / rule):
- The next release was seen by B in 1.9–3.1 s, about the same with and without the rule.
- Backlog catch-up for a validator that newly joins:
  - 30 releases: 4.0 s vs 48 s;
  - 100 releases: 3.0 s vs 63 s;
  - 300 releases: 2.5 s vs 165 s.
- It always converged, with 0 invalid ops.

**Decision: adopted.** The limits are documented: no global linearity against modified
conductors (warrants and detection only), and slow catch-up for new validators.

## 7. Publication transaction and recovery

| Case | Result |
|---|---|
| Fault after the site, release, link or binding write (experiment F3) | nothing committed each time |
| Failure at the last write of the **production** coordinator (invalid binding) | nothing committed |
| Lost response, then retry with the same op id (also after a conductor restart) | replay, nothing written twice |
| Same op id, different digest, revision or website | `OP_ID_CONFLICT`, nothing written |
| Stale previous release / changed public identity | `STALE_RELEASE` / `SITE_MISMATCH`; "Review again" |
| Launcher SIGKILL during confirm (Playwright) | the release committed atomically **or** not at all (this run: 1); history linear; the dead confirmation is refused (`CONFIRMATION_EXPIRED`); a new review continues from the true latest |
| Timeout or lost connection to the conductor | `PUBLISH_OUTCOME_UNKNOWN` → "Check and try again" sends the **same** confirmation and op id (unit test) |
| 4 windows × 3 rounds (Sweettest) | exactly 1 commit per round; others `HeadMoved` / `STALE_RELEASE` |
| Two editor windows (Playwright) | the window with the older review is refused (session, then stale) and recovers by reviewing again |
| Simultaneous API confirmations (Playwright) | `OK` + `CONFLICT`; history linear |
| Old releases | immutable (update and delete invalid); re-releasing earlier content creates a new record |

## 8. Independent peer verification

**Agents A and B:**
- separate launchers, state directories, keystores and agents;
- **separate private website networks**;
- one synthetic publishing test network on a project-owned loopback bootstrap.

**Retrieval and validation:**
- **Connectivity:** B retrieves A's release through its own publishing cell. That is a
  network `get`, which returns only validated records.
- **Receipt:** A then shows "Received by 1 other peer", from B's signed validation
  receipt.

**Verification by B** (UI, files never leave B's browser):

| Supplied | Conclusion |
|---|---|
| A's exported files, expected site + publisher | **files match the authorised release** (properties 1–8 confirmed, 6 future properties "Not checked") |
| One altered byte in `index.html` | files do NOT match |
| Expected publisher = another key | release not authorised (`WRONG_PUBLISHER`) |
| Expected website = another site | release not authorised (`WRONG_WEBSITE`) |
| No expectation | "match a signed release, but nothing shows whose website this is" |
| After A's second release, the first release's files | match, but **"Older release"** (historical) |

**Also:**
- **Offline peer:** a release recorded while B was offline reached B 4.2 s after it came
  back. A's receipts were 0 meanwhile.
- **Isolation:** B lists no websites of A. Evidence holds only release and site ids,
  author, digest and times.

**Representative synthetic release record** (`ui/tests/fixtures/verification/`, from a
real two-agent run; verified by Vitest and by the CLI at step 22):

```json
{ "protocol": "openweb-release-evidence/1", "source": "holochain-agent",
  "network": { "protocol": "openweb-publishing/1", "publishingDna": "uhC0klUcFyyr26aVa5wbEPqHGWYbQaGthjHhpSiRDHWuis0CQAiG2" },
  "release": { "release": "uhCkkfmEAFjRmCog0sCxhOlEGJOV6FAO3IuQeWPcbkpJHU8Wy31mY",
               "site": "uhCkkYq46-58bj0t7xGfPxgbRkUvGAIBBewN4Kfnyw0Thfrek0J9T", "previous": null,
               "author": "uhCAkMTijC3bX_zuP_eo_Pt8QWNDHIcvjJBtW40bKV6r6y9FNVp__", "schemaVersion": 1,
               "manifestFormat": "openweb-static-site/1", "digestAlgorithm": "sha-256",
               "manifestDigest": "5f9f153caa816b516b864d6b82716ef3140f3a88a16a189ef0229ca9b421cf58", … } }
```

## 9. Ownership and integrity validation results

**Sweettest `dnas/publishing/.../tests/publishing.rs`: 10 tests.** Each refusal below was
proven with a test-only coordinator that bypasses every coordinator check.

**`Release` refusals:**
- schema version 2;
- manifest format `/2`;
- algorithm `md5`;
- 31- and 33-byte digests;
- site = a release; previous = a site;
- a non-existent site (commit refused);
- a previous release from another site.

**Other refusals:**
- a repeated first release, a duplicate predecessor and a stale predecessor;
- links: a wrong-site target, a tagged link, a base that is not a site;
- deleting a link, updating a release, deleting a release or a site;
- `PublishedSite` schema 9;
- bindings: a short nonce, a bad op id, a site that is a release;
- another agent's release into, or link onto, a site.

**Accepted:** a well-formed forged release, which shows the refusals above are about
content.

## 10. Privacy findings (`security/private-data.md`)

**Public:**
- the public website id and release records;
- the **fingerprint**;
- the **publisher key**;
- **timestamps** and chain positions;
- the existence of private binding actions.

**Never public:** private ids, revisions, project data, names, images, salts, paths,
credentials. Tested.

**Known-content review:**
- The binding hash is protected by a 256-bit nonce.
- The site record content is identical for everyone.
- **The fingerprint is a residual by design.** Anyone holding candidate files can
  confirm them.

**Same key on two networks:** linkable by anyone who sees both. Separate networks are
**not** unlinkability, and the review dialog says so.

**Permanence:** releases may remain after the files are removed from a host. Stated in
the UI.

## 11. Authenticity and anti-phishing limitations

**Content integrity alone does not stop phishing:**
- A cloned copy of a legitimate website verifies as identical files.
- Only an *expected* website or publisher distinguishes the original. Tested:
  "files copied onto an unauthorised website".
- M5 has no domain binding and no browser integration.

**The verifier:**
- never shows "Website secure", "Phishing protected" or "Verified business" (tested);
- reports domain, identity, organisation, credential, revocation and safety as
  "Not checked";
- always says "Publisher identity has not been independently verified."

**Further reading:**
- the threat model §6: 22 threats with their M5 status;
- `research/openweb-trust.md` §6: integration points for domain attestations, VCs,
  organisation identity, rotation, transfer, revocation, compromise, expiry, browser
  verification and threat intelligence. None is implemented.

## 12. Test commands and actual results

Final run: `nix develop -c bash scripts/verify-m5.sh`. Logs: `.dev/logs/verify-m5/`.

**Result: 28 of 29 steps exited 0 on the first run. Step 21 failed. Its rerun (21b),
after the fix below, exited 0.** Total ≈ 17.6 min of steps (plus 104 s for the rerun).
A step exiting 0 does **not** resolve any advisory (§15).

| Step | Exit | Wall | Peak RSS | Result |
|---|---|---|---|---|
| 01 build hApps | 0 | 1 s | 135 MB | both built |
| 02 DNA hashes | 0 | 0 s | 18 MB | website `uhC0k1Png…DB67I` (unchanged), publishing `uhC0kWmDq…ZGTDs` (asserted) |
| 03 DNA reproducible | 0 | 18 s | 463 MB | **both** DNAs identical from a clean `git archive` rebuild at another path |
| 04 Sweettest | 0 | 351 s | 4.4 GB | **46 passed:** publishing 10, persistence 16, import 3, lookup 4, ping 4, integrity 9; 0 failed |
| 05 typecheck | 0 | 4 s | 533 MB | scripts + shared + ui (strict): 0 errors |
| 06 cargo fmt | 0 | 0 s | 41 MB | product and experiment clean |
| 07 clippy (`-D warnings`) | 0 | 1 s | 135 MB | 0 warnings (6 zome crates) |
| 08 Vitest | 0 | 2 s | 195 MB | **473 passed** in 16 files |
| 09 fixtures stable | 0 | 1 s | 96 MB | regenerated M4 fixtures byte-identical |
| 10 UI build | 0 | 3 s | 533 MB | built |
| 11 Playwright (host, all projects) | 0 | 116 s | 710 MB | **67 passed, 3 skipped** (offline-only checks), 0 failed, 0 flaky |
| 12 contract + M4→M5 upgrade | 0 | 45 s | 723 MB | **9 passed:** contract 7, upgrade 2 |
| 13 smoke host ×2 | 0 / 0 | 6 s | ≤ 463 MB | 17/17 checks each; known UDP WARN (F6) |
| 14 smoke netns ×2 | 0 / 0 | 8 s | ≤ 472 MB | 17/17 each; known UDP WARN |
| 15 auth regression host | 0 | 39 s | 280 MB | 10 cycles, 30/30 explicit rejections, 0 timeouts |
| 16 auth regression netns | 0 | 40 s | 280 MB | same |
| 17 launcher netns | 0 | 17 s | 697 MB | 10/10 |
| 18 persistence offline | 0 | 52 s | 729 MB | 13/13; only `lo`; external TCP ENETUNREACH, DNS failed |
| 19 portability offline | 0 | 30 s | 670 MB | 11/11 |
| 20 **publishing offline** | 0 | 44 s | 681 MB | **12/12**, two agents, loopback only |
| 21 feasibility + ordering | **1** | 131 s | 3.0 GB | feasibility 4/4 and ordering O1–O4 4/4 passed; **real-process feasibility test failed** (see below) |
| **21b rerun** | **0** | 104 s | 2.5 GB | 4/4 + 4/4 + 1/1 |
| 22 verifier CLI on fixtures | 0 | 0 s | 84 MB | "Website files match the authorised release" (8 properties; evidence-sufficiency honestly `not-established`: stale); the altered fixture exits non-zero |
| 23 M3 perf script | 0 | 30 s | 457 MB | completed |
| 24 npm audit | 0 | 1 s | 101 MB | 0 vulnerabilities |
| 25 cargo audit (offline DB) | 0 | 0 s | 47 MB | the same 11 advisories + 8 warnings as M4 (assessed; not resolved) |
| 26 artifact scan | 0 | 0 s | 79 MB | 0 findings |
| 27 git history scan | 0 | 0 s | 82 MB | 0 findings |
| 28 no project processes left | 0 | 1 s | 4 MB | none |
| 29 DNA hashes final | 0 | 0 s | 18 MB | unchanged |

**Step 21 failure (actual, fixed):**
- **The cause** was two of my own changes conflicting:
  - for the diagnostics follow-up, I made the gate-era real-process feasibility test
    **revoke** its signing grant;
  - the *synthetic* experiment DNA had deliberately omitted the ADR 0004 own-`CapGrant`
    delete rule.
  So the revocation was refused: "publishing records are immutable".
- **The fix:** the experiment DNA now has the same rule as the product DNA (commit
  `76d6931`).
- **Not affected:** the product publishing DNA, which always had the rule. The launcher's
  publishing-grant revocation is logged as verified in every run.


**Other runs (logs in `.dev/logs/m5/`):**

| Command | Result |
|---|---|
| `bash scripts/verify-m4.sh` (before merging M4) | 27/27 exit 0 |
| `bash scripts/verify-m5-gate.sh` (gate) | 13/13 |
| Ordering correctness (O1–O4) | 4/4 |
| Ordering measurements (O5–O6) | completed; numbers in §6 |
| `bash scripts/m4-revision-bench.sh m5-recheck 1,10,100,500` | completed; §14 |
| Publishing Playwright with `OPENWEB_CAPTURE=1` | 11 passed, 1 skipped (offline-only check) |

**Failures during development:**
- *Real defects (fixed):*
  - dialogs closed on a file input's bubbling `cancel`;
  - "Confirmed" shown next to "Conflicting histories";
  - a historical release shown with a green banner;
  - a missing-conclusion case: a valid release from an unnamed key concluded
    "authorised";
  - test hygiene: a feasibility grant not revoked.
- *Test mistakes:*
  - Sweettest batch peer exchange cannot complete with per-installation DNAs;
  - same-port launcher restarts need a real page load;
  - wall-clock-dependent fixture assertions;
  - a string replacement that corrupted `check-dna-reproducible.sh`, caught and
    rewritten;
  - the first upgrade comparison ignored launcher grant records.

**Intentional test changes:**
- `persistence.test.ts` excludes the publishing paths (asserted separately).
- `portability.spec` "publish stays unavailable" → "exporting is not publishing: the
  publish review shows no release, and cancelling creates none".

## 13. Diagnostic-data security (`security/diagnostic-data.md`)

**Incident 1** (gate): `dumpFullState` output was written to a git-ignored log and deleted.
- The grant in it was **synthetic and revoked**: its `Delete` is on the same chain,
  verified by reopening the test directories.
- Git history (all refs): 0 findings. Logs and artifacts: 0 findings.
- **Not claimed:** secure deletion.

**Incident 2** (implementation): a single-use, expired launch link was captured by
redirecting launcher stdout.
- The new scanner found it.
- Redacted copy kept; rule added.

**Regression tests** (synthetic secrets): 8 tests.
- No production code calls dump APIs.
- Secrets and signing keys never appear in responses or logs for the publishing error
  codes.
- Untrusted error responses cannot smuggle text.
- The scanner never echoes values and does not follow symbolic links.
- Preserved artifacts: 0 findings.

## 14. Performance

- **Publishing:**
  - one release record commits in about 15–25 ms at the zome level, ordering rule
    included. This is the ADR 0016 measurement of single release commits; the full
    4-record publication was not timed separately;
  - a second agent sees it in about 1–4 s on loopback.
- **M4 revision benchmark recheck** (M4 coordinator p50; the M4 report value is in
  brackets):

  | Revisions | Save | List websites | Open site A + 4 images |
  |---|---|---|---|
  | 1 | 34 ms (33) | 9.2 ms (7.7) | 26 ms (27) |
  | 10 | 36 ms (37) | 15 ms (10) | 31 ms (28) |
  | 100 | 39 ms (43) | 50 ms (56) | 43 ms (44) |
  | 500 | 59 ms (63) | 356 ms (380) | 91 ms (95) |

  **No regression.** Listing still scales linearly, as documented.

## 15. Conductor advisory status (`security/advisory-assessment.md` §6–7)

**Unchanged and unresolved in the pinned binary:**
- `noq-proto` 1.2.0 (likely remote DoS, source-level);
- SQLite 3.46.1 (local-only);
- the UDP wildcard bind.

**Upstream:** 0.7.2-rc.0 exists (29 November), but not a stable release.

**The candidate** (official 0.7.1 source + semver-compatible lockfile; SHA-256
`7705bcbc…d144c`):
- links `noq-proto` 1.5.0 and passes the regression suites;
- **is not adopted**;
- has its build recorded, and tests identify it by `/proc/<pid>/exe`.

**Draft 05** (revision 2) awaits your review. **Not sent.**

**Isolation:**
- No public network.
- Publishing networks are local-only, or synthetic loopback test networks.
- The offline suites ran in network namespaces.

## 16. Resource usage and host safety

| Activity | Wall time | Peak memory |
|---|---|---|
| `verify-m5.sh` (29 steps) | ≈ 17.6 min | Sweettest 4.4 GB; feasibility 3.0 GB; all other steps ≤ 0.73 GB |
| System memory available during verification (5 s samples) | | min 19.2 GB, max 24.3 GB (of 30.5 GB) |
| Ordering measurements O5/O6 | 3.2 + 6.4 min | 2.6 GB / 3.1 GB (test processes, conductors included) |
| M4 benchmark recheck (1, 10, 100, 500) | 5.7 min | 1.06 GB |
| Candidate conductor build (gate) | 7.6 min | 2.1 GB |

**Disk:**
- `target/`: 21 GB (16 GB in M4). The increase comes from the publishing crates, the
  experiment and the test builds.
- `.dev/t` 7.3 GB and `.dev/r` 1.1 GB: test data, see below.
- `.dev/m4-launcher`: 746 MB (worktree with copied UI and hApp).
- Project drive: 628 GB free.
- No new Nix store paths; no downloads.

**Host safety:**
- Only project processes were started and stopped. Step 28 asserts that none are left.
- No sudo, no system change, no global GC, no other conductor or service touched.
- Downloads recovery copy untouched.

**Network use:** web lookups and fetches of public upstream pages and specifications
(the gate phase). Nothing about the project was sent. No downloads; offline builds only.

**Cleanup:**
- 52 approved M4 test directories (3,281 MB) at the gate.
- `.dev/m3-baseline` removed twice with `git worktree remove`: once after the approval,
  and again after the benchmark re-created it. 5.2 MB each time.
- **Retained:**
  - `.dev/m3-baseline-target` (526 MB, benchmark builds);
  - `.dev/m4-launcher` (M4 worktree for the upgrade test);
  - the advisory candidate (96 MB).

**Disposable test data created by M5 runs (class C):** 98 test-conductor directories under `.dev/{r,t}/*/c`, 8.9 GB (synthetic keys and data only). Under the approved
policy it is removable once you accept this report.

## 17. Documentation

**New:**
- ADRs 0016 and 0017;
- `formats/publishing-protocol.md`, `formats/release-verification.md`;
- `security/diagnostic-data.md`;
- the M5 authorisations (verbatim);
- this report and 9 screenshots.

**Updated:**
- README, CLAUDE.md (publishing invariants), DECISIONS (A2, A3, T03);
- architecture §8, schema §7;
- `security/private-data.md`, `known-limitations.md` (S23–S32), `dev-launcher.md`,
  `advisory-assessment.md` §6–7;
- `database-transition.md` (prominent **never uninstall** warning);
- the threat model §6 and `research/openweb-trust.md` §6;
- the test-data retention policy (approved), the dependency inventory, upstream draft 05;
- ADRs 0014 and 0015 (accepted).

**Dependencies:** no new npm or Rust dependency, and no version change.

## 18. Screenshots (`m5-screenshots/`; real app, real conductors, system Chrome with sandbox)

| File | Shows |
|---|---|
| 01-publish-select-version.png | Choosing a saved version; empty release history ("Nothing about this website is public") |
| 02-publish-review.png | Review: saved version, fingerprint, new public website, publishing key and network, what becomes public, "not hosting", confirmation checkbox |
| 03-release-recorded.png | "Release recorded.", peer status, "Your website is not hosted yet.", "Publisher identity has not been independently verified." |
| 04-verify-match.png | B: files match the authorised release; 8 properties; future properties "Not checked" |
| 05-verify-altered.png | B: altered file refused |
| 06-release-history-received.png | A: release history with "Received by 1 other peer" |
| 07-verify-historical.png | B: an older release ("Older release", caution) |
| 08-publish-stale-review-again.png | A stale review refused: "Review again" |
| 09-publishing-disabled.png | Publishing unavailable; "Your websites are not affected" |

## 19. Git commits (branch `milestone-5-publishing`, local only)

| Commit | Summary |
|---|---|
| `3e30510` | Docs: M5 implementation authorisation (verbatim) |
| `c1d16ac` | **Publishing DNA [NEW DNA]**: integrity, coordinator, test-only testkit, manifests |
| `6775e77` | Tests: publishing Sweettest suite (10) |
| `3457cc3` | Experiment + ADR 0016: release-ordering investigation and measurements |
| `d1fe0d0` | Verifier library + CLI + 39 adversarial tests |
| `ec4296f` | Launcher: publishing app lifecycle, grants, endpoints, bound confirmations (+ intentional test change) |
| `0929105` | UI: publish dialog, release history, Verify website files (+ intentional test change) |
| `1c2c291` | UI fix: dialogs closing on a file input's bubbling `cancel` |
| `3740bdd` | Tests: Playwright publishing suite |
| `fd3de41` | Security: diagnostic-data scanner, tests, incident records |
| `6648571` | Tests: M4→M5 upgrade and rollback against the original M4 launcher |
| `a7d13d5` | Docs and verification scripts |
| `364e4ea` | UI wording, offline-peer test, screenshots, synthetic release fixtures |
| `76d6931` | Experiment DNA: ADR 0004 delete rule (step 21 fix) |
| (this commit) | Milestone 5 report |

Gate-phase commits (already reported): `c712021`, `59bf4da`, `82ff11c`.

- **DNA-hash tripwire:** only `c1d16ac` adds a DNA. It is a **new** DNA; the website DNA
  is unchanged.
- **Integrity changes and tests** are in separate commits.

## 20. Known limitations

**Publishing** (`security/known-limitations.md` S23–S32):
- **Linearity:** not enforced by record authorities.
- **Validator catch-up:** slow for a newly joining validator.
- **Partial visibility:** "latest" is "latest known".
- **Public fingerprint.**
- **Same key** for private and public records.
- **Permanent records.**
- **No offline signature check.**
- **No domain or identity binding.**
- **Development networks only.**
- **Uninstall deletes data.**

**Other:**
- Language is not stored with a release: exporting a release's files may ask for it.
- One launcher session at a time (unchanged).
- Only Chromium is tested.

## 21. Outstanding owner decisions

1. **Merge** `milestone-5-publishing` into `main` (local) after your review.
2. **Conductor:**
   - wait for an official stable 0.7.x (recommended), or approve the candidate for
     isolated use;
   - review and approve draft 05.
3. **Publishing network for any real use:** who runs bootstrap and relay, the network
   seed and its governance. This blocks real multi-person publishing.
4. **Identity:**
   - recovery and rotation (also a prerequisite for key separation);
   - whether to use a separate publishing key per website.
5. **Remove M5 test data** (class C) once this report is accepted.
6. **Still open:** audience (D01), licence (D07), governance (D09), packaging,
   collaboration, encryption at rest.

## 22. Recommended Milestone 6 plan: hosting a release

1. **Static hosting adapter** for a release's files:
   - the independent Caddy or test host first (D05);
   - security headers (CSP, `nosniff`, referrer policy);
   - no purchase or external service without approval.
2. **Hosting-side verification:**
   - the host checks the files against the release (`openweb-release-verification/1`)
     before serving them;
   - a "hosted" state appears only after an **independent fetch** of the served files
     matches the release.
3. **Hosting-provider participation:** a provider joins the publishing network only,
   never the website networks (ADR 0014). Document its trust boundary.
4. **Rollback to an earlier release** by re-hosting its files. The history stays
   immutable.
5. **Prerequisites (your decisions):**
   - an official patched conductor before any shared network;
   - the publishing network governance (§21.3).
6. **Deferred to later milestones:** domain verification (research ready), browser
   verification, reputation.
