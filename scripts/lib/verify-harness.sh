# Shared verification harness for scripts/verify-*.sh (bash; sourced, never executed).
#
#   VERIFY_NAME=verify-m5 source scripts/lib/verify-harness.sh
#   step     NAME cmd...   # REQUIRED check: non-zero exit => FAIL (exit 77 => SKIP)
#   advisory NAME cmd...   # ADVISORY check: recorded, never changes the overall result
#   skip     NAME REASON   # a check deliberately not run (recorded with its reason)
#   verify_finish          # prints the totals and exits with the overall status
#
# Overall exit status (also written to result.txt):
#   0 PASS        every required step ran and exited 0
#   1 FAIL        at least one required step failed
#   2 INCOMPLETE  no failures, but a required step was skipped (exit 77 or `skip`)
#   3 ABORTED     the script ended without calling verify_finish (crash, `exit`, signal)
#
# Evidence is never overwritten: every run gets its own directory
#   $VERIFY_LOG_ROOT/$VERIFY_NAME/<UTC time>-<commit>[-dirty]/
# holding <step>.log, <step>.time, summary.tsv, resources.log, git-state.txt, result.txt.
# A rerun is a new run in a new directory; earlier runs (and their failures) stay.
# VERIFY_REQUIRE_CLEAN=1 refuses to start from a working tree with uncommitted changes.

: "${VERIFY_NAME:?VERIFY_NAME must be set before sourcing verify-harness.sh}"
VERIFY_LOG_ROOT="${VERIFY_LOG_ROOT:-.dev/logs}"

__vh_commit=$(git rev-parse --short=12 HEAD 2>/dev/null || echo nogit)
__vh_dirty=$(git status --porcelain 2>/dev/null | head -c1)
if [ -n "$__vh_dirty" ] && [ "${VERIFY_REQUIRE_CLEAN:-0}" = 1 ]; then
  echo "verify-harness: VERIFY_REQUIRE_CLEAN=1 but the working tree has uncommitted changes" >&2
  git status --porcelain >&2
  exit 1
fi
__vh_run="$(date -u +%Y%m%dT%H%M%SZ)-${__vh_commit}${__vh_dirty:+-dirty}"
OUT="$VERIFY_LOG_ROOT/$VERIFY_NAME/$__vh_run"
__vh_n=0
while [ -e "$OUT" ]; do __vh_n=$((__vh_n + 1)); OUT="$VERIFY_LOG_ROOT/$VERIFY_NAME/$__vh_run.$__vh_n"; done
mkdir -p "$OUT"
printf '%s\n' "${OUT##*/}" > "$VERIFY_LOG_ROOT/$VERIFY_NAME/LATEST"

{
  echo "run: ${OUT##*/}"
  echo "started_utc: $(date -u +%FT%TZ)"
  echo "head: $(git rev-parse HEAD 2>/dev/null || echo nogit)"
  echo "branch: $(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo nogit)"
  echo "clean_at_start: $([ -z "$__vh_dirty" ] && echo yes || echo no)"
  echo "status_at_start:"; git status --porcelain 2>/dev/null | sed 's/^/  /'
} > "$OUT/git-state.txt"

printf 'step\tkind\tstatus\texit\twall_s\tpeak_rss_mb\n' > "$OUT/summary.tsv"
__vh_pass=0; __vh_fail=0; __vh_skip=0; __vh_adv_pass=0; __vh_adv_fail=0; __vh_adv_skip=0
__vh_failed_steps=""; __vh_skipped_steps=""; __vh_finished=0
declare -A __vh_seen=()

( while true; do printf '%s mem_avail_mb=%s disk_avail_gb=%s\n' "$(date +%T)" \
    "$(free -m | awk '/^Mem:/{print $7}')" "$(df -BG --output=avail . | tail -1 | tr -d ' G')"; sleep 5; done ) > "$OUT/resources.log" 2>/dev/null &
__vh_sampler=$!

__vh_on_exit() {
  local code=$?
  kill "$__vh_sampler" 2>/dev/null
  if [ "$__vh_finished" != 1 ]; then
    echo "ABORTED (exit $code before verify_finish)" > "$OUT/result.txt"
    echo "verify-harness: ABORTED before verify_finish; see $OUT" >&2
    exit 3
  fi
}
trap __vh_on_exit EXIT

__vh_record() { # name kind status exit wall rss
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$@" | tee -a "$OUT/summary.tsv"
}

__vh_run_step() { # kind name cmd...
  local kind=$1 name=$2; shift 2
  if [ -n "${__vh_seen[$name]+x}" ]; then
    # A repeated name would overwrite evidence: treat it as a harness failure.
    __vh_record "$name" "$kind" FAIL duplicate-name 0 0
    __vh_fail=$((__vh_fail + 1)); __vh_failed_steps+=" $name(duplicate)"; return
  fi
  __vh_seen[$name]=1
  local start=$SECONDS code rss status
  /usr/bin/time -v -o "$OUT/$name.time" "$@" > "$OUT/$name.log" 2>&1
  code=$?
  rss=$(awk -F': ' '/Maximum resident/{printf "%.0f", $2/1024}' "$OUT/$name.time" 2>/dev/null)
  if [ "$code" = 0 ]; then status=PASS
  elif [ "$code" = 77 ]; then status=SKIP
  else status=FAIL; fi
  case "$kind/$status" in
    required/PASS) __vh_pass=$((__vh_pass + 1)) ;;
    required/FAIL) __vh_fail=$((__vh_fail + 1)); __vh_failed_steps+=" $name" ;;
    required/SKIP) __vh_skip=$((__vh_skip + 1)); __vh_skipped_steps+=" $name" ;;
    advisory/PASS) __vh_adv_pass=$((__vh_adv_pass + 1)) ;;
    advisory/FAIL) __vh_adv_fail=$((__vh_adv_fail + 1)); status=ADVISORY ;;
    advisory/SKIP) __vh_adv_skip=$((__vh_adv_skip + 1)) ;;
  esac
  __vh_record "$name" "$kind" "$status" "$code" "$((SECONDS - start))" "${rss:-?}"
}

step()     { __vh_run_step required "$@"; }
advisory() { __vh_run_step advisory "$@"; }
skip() { # name reason
  local name=$1; shift
  __vh_seen[$name]=1
  printf 'SKIPPED: %s\n' "$*" > "$OUT/$name.log"
  __vh_skip=$((__vh_skip + 1)); __vh_skipped_steps+=" $name"
  __vh_record "$name" required SKIP - 0 0
}

verify_finish() {
  local result code
  if [ "$__vh_fail" -gt 0 ]; then result=FAIL; code=1
  elif [ "$__vh_skip" -gt 0 ]; then result=INCOMPLETE; code=2
  elif [ "$__vh_pass" -eq 0 ]; then result=INCOMPLETE; code=2
  else result=PASS; code=0; fi
  {
    echo "$result"
    echo "required: $__vh_pass passed, $__vh_fail failed, $__vh_skip skipped"
    echo "advisory: $__vh_adv_pass passed, $__vh_adv_fail reported findings, $__vh_adv_skip skipped"
    [ -n "$__vh_failed_steps" ] && echo "failed:$__vh_failed_steps"
    [ -n "$__vh_skipped_steps" ] && echo "skipped:$__vh_skipped_steps"
    echo "head_at_end: $(git rev-parse HEAD 2>/dev/null || echo nogit)"
    echo "clean_at_end: $([ -z "$(git status --porcelain 2>/dev/null | head -c1)" ] && echo yes || echo no)"
    echo "finished_utc: $(date -u +%FT%TZ)"
  } > "$OUT/result.txt"
  echo "----"; cat "$OUT/result.txt"; echo "logs: $OUT"
  __vh_finished=1
  exit "$code"
}
