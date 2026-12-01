#!/usr/bin/env bash
# Milestone 4 full verification (a superset of verify-m3.sh). Run inside the pinned dev shell:
#   nix develop -c bash scripts/verify-m4.sh
# Harness: scripts/lib/verify-harness.sh (non-zero exit if any required step fails).
# Each step's output goes to .dev/logs/verify-m4/<run>/<step>.log; a summary line per step
# (exit code, wall time, peak RSS) goes to summary.tsv. Memory and disk are sampled every
# 5 s to resources.log. Starts and stops only project processes.
set -uo pipefail
cd "$(dirname "$0")/.."
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-6}"
M3_DNA=uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I
VERIFY_NAME=verify-m4 source scripts/lib/verify-harness.sh

NETNS=(unshare --user --map-root-user --net bash -c)
# Chrome refuses to run as (namespace) root with its sandbox on: drop back to the real uid.
AS_USER="unshare --user --map-user=$(id -u) --map-group=$(id -g)"

step 01-build-happ            npm run build:happ
step 02-dna-hash-unchanged    bash -c "h=\$(hc dna hash dnas/site_builder/workdir/site_builder.dna); echo \$h; test \"\$h\" = $M3_DNA"
step 03-dna-reproducible      bash scripts/check-dna-reproducible.sh
step 04-sweettest             npm test
step 05-typecheck             npm run typecheck
step 06-cargo-fmt             cargo fmt --all -- --check
step 07-clippy-wasm           npm run lint:zomes
step 08-unit-vitest           npm run test:unit
step 09-fixtures-stable       bash -c 'node ui/tests/fixtures/archives/generate.ts && git status --porcelain ui/tests/fixtures | tee /dev/stderr | (! grep .)'
step 10-ui-build              npm run build:ui
step 11-e2e-playwright-host   bash -c 'cd ui && npx playwright test'
step 12-contract-real-adapter npx vitest run --config vitest.contract.config.ts
for i in 1 2 3; do step "13-smoke-host-$i"  node scripts/m1-smoke.ts; done
for i in 1 2 3; do step "14-smoke-netns-$i" "${NETNS[@]}" 'ip link set lo up && node scripts/m1-smoke.ts'; done
step 15-auth-regression-host  node scripts/auth-regression.ts 10
step 16-auth-regression-netns "${NETNS[@]}" 'ip link set lo up && node scripts/auth-regression.ts 10'
step 17-e2e-launcher-netns    "${NETNS[@]}" "ip link set lo up && $AS_USER bash -c 'cd ui && npx playwright test --project=launcher'"
step 18-e2e-persistence-offline  "${NETNS[@]}" "ip link set lo up && ip -brief link && $AS_USER bash -c 'cd ui && OPENWEB_EXPECT_OFFLINE=1 npx playwright test --project=persistence'"
step 19-e2e-portability-offline  "${NETNS[@]}" "ip link set lo up && ip -brief link && $AS_USER bash -c 'cd ui && OPENWEB_EXPECT_OFFLINE=1 npx playwright test --project=portability'"
step 20-perf-m3               node scripts/m3-perf.ts --saves 40
step 21-npm-audit             npm audit --omit=optional
advisory 22-cargo-audit-offline bash -c 'command -v cargo-audit >/dev/null || { echo "cargo-audit not installed (user tool)"; exit 77; }; cargo audit --no-fetch --stale'
step 23-dna-hash-final        bash -c "h=\$(hc dna hash dnas/site_builder/workdir/site_builder.dna); echo \$h; test \"\$h\" = $M3_DNA"
verify_finish
