#!/usr/bin/env bash
# Milestone 6 full verification (a superset of verify-m5.sh). Run inside the pinned dev shell:
#   VERIFY_REQUIRE_CLEAN=1 nix develop -c bash scripts/verify-m6.sh
# Harness: scripts/lib/verify-harness.sh (non-zero exit if any required step fails; one log
# directory per run under .dev/logs/verify-m6/<run>/, never deleted). Starts and stops only
# project processes and project-labelled Docker objects (label openweb.lab=<id>). Advisory
# findings are NOT resolved by any step exiting 0 (docs/security/advisory-assessment.md §7).
set -uo pipefail
cd "$(dirname "$0")/.."
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-6}"
WEB_DNA=uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I
PUB_DNA=uhC0kWmDqBXtUB8gxlMFlWfhg-xXMtBThuhB1vLe7CE8iXS_ZGTDs
EXP=experiments/m5-publishing-feasibility
VERIFY_NAME=verify-m6 source scripts/lib/verify-harness.sh

NETNS=(unshare --user --map-root-user --net bash -c)
AS_USER="unshare --user --map-user=$(id -u) --map-group=$(id -g)"
hashes="w=\$(hc dna hash dnas/site_builder/workdir/site_builder.dna); p=\$(hc dna hash dnas/publishing/workdir/openweb_publishing.dna); echo website \$w; echo publishing \$p; test \"\$w\" = $WEB_DNA && test \"\$p\" = $PUB_DNA"
FIX=ui/tests/fixtures/hosting

# ---- M5 regression set (unchanged) ------------------------------------------------------
step 01-build-happ               npm run build:happ
step 02-dna-hashes-unchanged     bash -c "$hashes"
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
step 22-verifier-cli-fixtures    bash -c 'f=ui/tests/fixtures/verification; n=$(node -e "const e=require(\"./$f/release-evidence.json\");console.log(e.network.publishingDna, e.release.site, e.release.author)"); set -- $n; node scripts/openweb-verify.ts --files $f/release-website.zip --evidence $f/release-evidence.json --network $1 --site $2 --publisher $3; c=$?; echo "exit $c"; o=$(node scripts/openweb-verify.ts --files $f/release-website-altered.zip --evidence $f/release-evidence.json --network $1 --site $2 --publisher $3); a=$?; echo "$o"; echo "altered exit $a"; test $c -eq 0 && test $a -eq 1 && grep -q "file issue:" <<<"$o"'
step 23-perf-m3                  node scripts/m3-perf.ts --saves 40

# ---- Milestone 6: hosting ---------------------------------------------------------------
# The hosting unit/integration suites (real Caddy on loopback) OFFLINE: loopback only.
step 24-hosting-suites-offline   "${NETNS[@]}" "ip link set lo up && ip -brief link && npx vitest run scripts/hosting scripts/lib/lab-bridge.test.ts"
# The OCI image is reproducible (rebuild must give identical output) and is what gets loaded.
step 25-static-host-image        bash -c 'nix build .#static-host-image -o .dev/static-host-image && nix build .#static-host-image --rebuild -o .dev/static-host-image && docker load < .dev/static-host-image && docker image inspect openweb-static-host:m6 --format "{{.Id}} user={{.Config.User}} created={{.Created}}"'
# The whole virtual hosting lab, end to end (UI -> release -> peers incl. official Edge Node
# -> verified deployment -> containers -> browser -> shutdowns -> v2 -> rollback -> tamper/clone).
step 26-e2e-hosting-lab          bash -c 'cd ui && OPENWEB_HOSTING_LAB=1 npx playwright test --project=hosting'
# The deployment CLI on committed fixtures: a real package inspects; stale evidence and an
# editable project are refused with the documented codes.
step 27-host-cli-fixtures        bash -c "node scripts/openweb-host.ts inspect --package $FIX/release-v1-website.zip && ! node scripts/openweb-host.ts inspect --package ui/tests/fixtures/archives/valid/synthetic-bakery.openweb && e=$FIX/host-peer-evidence-v1.json && n=\$(node -e \"const e=require('./'+process.argv[1]);console.log(e.network.publishingDna,e.release.site,e.release.author,e.release.release)\" \$e) && set -- \$n && h=\$(mktemp -d) && o=\$(node scripts/openweb-host.ts deploy --host-root \$h/host --label bakery --package $FIX/release-v1-website.zip --evidence \$e --network \$1 --site \$2 --publisher \$3 --release \$4); c=\$?; echo \"\$o\"; rm -rf \$h; test \$c -eq 1 && grep -q EVIDENCE_STALE <<<\"\$o\""
step 28-no-lab-objects-left      bash -c '! docker ps -aq --filter label=openweb.lab | grep . && ! docker network ls -q --filter label=openweb.lab | grep . && ! docker volume ls -q --filter label=openweb.lab | grep .'

# ---- audits, scans, hygiene --------------------------------------------------------------
step 29-npm-audit                npm audit --omit=optional
advisory 30-cargo-audit-offline  bash -c 'command -v cargo-audit >/dev/null || { echo "cargo-audit not installed (user tool)"; exit 77; }; cargo audit --no-fetch --stale'
step 31-artifact-scan            node scripts/scan-artifacts.ts
step 32-git-history-scan         node --input-type=module -e 'import { execFileSync } from "node:child_process"; import { scanText } from "./scripts/lib/artifact-scan.ts"; const f = scanText(execFileSync("git", ["log","-p","--all","--no-color"], { maxBuffer: 1 << 30, encoding: "utf8" }), "git-history"); console.log(JSON.stringify(f.map((x) => [x.category, x.count]))); process.exit(f.length ? 1 : 0);'
step 33-no-processes-left        bash -c '! pgrep -af "openweb-studio/[.]dev/.*(conductor-config|caddy)"'
step 34-dna-hashes-final         bash -c "$hashes"
verify_finish
