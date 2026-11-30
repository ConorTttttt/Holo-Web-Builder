# CLAUDE.md — repository conventions for OpenWeb Studio

## Governance (read first)
- `DECISIONS.md` governs owner decisions. The approved plan and amendments are in `docs/plan/`.
  The most recent owner instruction takes precedence over earlier plan text.
- Work proceeds milestone by milestone. **Stop after each milestone report and wait for
  owner review.** Check the latest file in `docs/milestone-reports/` before starting work.
- Open decisions are never Claude's to make: audience, licence (Apache-2.0 vs AGPL-3.0,
  CAL-1.0 obligations), governance, hosting, pricing, packaging, identity recovery,
  collaboration. Do not add a LICENSE file.
- Never push, add remotes, publish, deploy or spend money. Never submit the upstream
  drafts in `docs/upstream-drafts/`, or contact upstream, without owner approval.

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
nix develop -c bash scripts/verify-m3.sh  # full verification, logs in .dev/logs/verify-m3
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

## Network and privacy
- Dev/test networks: project-owned loopback bootstrap/relay plus a random network seed.
  Never use public bootstrap or relay URLs (`hc sandbox generate` writes them; do not use it).
- Offline proofs run in `unshare --user --map-root-user --net` (ADR 0006). Chrome must then
  run under a nested `unshare --user --map-user=$(id -u)` (it refuses root with a sandbox).
- Private entries hide content, not activity: actions are public metadata.
- Never commit `.dev/`, keys, tokens, conductor data, `target/`, bundles or `node_modules`.

## Known limitations
- kitsune2 0.5.4's iroh endpoint binds UDP on all interfaces (no option). Use the namespace
  for strict isolation.
- Clippy must stay at 0 warnings (the scaffold placeholders were removed in M3).
- One launcher session at a time; a page reload ends it (reconnect in place keeps edits).
- Launcher children survive a SIGKILL of the launcher; the next start cleans up.
  See `docs/security/known-limitations.md`.
