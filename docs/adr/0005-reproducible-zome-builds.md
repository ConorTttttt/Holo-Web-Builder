# ADR 0005 — Reproducible, path-independent zome builds

- **Status:** Accepted. **DNA-hash-impacting** (changes the compiled integrity WASM).
- **Milestone:** 1

## Context
The integrity WASM contained absolute paths such as
`/home/<user>/.cargo/registry/src/…` (panic location strings). As a result:

1. The **DNA hash depended on the builder's home directory**. Two developers building the
   same commit would get different DNA hashes, and therefore separate, incompatible networks.
2. The **local username was embedded in every DNA**, and so in every distributed hApp.

## Decision
`scripts/build-zomes.sh` (used by `npm run build:zomes`) builds with
`--remap-path-prefix=$CARGO_HOME=/cargo` and `--remap-path-prefix=$PWD=/src`, passed via
`CARGO_ENCODED_RUSTFLAGS` because `RUSTFLAGS` is split on spaces. The scaffold's
`--cfg getrandom_backend="custom"` flag is preserved.

## Verified (30 Nov 2026)
- Neither WASM contains `/home/` or `/mnt/` strings after the change.
- A copy of the sources built at a **different path** with a fresh target directory produced
  **byte-identical** WASM (integrity `a5c82f90a6dd3200…`, coordinator `de6fd277d9902267…`).
- The toolchain is pinned by `flake.lock`, so the same commit should produce the same DNA
  hash on other Linux x86_64 hosts. Not yet tested on a second machine.

## Consequences
Always build the zomes through `npm run build:zomes` (or `build:happ`), never with a bare
`cargo build`. A bare build produces a different DNA hash.
