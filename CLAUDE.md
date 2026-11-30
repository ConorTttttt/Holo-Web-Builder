# CLAUDE.md — repository conventions for OpenWeb Studio

## Governance (read first)
- `DECISIONS.md` governs owner decisions. The approved plan and amendments are in `docs/plan/`.
  The amendments take precedence over the plan.
- Work proceeds milestone by milestone. **Stop after each milestone report and wait for
  owner review.** Check the latest file in `docs/milestone-reports/` before starting work.
- Open decisions are never Claude's to make: audience, licence (Apache-2.0 vs AGPL-3.0,
  CAL-1.0 obligations), governance, hosting, pricing, packaging, identity recovery,
  collaboration. Do not add a LICENSE file.
- Never push, add remotes, publish, deploy or spend money.

## Host protection (shared machine)
- Do not kill processes you did not start, use sudo, change system config, run global
  `nix-collect-garbage`, or touch other conductors, Caddy, bootstrap or relay services.
- Use free loopback ports and project-owned processes only (`scripts/lib/dev-runtime.ts`).
  Stop everything you start.
- Limit build concurrency (`CARGO_BUILD_JOBS=6`) and record memory and disk usage in reports.

## Commands (always inside the pinned flake)
```bash
nix develop -c npm run build:happ         # zomes → WASM → .dna → .happ
nix develop -c npm test                   # build + Sweettest
nix develop -c npm run typecheck:scripts
nix develop -c npm run smoke:m1           # real conductor + client smoke test
nix develop -c cargo fmt --all -- --check
```
- Never use the global `holochain`/`hc` (0.7.0). Never `cargo build` the zomes directly:
  use `npm run build:zomes` (path remapping → reproducible DNA hash, ADR 0005).
- Checkout: `/mnt/holochain/openweb-studio` (moved in M2; ADR 0003 superseded). Still quote
  paths and use `CARGO_ENCODED_RUSTFLAGS`, not `RUSTFLAGS`. Keep Lair socket paths under
  107 bytes (short run dirs `.dev/r/<id>/c`).

## Holochain invariants
- Versions: holochain/hc 0.7.1, hdk `=0.7.1`, hdi `=0.8.1`, @holochain/client 0.21.1,
  scaffold 0.700.1. Verify APIs against these exact versions (docs.rs or the cargo
  registry source for that version), never from memory.
- Tests: Sweettest only (`holochain::sweettest`). No Tryorama or Playground.
- **DNA-hash tripwire:** any change under `zomes/integrity/`, to integrity dependencies,
  to `dna.yaml` or to build flags changes the DNA hash. Call this out in the commit and the
  report. Keep DNA changes in separate commits from UI/test changes.
- Validation must never require remote validators to fetch private entry content.
  Ownership comes from action authorship, not from caller-supplied fields.
- Keep the `CapGrant` self-delete rule (ADR 0004) when replacing validation.
- Conductor error strings can contain capability secrets. Never surface or log raw
  conductor errors; map them to typed codes.

## Network and privacy
- Dev/test networks: project-owned loopback bootstrap/relay plus a random network seed.
  Never use public bootstrap or relay URLs (`hc sandbox generate` writes them; do not use it).
- Offline proofs run in `unshare --user --map-root-user --net` (ADR 0006).
- Private entries hide content, not activity: actions are public metadata.
- Never commit `.dev/`, keys, tokens, conductor data, `target/`, bundles or `node_modules`.

## Known limitations (M1)
- kitsune2 0.5.4's iroh endpoint binds UDP on all interfaces (no option). Use the namespace
  for strict isolation.
- The scaffold's placeholder validation remains until M3 (19 unused-variable warnings).
