# Known security limitations (Milestone 3)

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
| S17 | Listing/loading reads every revision entry of the owner's chain (no index) | Save/list latency grows with history size | Measured in the M3 report; an index entry is the documented remedy |
| S18 | Conductor binary dependencies with advisories (quinn-proto, libsqlite3-sys; upstream lockfile) | Remote-peer DoS / SQLite CVE in the conductor | Dev uses project-owned loopback peers only; upgrade with upstream before real networks ([inventory §2.1](../dependency-inventory.md)) |
| S12 | Launch link is visible in the launcher terminal | Shoulder-surfing or shared terminal logs during the 120 s window | Single use, expires; new links on demand |
| S13 | Bundle still contains dormant GrapesJS code for telemetry, video/map embeds and the cdnjs icon URL | Would matter only if configuration changed | Disabled by config; unreachable through the validator; blocked by CSP; Playwright fails on external requests |
