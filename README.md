# OpenWeb Studio (working name) — technical proof of concept

A local-first, no-code static website builder built on Holochain. **Private, unreleased,
not production-ready.** No project licence has been selected yet (see `DECISIONS.md`, D07).

Current state: **Milestone 1: scaffold and real Holochain connectivity.** There is no
editor UI yet. See [`docs/milestone-reports/`](docs/milestone-reports/) for verified results.

Specification: [`START_HERE.md`](START_HERE.md), [`DESIGN_BRIEF.md`](DESIGN_BRIEF.md),
[`DECISIONS.md`](DECISIONS.md), [`CLAUDE_CODE_PROMPT.md`](CLAUDE_CODE_PROMPT.md).
Approved plan: [`docs/plan/`](docs/plan/).

## Prerequisites

- Linux x86_64 (verified: Ubuntu 26.04). macOS/WSL2 should work through Nix but are untested.
- [Nix](https://developer.holochain.org/get-started/) with flakes enabled and the
  `holochain-ci.cachix.org` substituter (Holochain's standard setup).
- About 10 GB free disk (Rust `target/` is about 6.4 GB) and 8 GB+ free RAM. The first
  Sweettest build compiles the native `holochain` crate (about 8.5 min on 6 jobs, peak about 3 GB RSS).
- `unshare` (util-linux) for the optional network-isolated run.

Nothing needs to be installed globally. All tools come from the pinned flake
(Holonix `main-0.7`: holochain 0.7.1, hc 0.7.1, lair 0.7.1, Rust 1.95.0, Node 24.18.0).
The global `holochain`/`hc` binaries are never used.

## Setup

```bash
nix develop -c holochain --version        # holochain 0.7.1 (first run downloads the dev shell)
nix develop -c npm ci                     # exact pinned npm dev dependencies
```

Prefix every command with `nix develop -c`, or open a shell with `nix develop`.

## Build, test, smoke test

```bash
export CARGO_BUILD_JOBS=6                 # optional: limit build concurrency

nix develop -c npm run build:happ         # zomes → WASM (reproducible, ADR 0005) → .dna → .happ
nix develop -c npm test                   # build:happ + Sweettest (real in-process conductors)
nix develop -c npm run typecheck:scripts  # strict TypeScript check of scripts/
nix develop -c npm run smoke:m1           # real holochain process + @holochain/client round trip

# Same smoke test inside a loopback-only network namespace (no external network at all):
nix develop -c unshare --user --map-root-user --net \
  bash -c 'ip link set lo up && node scripts/m1-smoke.ts'
```

Always build the zomes with `npm run build:zomes` / `build:happ`, never with a bare
`cargo build`. A bare build embeds local paths and gives a different DNA hash.

The smoke test writes run data (conductor database, keystore, logs, `report.json`) to
`.dev/r/<id>/`, which is gitignored. It starts and stops only its own processes, on free
loopback ports.

## Repository layout

```
dnas/site_builder/                    DNA (dna.yaml) + zomes
  zomes/integrity/site_builder/       validation (DNA-hash-relevant)
  zomes/coordinator/site_builder/     zome functions + tests/ (Sweettest)
workdir/                              happ.yaml, web-happ.yaml (bundles are build outputs)
scripts/                              build-zomes.sh, dev runtime, smoke test (dev-only)
ui/                                   placeholder; React + Vite UI starts in Milestone 2
docs/                                 architecture, schema, ADRs, dependency inventory, reports, plan
flake.nix / flake.lock                pinned Holonix environment
```

## What was removed from the scaffold

`npm start` / `npm run network` / `launch:happ` (`hc-spin`) were removed. They cannot keep
persistent data, need sudo for an AppArmor profile on this host, and `hc sandbox clean` can
delete data. See [ADR 0002](docs/adr/0002-dev-runtime-not-hc-spin-or-hc-sandbox.md).
