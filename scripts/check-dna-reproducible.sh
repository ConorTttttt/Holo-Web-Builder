#!/usr/bin/env bash
# Rebuild the committed tree (git archive of HEAD) at a DIFFERENT path with a
# separate cargo target directory, and compare the DNA hash with the working
# build. ADR 0005: the hash must not depend on the checkout path.
# Usage (inside nix develop, after npm run build:happ): bash scripts/check-dna-reproducible.sh
set -euo pipefail
cd "$(dirname "$0")/.."
here=$(hc dna hash dnas/site_builder/workdir/site_builder.dna)
dir=".dev/repro/$(head -c4 /dev/urandom | od -An -tx1 | tr -d ' \n')/a-different-checkout-path"
mkdir -p "$dir"
git archive HEAD | tar -x -C "$dir"
(
  cd "$dir"
  CARGO_TARGET_DIR="$PWD/target" bash scripts/build-zomes.sh --quiet -p site_builder_integrity -p site_builder
  hc dna pack dnas/site_builder/workdir >/dev/null
  there=$(hc dna hash dnas/site_builder/workdir/site_builder.dna)
  echo "working tree DNA hash : $here"
  echo "clean rebuild at $dir : $there"
  if [ "$here" = "$there" ]; then echo "REPRODUCIBLE: identical DNA hash"; else echo "NOT REPRODUCIBLE"; exit 1; fi
)
rm -rf "$(dirname "$dir")"
