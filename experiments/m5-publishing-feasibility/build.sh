#!/usr/bin/env bash
# Build the SYNTHETIC feasibility DNA with the product's reproducible flags (ADR 0005),
# into the shared product target directory (identical Cargo.lock => artifacts reused).
# Run inside the pinned dev shell: nix develop -c bash experiments/m5-publishing-feasibility/build.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
export CARGO_TARGET_DIR="$root/target"
bash "$root/scripts/build-zomes.sh" --manifest-path "$here/Cargo.toml" -p pubfeas_integrity -p pubfeas
hc dna pack "$here/workdir" -o "$here/workdir/openweb_publishing_feasibility.dna"
hc app pack "$here/workdir" -o "$here/workdir/openweb_publishing_feasibility.happ"
hc dna hash "$here/workdir/openweb_publishing_feasibility.dna"
