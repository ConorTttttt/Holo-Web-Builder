#!/usr/bin/env bash
# Milestone 2 full verification. Run inside the pinned dev shell:
#   nix develop -c bash scripts/verify-m2.sh
# Harness: scripts/lib/verify-harness.sh (non-zero exit if any required step fails).
# Each step's output goes to .dev/logs/verify-m2/<run>/<step>.log; a summary line per
# step (exit code, wall time, peak RSS) goes to summary.tsv. Memory and disk are
# sampled every 5 s to resources.log. Starts and stops only project processes.
set -uo pipefail
cd "$(dirname "$0")/.."
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-6}"
VERIFY_NAME=verify-m2 source scripts/lib/verify-harness.sh

NETNS=(unshare --user --map-root-user --net bash -c)

step 01-build-happ          npm run build:happ
step 02-dna-hash            hc dna hash dnas/site_builder/workdir/site_builder.dna
step 03-sweettest           npm test
step 04-typecheck           npm run typecheck
step 05-cargo-fmt           cargo fmt --all -- --check
step 06-clippy-wasm         npm run lint:zomes
step 07-unit-vitest         npm run test:unit
step 08-ui-build            npm run build:ui
step 09-e2e-playwright      bash -c 'cd ui && npx playwright test'
for i in 1 2 3; do step "10-smoke-host-$i"  node scripts/m1-smoke.ts; done
for i in 1 2 3; do step "11-smoke-netns-$i" "${NETNS[@]}" 'ip link set lo up && node scripts/m1-smoke.ts'; done
step 12-auth-regression-host  node scripts/auth-regression.ts 10
step 13-auth-regression-netns "${NETNS[@]}" 'ip link set lo up && node scripts/auth-regression.ts 10'
# Chrome refuses to run as (namespace) root with its sandbox on, so drop back to the
# real uid in a nested user namespace after bringing loopback up.
step 14-e2e-launcher-netns    "${NETNS[@]}" "ip link set lo up && unshare --user --map-user=$(id -u) --map-group=$(id -g) bash -c 'cd ui && npx playwright test --project=launcher'"
step 15-npm-audit             npm audit --omit=optional
verify_finish
