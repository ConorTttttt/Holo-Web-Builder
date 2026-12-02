#!/usr/bin/env bash
# IMP-1A website import verification (run inside `nix develop`, after or beside verify-m6.sh).
#
#   OPENWEB_IMPORT_PRIVATE=/private/run-dir bash scripts/verify-imp1a.sh
#
# The private directory holds manifest.json (FORM & FIELD and Flowspace archives, outside git).
# Without it the real-fixture steps are SKIPPED and the run is INCOMPLETE (never PASS): Gate A/B
# require the real fixtures. Harness: scripts/lib/verify-harness.sh (one log directory per run).
# Starts and stops only project processes; the owner's installation is never touched.
set -uo pipefail
cd "$(dirname "$0")/.."
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-6}"
WEB_DNA=uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I
PUB_DNA=uhC0kWmDqBXtUB8gxlMFlWfhg-xXMtBThuhB1vLe7CE8iXS_ZGTDs
VERIFY_NAME=verify-imp1a source scripts/lib/verify-harness.sh
NETNS=(unshare --user --map-root-user --net bash -c)
AS_USER="unshare --user --map-user=$(id -u) --map-group=$(id -g)"
hashes="w=\$(hc dna hash dnas/site_builder/workdir/site_builder.dna); p=\$(hc dna hash dnas/publishing/workdir/openweb_publishing.dna); echo website \$w; echo publishing \$p; test \"\$w\" = $WEB_DNA && test \"\$p\" = $PUB_DNA"
PRIV="${OPENWEB_IMPORT_PRIVATE:-}"

step 01-build                      bash -c 'npm run build:happ && npm run build:ui && npm run build:import-child'
step 02-dna-hashes-unchanged       bash -c "$hashes"
step 03-typecheck                  npm run typecheck
step 04-import-unit                npx vitest run ui/src/importing shared scripts/launcher/import scripts/lib/check-owned-processes.test.ts
# The production sandbox: fail-closed probe, hostile children (escape, deadline, memory, output,
# cancel, busy, fork bomb, descendants, cleanup) and the real importer.
step 05-isolation-adversarial      npx vitest run scripts/launcher/import/host.test.ts
step 06-isolation-available        bash -c "node --input-type=module -e 'import { probeIsolation } from \"./scripts/launcher/import/host.ts\"; const i = await probeIsolation(true); console.log(JSON.stringify(i.available ? { available: true, closurePaths: i.closure.length, child: i.childDigest } : i)); process.exit(i.available ? 0 : 1);'"
if [ -n "$PRIV" ] && [ -f "$PRIV/manifest.json" ]; then
  step 07-e2e-import-live-host     bash -c "cd ui && OPENWEB_IMPORT_LIVE=1 OPENWEB_IMPORT_PRIVATE='$PRIV' npx playwright test --project=import-live"
  step 08-e2e-import-live-netns    "${NETNS[@]}" "ip link set lo up && $AS_USER bash -c 'cd ui && OPENWEB_EXPECT_OFFLINE=1 OPENWEB_IMPORT_LIVE=1 OPENWEB_IMPORT_PRIVATE=\"$PRIV\" npx playwright test --project=import-live'"
  step 09-e2e-import-website       bash -c "cd ui && OPENWEB_IMPORT_LIVE=1 OPENWEB_IMPORT_PRIVATE='$PRIV' npx playwright test --project=import-website"
  step 10-renderer-parity          bash -c "node ui/tests/renderer-parity.mjs '$PRIV/renderer' '$PRIV/manifest.json'"
else
  skip 07-e2e-import-live-host     "OPENWEB_IMPORT_PRIVATE not set: real FORM & FIELD / Flowspace fixtures unavailable"
  skip 08-e2e-import-live-netns    "OPENWEB_IMPORT_PRIVATE not set"
  skip 09-e2e-import-website       "OPENWEB_IMPORT_PRIVATE not set"
  skip 10-renderer-parity          "OPENWEB_IMPORT_PRIVATE not set"
fi
step 11-artifact-scan              node scripts/scan-artifacts.ts
step 12-no-processes-left          bash scripts/lib/check-owned-processes.sh
step 13-no-import-scopes-left      bash -c '! systemctl --user list-units "owimport-*" --all --no-legend | grep .'
step 14-dna-hashes-final           bash -c "$hashes"
verify_finish
