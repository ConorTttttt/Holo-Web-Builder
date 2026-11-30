#!/usr/bin/env bash
# Build all zomes to WebAssembly reproducibly and without leaking local paths.
#
# Why (docs/adr/0005-reproducible-zome-builds.md): panic location strings embed
# absolute source paths. Without remapping, the integrity WASM -- and therefore
# the DNA hash -- would depend on the builder's home directory and username,
# splitting the network between developers and leaking the username inside
# every published DNA.
#
# CARGO_ENCODED_RUSTFLAGS (0x1f-separated) is used instead of RUSTFLAGS because
# RUSTFLAGS is split on spaces and checkout paths may contain spaces.
set -euo pipefail
cd "$(dirname "$0")/.."

cargo_home="${CARGO_HOME:-$HOME/.cargo}"
sep=$'\x1f'
flags=(
  "--cfg" 'getrandom_backend="custom"'
  "--remap-path-prefix=${cargo_home}=/cargo"
  "--remap-path-prefix=${PWD}=/src"
)
CARGO_ENCODED_RUSTFLAGS="$(IFS="$sep"; printf '%s' "${flags[*]}")"
export CARGO_ENCODED_RUSTFLAGS
unset RUSTFLAGS

# ZOME_CARGO_SUBCOMMAND=clippy lints with exactly the same flags (getrandom needs the cfg).
cmd="${ZOME_CARGO_SUBCOMMAND:-build}"
case "$cmd" in build | clippy) ;; *) echo "unsupported ZOME_CARGO_SUBCOMMAND: $cmd" >&2; exit 2 ;; esac
exec cargo "$cmd" --release --target wasm32-unknown-unknown "$@"
