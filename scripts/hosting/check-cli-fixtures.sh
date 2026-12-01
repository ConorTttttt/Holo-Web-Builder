#!/usr/bin/env bash
# verify-m6 step 27: the deployment CLI on committed fixtures (no network, no conductor).
# Deterministic (independent of the wall clock):
# - the real release package from the lab inspects cleanly;
# - an editable project (.openweb) is refused;
# - a deploy whose expected publisher differs from the release's signer is refused
#   (WRONG_PUBLISHER, or EVIDENCE_STALE once the committed evidence is older than 15 min)
#   and activates nothing.
# Each run uses its own new host directory under .dev/t (nothing is deleted).
set -uo pipefail
cd "$(dirname "$0")/../.."
FIX=ui/tests/fixtures/hosting
HOST=".dev/t/verify-m6-cli-$(date +%s%N)"
node scripts/openweb-host.ts inspect --package "$FIX/release-v1-website.zip" || exit 1
if node scripts/openweb-host.ts inspect --package ui/tests/fixtures/archives/valid/synthetic-bakery.openweb; then
  echo "an editable project was accepted"; exit 1
fi
read -r NET SITE PUB REL < <(node -e 'const e=require("./"+process.argv[1]);console.log(e.network.publishingDna,e.release.site,e.release.author,e.release.release)' "$FIX/host-peer-evidence-v1.json")
OTHER="uhCAk$(printf 'x%.0s' $(seq 1 48))"
out=$(node scripts/openweb-host.ts deploy --host-root "$HOST" --label bakery --package "$FIX/release-v1-website.zip" \
  --evidence "$FIX/host-peer-evidence-v1.json" --network "$NET" --site "$SITE" --publisher "$OTHER" --release "$REL")
code=$?
echo "$out"
echo "deploy exit $code (host dir $HOST)"
test "$code" -eq 1 && grep -qE '"refusal": "(WRONG_PUBLISHER|EVIDENCE_STALE)"' <<<"$out" && test ! -e "$HOST/sites/bakery/active"
