#!/usr/bin/env bash
# Milestone 5 full verification (a superset of verify-m4.sh). Run inside the pinned dev shell:
#   nix develop -c bash scripts/verify-m5.sh
# Each step's output goes to .dev/logs/verify-m5/<step>.log; a summary line per step
# (exit code, wall time, peak RSS) goes to summary.tsv. Memory and disk are sampled every
# 5 s to resources.log. Starts and stops only project processes. Advisory findings are NOT
# resolved by any step exiting 0 (docs/security/advisory-assessment.md §7).
set -uo pipefail
cd "$(dirname "$0")/.."
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-6}"
OUT=.dev/logs/verify-m5
WEB_DNA=uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I
PUB_DNA=uhC0kWmDqBXtUB8gxlMFlWfhg-xXMtBThuhB1vLe7CE8iXS_ZGTDs
EXP=experiments/m5-publishing-feasibility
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
AS_USER="unshare --user --map-user=$(id -u) --map-group=$(id -g)"
hashes="w=\$(hc dna hash dnas/site_builder/workdir/site_builder.dna); p=\$(hc dna hash dnas/publishing/workdir/openweb_publishing.dna); echo website \$w; echo publishing \$p; test \"\$w\" = $WEB_DNA && test \"\$p\" = $PUB_DNA"

step 01-build-happ               npm run build:happ
step 02-dna-hashes               bash -c "$hashes"
step 03-dna-reproducible         bash scripts/check-dna-reproducible.sh
step 04-sweettest                npm test
step 05-typecheck                npm run typecheck
step 06-cargo-fmt                bash -c "cargo fmt --all -- --check && cargo fmt --manifest-path $EXP/Cargo.toml --all -- --check"
step 07-clippy-wasm              npm run lint:zomes -- -- -D warnings
step 08-unit-vitest              npm run test:unit
step 09-fixtures-stable          bash -c 'node ui/tests/fixtures/archives/generate.ts && git status --porcelain ui/tests/fixtures | tee /dev/stderr | (! grep .)'
step 10-ui-build                 npm run build:ui
step 11-e2e-playwright-host      bash -c 'cd ui && npx playwright test'
step 12-contract-and-upgrade     npx vitest run --config vitest.contract.config.ts
for i in 1 2; do step "13-smoke-host-$i"  node scripts/m1-smoke.ts; done
for i in 1 2; do step "14-smoke-netns-$i" "${NETNS[@]}" 'ip link set lo up && node scripts/m1-smoke.ts'; done
step 15-auth-regression-host     node scripts/auth-regression.ts 10
step 16-auth-regression-netns    "${NETNS[@]}" 'ip link set lo up && node scripts/auth-regression.ts 10'
step 17-e2e-launcher-netns       "${NETNS[@]}" "ip link set lo up && $AS_USER bash -c 'cd ui && npx playwright test --project=launcher'"
step 18-e2e-persistence-offline  "${NETNS[@]}" "ip link set lo up && ip -brief link && $AS_USER bash -c 'cd ui && OPENWEB_EXPECT_OFFLINE=1 npx playwright test --project=persistence'"
step 19-e2e-portability-offline  "${NETNS[@]}" "ip link set lo up && ip -brief link && $AS_USER bash -c 'cd ui && OPENWEB_EXPECT_OFFLINE=1 npx playwright test --project=portability'"
step 20-e2e-publishing-offline   "${NETNS[@]}" "ip link set lo up && ip -brief link && $AS_USER bash -c 'cd ui && OPENWEB_EXPECT_OFFLINE=1 npx playwright test --project=publishing'"
step 21-feasibility-and-ordering bash -c "bash $EXP/build.sh && CARGO_TARGET_DIR=\$PWD/target cargo test --manifest-path $EXP/Cargo.toml -p pubfeas --test feasibility --test ordering -- --test-threads=1 --nocapture --skip o5_ --skip o6_ && npx vitest run --config $EXP/vitest.config.ts"
step 22-verifier-cli-fixtures    bash -c 'f=ui/tests/fixtures/verification; n=$(node -e "const e=require(\"./$f/release-evidence.json\");console.log(e.network.publishingDna, e.release.site, e.release.author)"); set -- $n; node scripts/openweb-verify.ts --files $f/release-website.zip --evidence $f/release-evidence.json --network $1 --site $2 --publisher $3; c=$?; echo "exit $c"; test $c -eq 0 && ! node scripts/openweb-verify.ts --files $f/release-website-altered.zip --evidence $f/release-evidence.json --network $1 --site $2 --publisher $3'
step 23-perf-m3                  node scripts/m3-perf.ts --saves 40
step 24-npm-audit                npm audit --omit=optional
step 25-cargo-audit-offline      bash -c 'command -v cargo-audit >/dev/null || { echo "cargo-audit not installed (user tool)"; exit 0; }; cargo audit --no-fetch --stale; true'
step 26-artifact-scan            node scripts/scan-artifacts.ts
step 27-git-history-scan         node --input-type=module -e 'import { execFileSync } from "node:child_process"; import { scanText } from "./scripts/lib/artifact-scan.ts"; const f = scanText(execFileSync("git", ["log","-p","--all","--no-color"], { maxBuffer: 1 << 30, encoding: "utf8" }), "git-history"); console.log(JSON.stringify(f.map((x) => [x.category, x.count]))); process.exit(f.length ? 1 : 0);'
step 28-no-processes-left        bash -c '! pgrep -af "openweb-studio/[.]dev/.*conductor-config"'
step 29-dna-hashes-final         bash -c "$hashes"
echo "done; see $OUT"
