#!/usr/bin/env bash
# Milestone 4 revision-history benchmark (M4B). Run inside the dev shell:
#   nix develop -c bash scripts/m4-revision-bench.sh <label> [checkpoints]
# Builds the happ (shipped coordinator) and the benchmark-only instrumented
# coordinator (feature io-stats, separate target dir, never packaged), then runs
# the ignored Sweettest `revision_history_benchmark`. Output:
#   .dev/logs/m4/bench-<label>.json and .dev/logs/m4/bench-<label>.log
set -euo pipefail
cd "$(dirname "$0")/.."
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-6}"
label="${1:?label}"
export BENCH_LABEL="$label" BENCH_CHECKPOINTS="${2:-1,10,40,100,500,1000}" BENCH_EXPECT_TARGETED="${BENCH_EXPECT_TARGETED:-1}" BENCH_SITES="${BENCH_SITES:-3}"
mkdir -p .dev/logs/m4
npm run build:happ >/dev/null
npm run build:zomes -- -p site_builder --features io-stats --target-dir target/io-stats >/dev/null 2>&1
# The unmodified M3 coordinator (built once) and its instrumented twin (rebuilt every
# run from the current io.rs, so both twins accept the same measurements).
[ -d .dev/m3-baseline ] || git worktree add -f .dev/m3-baseline m3-private-persistence >/dev/null
( cd .dev/m3-baseline && git checkout -q -- . \
  && { [ -f ../m3-baseline-target/plain/wasm32-unknown-unknown/release/site_builder.wasm ] \
       || bash scripts/build-zomes.sh -p site_builder --target-dir "$PWD/../m3-baseline-target/plain" >/dev/null 2>&1; } \
  && cp ../../dnas/site_builder/zomes/coordinator/site_builder/src/io.rs dnas/site_builder/zomes/coordinator/site_builder/src/io.rs \
  && git apply ../../scripts/m4-baseline-instrumentation.patch \
  && bash scripts/build-zomes.sh -p site_builder --features io-stats --target-dir "$PWD/../m3-baseline-target/io" >/dev/null 2>&1 \
  && git checkout -q -- . )
/usr/bin/time -v -o ".dev/logs/m4/bench-$label.time" \
  cargo test --release -p site_builder --features io-stats --test revision_bench -- --ignored --nocapture --test-threads=1 \
  > ".dev/logs/m4/bench-$label.log" 2>&1
grep -E 'checkpoint|after restart|test result' ".dev/logs/m4/bench-$label.log"
