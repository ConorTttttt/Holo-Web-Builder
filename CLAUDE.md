# CLAUDE.md — repository conventions for OpenWeb Studio

## Governance (read first)
- `DECISIONS.md` governs owner decisions. The approved plan and amendments are in `docs/plan/`.
  The most recent owner instruction takes precedence over earlier plan text.
- Work proceeds milestone by milestone. **Stop after each milestone report and wait for
  owner review.** Check the latest file in `docs/milestone-reports/` before starting work.
- Open decisions are never Claude's to make: audience, licence (Apache-2.0 vs AGPL-3.0,
  CAL-1.0 obligations), governance, hosting, pricing, packaging, identity recovery,
  collaboration. Do not add a LICENSE file.
- **Shared policy:** `AGENTS.md` is the common instruction set for every agent (branching,
  GitHub synchronisation, security, DNA preservation). It is authoritative; this file adds
  Claude-specific and project-specific detail only. If they conflict, `AGENTS.md` and the
  most recent owner instruction win.
- **GitHub synchronisation is a standing requirement** (AGENTS.md §5): at session start
  fetch and review `origin`; during work push security-checked checkpoints to your own
  branch; at session end verify, commit, push and report the remote commit hash.
  Pushing to the private `origin` development branches is authorised. Never force-push,
  never push to `main` directly, never make the repo public, publish, deploy or spend money.
- Unsent upstream security-disclosure drafts are **local-only and never committed or
  pushed** (`docs/upstream-drafts/` and `docs/security/advisory-assessment.md` are
  git-ignored). Never submit them or contact upstream without owner approval.

## Host protection (shared machine)
- Do not kill processes you did not start, use sudo, change system config, run global
  `nix-collect-garbage`, or touch other conductors, Caddy, bootstrap or relay services.
- Use free loopback ports and project-owned processes only (`scripts/lib/dev-runtime.ts`,
  `scripts/launcher/`). Stop everything you start. Check `pgrep -a holochain` afterwards.
- Limit build concurrency (`CARGO_BUILD_JOBS=6`) and record memory and disk usage in reports.
- Browser tests use the system Chrome **with its sandbox on** (ADR 0009). Never pass
  `--no-sandbox` or change AppArmor.

## Commands (always inside the pinned flake)
```bash
nix develop -c npm run build:happ         # zomes → WASM → .dna → .happ
nix develop -c npm test                   # build + Sweettest
nix develop -c npm run typecheck          # scripts + shared + ui (strict)
nix develop -c npm run test:unit          # Vitest
nix develop -c npm run test:e2e           # Playwright (editor, security, launcher)
nix develop -c npm run smoke:m1           # real conductor + client smoke test
nix develop -c npm run auth:regression    # app-token probes across conductor restarts
nix develop -c npm run lint:zomes         # clippy with the build flags (never bare cargo clippy)
nix develop -c npm run dev:launcher       # run the app (development only)
nix develop -c bash scripts/verify-m3.sh  # M3 verification, logs in .dev/logs/verify-m3
nix develop -c bash scripts/verify-m4.sh  # full M4 verification (supersets M3), logs in .dev/logs/verify-m4
nix develop -c bash scripts/verify-m5.sh  # full M5 verification (supersets M4), logs in .dev/logs/verify-m5
VERIFY_REQUIRE_CLEAN=1 nix develop -c bash scripts/verify-m6.sh  # full M6 verification (supersets M5 + hosting lab)
nix develop -c node scripts/openweb-host.ts <inspect|observe|deploy|status|list|rollback|recover|verify-served|serve>
nix build .#static-host-image && docker load < result   # M6 OCI static host (reproducible)
nix develop -c node scripts/openweb-verify.ts --files <zip> --evidence <json> --network <dna>   # verifier CLI
nix develop -c node scripts/scan-artifacts.ts   # credential-shape scan of preserved artifacts
nix develop -c bash scripts/m4-revision-bench.sh <label>   # revision benchmark (ignored Sweettest)
nix develop -c node ui/tests/fixtures/archives/generate.ts # regenerate the M4 archive/export fixtures
nix develop -c cargo fmt --all -- --check
```
- Never use the global `holochain`/`hc` (0.7.0). Never `cargo build` the zomes directly:
  use `npm run build:zomes` (path remapping → reproducible DNA hash, ADR 0005).
- Checkout: `/mnt/holochain/openweb-studio` (moved in M2; ADR 0003 superseded). Still quote
  paths and use `CARGO_ENCODED_RUSTFLAGS`, not `RUSTFLAGS`. Keep Lair socket paths under
  107 bytes (short run dirs: `.dev/r/<id>/c`, `.dev/t/<id>/c`).
- Node runs `.ts` by type stripping: in `scripts/`, `shared/` and anything Node imports,
  use erasable syntax only (no parameter properties, enums or namespaces).
- Source files must stay ASCII-safe for invisible characters: build regex classes from
  code points (see `ui/src/project/values.ts`), never paste literal U+2028/zero-width chars.

## Holochain invariants
- Versions: holochain/hc 0.7.1, hdk `=0.7.1`, hdi `=0.8.1`, @holochain/client 0.21.1,
  scaffold 0.700.1, GrapesJS 0.23.9. Verify APIs against these exact versions (docs.rs,
  the cargo registry source, or `node_modules/*/dist`), never from memory.
- Tests: Sweettest only (`holochain::sweettest`). No Tryorama or Playground.
- **DNA-hash tripwire:** any change under `zomes/integrity/`, to integrity dependencies,
  to `dna.yaml` or to build flags changes the DNA hash. Call this out in the commit and the
  report. Keep DNA changes in separate commits from UI/test changes.
- Validation must never require remote validators to fetch private entry content.
  Ownership comes from action authorship, not from caller-supplied fields.
- Keep the `CapGrant` self-delete rule (ADR 0004) when replacing validation.
- `listCapabilityGrants` returns `revoked_at: null` for active grants (not `undefined`).

## Security invariants (M2)
- **Errors:** never surface, log or print raw conductor or client errors. Use
  `classifyError` → `AppError`, and `formatForLog`. Messages come only from the catalogue.
- **Launcher:** the browser never receives admin/app ports, tokens, cap secrets, signing
  keys or raw errors (ADR 0007). Every new zome function exposed to the UI must be added to
  the grant's `Listed` functions **and** to a typed launcher endpoint that re-validates input.
- **Project data:** nothing reaches `loadProjectData` unless it is a `ValidatedProject`
  (ADR 0008). Change `ui/src/project/schema.ts` (single source of truth) and add fixtures
  for any new capability. Keep GrapesJS `telemetry: false`, `cssIcons: ""`,
  `storageManager: false`, `allowExternalDrop: false`.
- **Honesty:** never label data as saved unless it was persisted. Temporary workspaces are
  created only by explicit user action, never as a fallback.

## Persistence invariants (M3)
- The owner's source chain is the ONLY persistent store for projects and images. Never
  add localStorage/IndexedDB/files/caches as a fallback (tests assert browser storage is
  empty).
- All four entry types are private and immutable. Coordinator reads use `query` of the
  caller's own chain only. Never add network `get` to production coordinator code.
- Content rules run only on the author (inline `CreateEntry`). Remote validators see
  actions only. Keep that table in `docs/schema.md` §2.1 accurate.
- Saves: Strict chain-top ordering; `expected_parent`; `op_id` replay checked BEFORE
  stale. Never report "saved" before a confirmed answer (ADR 0011).
- Images: the type comes from the bytes (`shared/image-sniff.ts` ⇄ `image.rs` must stay
  identical); project JSON holds only `data-asset` digests, never bytes or URLs.
- Launcher data directories are bound to one DNA (`state.json`). Never reset or delete
  them automatically; a DNA change gets a new directory (`docs/database-transition.md`).
- The test-only coordinator `site_builder_testkit` must never be added to `dna.yaml`.

## Portability invariants (M4)
- Two formats, never confused: editable project `.openweb` (docs/formats/project-backup.md)
  and website files `-website.zip` (docs/formats/static-website.md). Change a format only
  with a version bump and updated spec, fixtures and tests.
- Exports come from a SAVED revision only. Never save silently; never present an older
  version as current. Exports write nothing to Holochain.
- Exports never contain hashes, agent keys, salts, site/op ids, timestamps, tokens,
  database files or paths (tests scan for them).
- Imports: untrusted, in memory, all checks of formats/project-backup.md §5; persisted only
  through `put_asset` + ONE atomic `create_site` with a new site id per attempt. Never
  overwrite or merge into an existing website.
- ZIP: only `shared/zip.ts` (strict reader: entries must tile the file; streaming-bounded
  DEFLATE). Never extract archives to the filesystem.
- Hostile fixtures must each change exactly one thing, so they test their intended layer.
- The preview frame stays `sandbox=""` + `srcdoc` of the generated website. Never add
  `allow-scripts` or `allow-same-origin`.
- Coordinator reads (ADR 0013): one actions-only snapshot per call + targeted LOCAL `get`s
  of the caller's own actions. Never `query` with `include_entries(true)` (in 0.7.1 it
  loads every entry on the chain, images included). Website membership of a revision
  always comes from entry content, never from action metadata.
- The `io-stats` coordinator feature is benchmark-only: never in `dna.yaml` or the hApp.

## Publishing invariants (M5) — ADR 0014 (accepted), 0016, 0017
- Two apps, one agent: `openweb_studio` (website DNA, UNCHANGED, hash `uhC0k1Png…DB67I`) and
  `openweb_publishing` (publishing DNA `dnas/publishing/`). Never move private authoring
  data to the publishing network. Never add publishing types to the website DNA.
- **NEVER uninstall an app** (installation, migration, recovery, rollback, tests on real
  data): in holochain 0.7.1 uninstall DELETES its databases. Use disable/enable.
- Publishing writes happen in ONE `publish` zome call (site + release + link + binding).
  The publishing flow may only READ the website cell (`WEBSITE_READ_FUNCTIONS`).
- Confirmations are issued by the launcher (`prepare`) and bound to website, saved
  revision, regenerated manifest/digest, public identity and previous release. The browser
  never sends digests, cell ids, agents or function names.
- Release ordering is an integrity rule (agent-activity walk, ADR 0016); still never claim
  global linearity. "Latest" is always "latest known to this verifier".
- Peer status comes only from signed validation receipts; "hosted" never exists in M5.
- The verifier (`shared/release-verify.ts`) imports nothing from ui/; it reports separate
  properties; domain/identity/organisation/credential/revocation/safety stay
  `not-implemented`. Never show "secure", "phishing protected" or "verified business".
- Publishing networks: local-only by default; synthetic test networks only via
  `--publishing-network openweb-publishing-test-<hex>` + loopback `--bootstrap-url`.
- The test-only `publishing_testkit` coordinator must never be added to `dna.yaml`.
- `experiments/m5-publishing-feasibility/` stays SYNTHETIC and outside the product workspace.
- Two integrity zomes cannot be linked into one native test binary (`__num_entry_types`).
- Admin dumps (`dumpFullState` …) contain capability secrets: never write them to disk or
  logs; never redirect launcher stdout (launch links) into preserved logs. Run
  `node scripts/scan-artifacts.ts` (also a verify step). docs/security/diagnostic-data.md.
- Sweettest batch `exchange_peer_info` never completes when DNAs differ per conductor;
  inject peers and wait per cell. Playwright: a restarted launcher keeps its port, so go to
  `about:blank` before opening a new launch link (fragment-only navigation does not reload).
- The advisory candidate conductor (`.dev/advisory-candidate/bin/holochain`) is for isolated
  evaluation only; the project pin stays Holonix 0.7.1 until an official stable release.

## Verification harness (M6A)
- Every `scripts/verify-*.sh` sources `scripts/lib/verify-harness.sh`: `step` (required),
  `advisory`, `skip`, then `verify_finish`. Exit 0 only if every required step passed;
  1 FAIL, 2 INCOMPLETE (a required step skipped / exit 77), 3 ABORTED.
- One log directory per run (`.dev/logs/<name>/<run>/`, `LATEST`). Never `rm -rf` earlier
  runs: failures and reruns are evidence. Never hide an exit code with `; true`.
- Report a run as passed only if its `result.txt` says PASS. Use `VERIFY_REQUIRE_CLEAN=1`
  for milestone verification.

## Hosting invariants (M6) — ADR 0018 (proposed), docs/hosting/
- A deployment package is UNTRUSTED and carries no identity. Expectations (network, site,
  publisher, release) come from the operator; evidence ONLY from the host's own publishing
  peer (`source: holochain-agent`, ≤ 15 min). Never accept evidence shipped with a package.
- Packages: strict in-memory ZIP, exact `openweb-static-site/1` layout, never `.openweb`.
  Never change the export format or manifest for a provider (wrap instead).
- Release store: write only through `ReleaseStore` (stage → sync → rename; atomic `active`
  symlink). Records/logs live outside `sites/`; a web server mounts only `sites/`, read-only.
  Rollback never touches Holochain.
- Caddy: admin API disabled, no ACME, no access logs, GET/HEAD only, no listing. Use the
  pinned nixpkgs Caddy (dev shell / `static-host-image`), never the system Caddy service.
- Hosted status comes only from `verifyHostedWebsite` (HTTP evidence, origin + time).
  "Deployment completed" never means "hosted". Never say "live", "public", "secure".
- HTTP verification fetches only allow-listed project test origins (loopback, lab bridge);
  never follow redirects; never add arbitrary internet fetching to the launcher.
- Holo providers stay `not-available` / `unverified` in `shared/hosting-providers.ts` until
  a real supported interface is tested. Never invent endpoints or results.
- Docker lab: only `--internal` networks and objects labelled `openweb.lab=<id>`; remove
  them with `teardownLab`. Never run Edge Node images with their default config (public
  bootstrap/relay); mount the lab template read-only. `--lab-bridge` is lab-only.
- The published Edge Node image is Holochain 0.6.1-rc.3 (incompatible: other DNA hash,
  WASM imports missing). Never downgrade OpenWeb or fork a conductor to make it work.

## Network and privacy
- Dev/test networks: project-owned loopback bootstrap/relay plus a random network seed.
  Never use public bootstrap or relay URLs (`hc sandbox generate` writes them; do not use it).
- Offline proofs run in `unshare --user --map-root-user --net` (ADR 0006). Chrome must then
  run under a nested `unshare --user --map-user=$(id -u)` (it refuses root with a sandbox).
- Private entries hide content, not activity: actions are public metadata.
- Never commit `.dev/`, keys, tokens, conductor data, `target/`, bundles or `node_modules`.

## Known limitations
- The conductor binary's iroh endpoint (kitsune2 0.5.1 / iroh 1.1.0) binds UDP on all
  interfaces (no option). Use the namespace for strict isolation. Its QUIC library
  `noq-proto` 1.2.0 has likely remote DoS flaws (local-only assessment, not in the repo):
  never expose the conductor to untrusted networks.
- Clippy must stay at 0 warnings (the scaffold placeholders were removed in M3).
- One launcher session at a time; a page reload ends it (reconnect in place keeps edits).
- Launcher children survive a SIGKILL of the launcher; the next start cleans up.
  See `docs/security/known-limitations.md`.
