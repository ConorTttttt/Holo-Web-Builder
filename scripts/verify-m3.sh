#!/usr/bin/env bash
# Milestone 3 full verification. Run inside the pinned dev shell:
#   nix develop -c bash scripts/verify-m3.sh
# Each step's output goes to .dev/logs/verify-m3/<step>.log; a summary line per
# step (exit code, wall time, peak RSS) goes to summary.tsv. Memory and disk are
# sampled every 5 s to resources.log. Starts and stops only project processes.
set -uo pipefail
cd "$(dirname "$0")/.."
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-6}"
OUT=.dev/logs/verify-m3
rm -rf "$OUT" && mkdir -p "$OUT"
printf 'step\texit\twall_s\tpeak_rss_mb\n' > "$OUT/summary.tsv"

( while true; do printf '%s mem_avail_mb=%s disk_avail_gb=%s\n' "$(date +%T)" \
    "$(free -m | awk '/^Mem:/{print $7}')" "$(df -BG --output=avail . | tail -1 | tr -d ' G')"; sleep 5; done ) > "$OUT/resources.log" &
SAMPLER=$!
trap 'kill $SAMPLER 2>/dev/null' EXIT

step() {
  local name=$1; shift
  local start=$SECONDS
  /usr/bin/time -v -o "$OUT/$name.time" "$@" > "$OUT/$name.log" 2>&1
  local code=$?
  local rss=$(awk -F': ' '/Maximum resident/{printf "%.0f", $2/1024}' "$OUT/$name.time")
  printf '%s\t%s\t%s\t%s\n' "$name" "$code" "$((SECONDS - start))" "$rss" | tee -a "$OUT/summary.tsv"
}

NETNS=(unshare --user --map-root-user --net bash -c)
# Chrome refuses to run as (namespace) root with its sandbox on: drop back to the real uid.
AS_USER="unshare --user --map-user=$(id -u) --map-group=$(id -g)"

step 01-build-happ            npm run build:happ
step 02-dna-hash              hc dna hash dnas/site_builder/workdir/site_builder.dna
step 03-dna-reproducible      bash scripts/check-dna-reproducible.sh
step 04-sweettest             npm test
step 05-typecheck             npm run typecheck
step 06-cargo-fmt             cargo fmt --all -- --check
step 07-clippy-wasm           npm run lint:zomes
step 08-unit-vitest           npm run test:unit
step 09-ui-build              npm run build:ui
step 10-e2e-playwright-host   bash -c 'cd ui && npx playwright test'
step 11-contract-real-adapter npx vitest run --config vitest.contract.config.ts
for i in 1 2 3; do step "12-smoke-host-$i"  node scripts/m1-smoke.ts; done
for i in 1 2 3; do step "13-smoke-netns-$i" "${NETNS[@]}" 'ip link set lo up && node scripts/m1-smoke.ts'; done
step 14-auth-regression-host  node scripts/auth-regression.ts 10
step 15-auth-regression-netns "${NETNS[@]}" 'ip link set lo up && node scripts/auth-regression.ts 10'
step 16-e2e-launcher-netns    "${NETNS[@]}" "ip link set lo up && $AS_USER bash -c 'cd ui && npx playwright test --project=launcher'"
step 17-e2e-persistence-offline "${NETNS[@]}" "ip link set lo up && ip -brief link && $AS_USER bash -c 'cd ui && OPENWEB_EXPECT_OFFLINE=1 npx playwright test --project=persistence'"
step 18-perf                  node scripts/m3-perf.ts --saves 40
step 19-npm-audit             npm audit --omit=optional
echo "done; see $OUT"
