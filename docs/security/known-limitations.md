# Known security limitations (Milestone 2)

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
| S9 | Private entries (M3) will hide content, not activity | Action metadata (author, time, type) is public | Documented in architecture §4 |
| S10 | The integrity zome still has the scaffold's placeholder validation (rejects all app entries) | No persistence possible yet | Replaced in M3 (DNA hash change) |
| S11 | Validation limits are provisional (256 KiB, 2,000 components, depth 24) | May need tuning for real sites | Review with M3 persistence |
| S12 | Launch link is visible in the launcher terminal | Shoulder-surfing or shared terminal logs during the 120 s window | Single use, expires; new links on demand |
| S13 | Bundle still contains dormant GrapesJS code for telemetry, video/map embeds and the cdnjs icon URL | Would matter only if configuration changed | Disabled by config; unreachable through the validator; blocked by CSP; Playwright fails on external requests |
