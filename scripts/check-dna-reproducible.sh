#!/usr/bin/env bash
# Rebuild the committed tree (git archive of HEAD) at a DIFFERENT path with a
# separate cargo target directory, and compare BOTH DNA hashes (website and publishing)
# with the working build. ADR 0005: the hash must not depend on the checkout path.
# Usage (inside nix develop, after npm run build:happ): bash scripts/check-dna-reproducible.sh
set -euo pipefail
cd "$(dirname "$0")/.."
web_here=$(hc dna hash dnas/site_builder/workdir/site_builder.dna)
pub_here=$(hc dna hash dnas/publishing/workdir/openweb_publishing.dna)
dir=".dev/repro/$(head -c4 /dev/urandom | od -An -tx1 | tr -d ' \n')/a-different-checkout-path"
mkdir -p "$dir"
git archive HEAD | tar -x -C "$dir"
(
  cd "$dir"
  CARGO_TARGET_DIR="$PWD/target" bash scripts/build-zomes.sh --quiet -p site_builder_integrity -p site_builder -p publishing_integrity -p publishing
  hc dna pack dnas/site_builder/workdir >/dev/null
  hc dna pack dnas/publishing/workdir >/dev/null
  web_there=$(hc dna hash dnas/site_builder/workdir/site_builder.dna)
  pub_there=$(hc dna hash dnas/publishing/workdir/openweb_publishing.dna)
  echo "website    DNA: working tree $web_here | clean rebuild at another path $web_there"
  echo "publishing DNA: working tree $pub_here | clean rebuild at another path $pub_there"
  if [ "$web_here" = "$web_there" ] && [ "$pub_here" = "$pub_there" ]; then echo "REPRODUCIBLE: identical DNA hashes"; else echo "NOT REPRODUCIBLE"; exit 1; fi
)
rm -rf "$(dirname "$dir")"
