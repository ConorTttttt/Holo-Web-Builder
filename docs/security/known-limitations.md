# Known security limitations (Milestone 4)

Development preview. Not production-ready. Synthetic data only.

| # | Limitation | Impact | Mitigation / plan |
|---|---|---|---|
| S1 | **Development launcher is not the production architecture** | Same-user local processes can read `.dev/` (incl. the keystore passphrase) and reach the conductor admin port | Documented; desktop packaging needs its own security design (ADR 0007) |
| S2 | Launcher children survive a SIGKILL of the launcher | Conductor and bootstrap server keep running; grant stays active but is unusable without the in-memory key | Next launcher start verifies, stops and revokes (tested) |
| S3 | kitsune2 0.5.4 iroh UDP binds `0.0.0.0`/`[::]` (F6) | Conductor UDP socket reachable on all interfaces | Network namespace for strict isolation; upstream draft 2 |
| S4 | Conductor errors can contain the cap secret (F9, upstream) | Any client that logs raw errors leaks the secret | Error boundary (tested with the real conductor); upstream draft 1 (private) |
| S5 | The GrapesJS canvas is a same-origin iframe | If script ran in the canvas it could act as the app | Validator + runtime guards + CSP (no inline/remote script); tokens kept out of reach; signing outside the browser |
| S6 | `style-src 'unsafe-inline'` (needed by GrapesJS) | CSS injection could restyle the editor UI | Remote resources still blocked; style values validated |
| S7 | The editor's rich-text editor uses `execCommand` (GrapesJS) | Browser-dependent HTML inside text | Bold/italic only; result re-validated on save/JSON; runtime guard |
| S8 | Only Chromium (system Chrome) is tested | Firefox/WebKit behaviour unverified | Add browsers when packaging is chosen (ADR 0009) |
| S9 | Private entries hide content, not activity | Action metadata (author, time, type, entry hash, chain order) is public; save frequency is observable | Documented in [private-data.md](private-data.md); entry hashes salted/randomised so content cannot be confirmed by guessing |
| S10 | ~~Scaffold placeholder validation~~ | — | **Closed in M3**: replaced by the ADR 0010 rules (clippy 19 → 0 warnings) |
| S11 | Validation limits are provisional (256 KiB project, 2,000 components, depth 24; images 1 MiB, 8192 px, 32 MP, 500 frames) | May need tuning for real sites | Measured in M3 (240 KB projects save in ≈0.2 s); revisit with real users |
| S14 | Content rules for private entries run only on the author's node (by Holochain's design) | A user who replaces their own coordinator/conductor can store malformed data in their own chain | Only affects their own private data; every load is re-validated (launcher + browser) before GrapesJS |
| S15 | No encryption at rest, no secure deletion | Anyone with the user's account can read `.dev/dna-*/c`; saved revisions and images are never erased | Documented; owner decision for production (identity/recovery, packaging) |
| S16 | One launcher session at a time | A second window takes over the session; the first must reconnect with a new link | Reconnect-in-place keeps edits (tested); concurrent writes are still detected as stale (tested) |
| S17 | ~~Every chain read loaded every entry on the chain~~ (M4: targeted reads, ADR 0013). Listing websites and history still reads each revision of the website(s) concerned (no index) | List/history latency grows with the number and size of revisions; no image bytes are read any more | Measured in M4; a private index entry (DNA change) remains the documented remedy, deferred |
| S18 | Conductor binary: `noq-proto` 1.2.0 (iroh QUIC) shares three remote memory-exhaustion flaws with patched quinn advisories; bundled SQLite 3.46.1 (SQLCipher) is in CVE-2026-119375's range. The reported quinn-proto/zip/ruzstd advisories are not in the binary | Remote DoS by any host that completes a QUIC handshake (UDP binds all interfaces, S3); local-only SQLite issue | Isolated synthetic development only, namespace preferred, no public network; upgrade path in [advisory-assessment.md](advisory-assessment.md) |
| S19 | Import parses untrusted archives in the browser's memory | Up to ~33 MiB file + 32 MiB contents per import | Strict, bounded reader; refusals before anything is saved ([import-security.md](import-security.md)) |
| S20 | Abandoned imports leave unreferenced private image entries | Storage growth bounded by the distinct images attempted; cannot be deleted (immutable) | Reused on retry/re-upload; documented in formats/project-backup.md §6 |
| S21 | Exported HTML sets no Content Security Policy | Hosts must add their own headers; content itself never loads other origins | No scripts or remote resources in exports (tested); hosting headers are M6 |
| S22 | `op_id` reuse is detected only among the expected parent and later revisions | A buggy client reusing an old 128-bit id would mislabel its own history | Genuine retries always land in that window (Sweettest `lookup.rs`); ADR 0013 |
| S12 | Launch link is visible in the launcher terminal | Shoulder-surfing or shared terminal logs during the 120 s window | Single use, expires; new links on demand |
| S13 | Bundle still contains dormant GrapesJS code for telemetry, video/map embeds and the cdnjs icon URL | Would matter only if configuration changed | Disabled by config; unreachable through the validator; blocked by CSP; Playwright fails on external requests |

## Milestone 5: publishing

| # | Limitation | Impact | Mitigation |
|---|---|---|---|
| S23 | Linearity of release history is enforced at agent-activity authorities and in honest conductors' inline validation, not by record authorities | A modified conductor can publish a branch. It is invalid (warrant) where agent activity is validated, but `get` may still return it | Verifiers report `CONFLICT_OBSERVED` (ADR 0016, 0017) |
| S24 | A newly joining validator catches up slowly on long release backlogs (≈0.5 s per release measured) | Its view of validation status lags. Retrieving releases is not affected | Converges in all runs, 0 invalid ops (ADR 0016) |
| S25 | Visibility is partial and eventual | "Latest" is always "latest known to this verifier" | Always qualified in the UI and the verifier. Missing history gives `not-established` |
| S26 | The manifest fingerprint is public | Anyone with candidate files can confirm what was released | By design. Documented in private-data.md. The release dialog explains it |
| S27 | The same agent key signs private and public records | Linkable by anyone who sees both. Separate networks are not unlinkability | Documented (private-data.md). A key-separation design belongs to the identity decision |
| S28 | Release records cannot be removed | Persist on peers after hosting ends | Stated in the review dialog and the docs |
| S29 | The verifier cannot check offline Holochain signatures | Gateway or pasted evidence is never "valid signed" | Reported as `not-established`. Use an agent of the publishing network |
| S30 | No domain, organisation or credential binding | Content integrity alone does not stop phishing (cloned files verify) | Explained in release-verification.md §6; future trust protocols (ADR 0015) |
| S31 | Development publishing networks: local-only by default. Test networks only on a project-owned loopback bootstrap | No real publishing between real people yet | Public networks remain prohibited (conductor advisories) |
| S32 | Uninstalling either app deletes its databases (holochain 0.7.1) | Data loss if done manually | The launcher never uninstalls; disable/enable only. Prominent warning in database-transition.md |

## Milestone 6: hosting (development preview)

- **Publishing can time out when previously seen peers are offline** (found in the M6 lab,
  run 5).
  - **What happened.** Agent A published a second release after the hosting peer and
    three Edge Nodes had joined the publishing network and then stopped. The `publish`
    zome call failed with TIMEOUT. The conductor log shows `must_get_valid_record`
    during **validation of A's own new release** (publishing integrity zome) failing
    with `iroh connect timed out`: the conductor tried to fetch a dependency from an
    authority that was offline.
  - **The UI behaved as designed.** It showed "Nothing new was published" with "Check and
    try again" (same operation id; never a double publish).
  - **Mitigations in M6:**
    - the hosting peer is treated as the always-on node and comes back before
      publishing;
    - the lab test records how many attempts a publish needed.
  - **Not fixed:** changing what validation fetches would change the publishing DNA,
    which is out of scope. Candidates for a later milestone: always-on peers, shorter
    peer-info expiry on the bootstrap, or validation that prefers local authored data.
- **Mixed versions within one page view** during an activation (measured;
  `docs/hosting/deployment-protocol.md` §6).
- **Rootful Docker.** The lab relies on the system Docker daemon. Rootless runtimes are
  not installed.
- **Exact clones verify.** Identical files on another origin pass content verification.
  Only the expected origin distinguishes them; domain binding is not implemented.
- **No TLS and no public exposure.** Static hosts serve plain HTTP on the host-only lab
  bridge or loopback.
