#!/usr/bin/env bash
# Milestone 5 architecture-gate verification (feasibility only; changes no product DNA).
#   nix develop -c bash scripts/verify-m5-gate.sh
# Logs: .dev/logs/verify-m5-gate/<step>.log, summary.tsv (exit, wall, peak RSS).
set -uo pipefail
cd "$(dirname "$0")/.."
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-6}"
OUT=.dev/logs/verify-m5-gate
M4_DNA=uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I
EXP=experiments/m5-publishing-feasibility
rm -rf "$OUT" && mkdir -p "$OUT"
printf 'step\texit\twall_s\tpeak_rss_mb\n' > "$OUT/summary.tsv"

step() {
  local name=$1; shift
  local start=$SECONDS
  /usr/bin/time -v -o "$OUT/$name.time" "$@" > "$OUT/$name.log" 2>&1
  local code=$?
  local rss=$(awk -F': ' '/Maximum resident/{printf "%.0f", $2/1024}' "$OUT/$name.time")
  printf '%s\t%s\t%s\t%s\n' "$name" "$code" "$((SECONDS - start))" "$rss" | tee -a "$OUT/summary.tsv"
}

dna_check="h=\$(hc dna hash dnas/site_builder/workdir/site_builder.dna); echo \$h; test \"\$h\" = $M4_DNA"
step 01-build-happ               npm run build:happ
step 02-website-dna-unchanged    bash -c "$dna_check"
step 03-feasibility-build        bash $EXP/build.sh
step 04-feasibility-fmt          cargo fmt --manifest-path $EXP/Cargo.toml --all -- --check
step 05-feasibility-clippy       env ZOME_CARGO_SUBCOMMAND=clippy CARGO_TARGET_DIR="$PWD/target" bash scripts/build-zomes.sh --manifest-path $EXP/Cargo.toml -p pubfeas_integrity -p pubfeas -- -D warnings
for i in 1 2 3; do
  step "06-feasibility-sweettest-$i" env CARGO_TARGET_DIR="$PWD/target" cargo test --manifest-path $EXP/Cargo.toml -p pubfeas --test feasibility -- --test-threads=1 --nocapture
done
for i in 1 2 3; do
  step "07-feasibility-real-process-$i" npx vitest run --config $EXP/vitest.config.ts
done
step 08-website-dna-final        bash -c "$dna_check"
step 09-product-tree-untouched   bash -c 'git status --porcelain dnas workdir ui shared scripts/launcher scripts/lib | tee /dev/stderr | (! grep .)'
echo "done; see $OUT"
