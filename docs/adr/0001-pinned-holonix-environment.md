# ADR 0001 — Project-pinned Holonix `main-0.7` development environment

- **Status:** Accepted (owner approval, 30 Nov 2026)
- **Milestone:** 1

## Context
The host has globally cargo-installed `holochain`/`hc` 0.7.0, while the recommended
compatible set is 0.7.1 (holochain, hc, hdk 0.7.1, hdi 0.8.1, lair 0.7.1, hc-scaffold
0.700.1, @holochain/client 0.21.1). Other Holochain projects on the machine depend on the
global binaries, which must not be modified.

## Decision
- All Holochain, Rust and Node tooling comes from the project flake
  (`flake.nix` → `github:holochain/holonix?ref=main-0.7`), locked in `flake.lock`
  (Holonix rev `a6cdfbd31afd2094b7ccc9b3bd7cf9442ec055da`, 2 Nov 2026).
- Every command runs as `nix develop -c <command>`. Global binaries are never used.
- Rust crates pinned exactly in the workspace `Cargo.toml` (`hdk = "=0.7.1"`,
  `hdi = "=0.8.1"`, `holochain_serialized_bytes = "=0.0.57"`), with `Cargo.lock` committed.
- npm devDependencies pinned exactly (`--save-exact`), with `package-lock.json` committed.

## Verified
Inside `nix develop`: holochain 0.7.1, holochain_cli 0.7.1, lair_keystore 0.7.1,
holochain_scaffolding_cli 0.700.1, kitsune2_bootstrap_srv 0.5.2, rustc/cargo 1.95.0,
Node 24.18.0, npm 11.16.0. `holochain --build-info` reports `hdk_version_req 0.7.1`,
`hdi_version_req 0.8.1`, `lair_keystore_version_req 0.7.1`.

## Consequences
- First `nix develop` downloads the dev shell from the official cache (no system change).
- Upgrading Holochain = bumping the flake input + crate pins together; this changes the
  DNA hash (integrity dependency change) and therefore the network.
