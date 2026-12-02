#!/usr/bin/env bash
# List project runtime processes (conductor, Lair, Caddy, bootstrap) that belong to ONE checkout
# and exit 1 if there are any. Used by verify-m6 step 33 ("no processes left").
#
#   bash scripts/lib/check-owned-processes.sh [CHECKOUT_ROOT]   # default: this checkout
#
# A process belongs to the checkout when its command line references "<root>/" (conductor
# configs, Caddy configs and state directories live under <root>/.dev) or its working directory
# is <root> or below it (the bootstrap server's command line carries no path). <root> is the
# physical path with a trailing slash, so /x/openweb-studio never matches /x/openweb-studio-canonical
# and a conductor of ANOTHER installation on the same machine is never reported. Read-only:
# it never signals anything.
set -uo pipefail
root=$(cd "${1:-$(dirname "$0")/../..}" && pwd -P) || exit 2
found=0
for d in /proc/[0-9]*; do
  pid=${d#/proc/}
  [ "$pid" = "$$" ] && continue
  cmd=$( { tr '\0' ' ' < "$d/cmdline"; } 2>/dev/null ) || continue # processes may exit mid-scan
  [ -n "$cmd" ] || continue
  # Match the executable name (first word of argv[0]), never a substring: every path on a host
  # under /mnt/holochain contains "holochain".
  exe=${cmd%% *}
  case "${exe##*/}" in
    holochain|lair-keystore|caddy|kitsune2-bootstrap-srv) ;;
    *) continue ;;
  esac
  cwd=$(readlink "$d/cwd" 2>/dev/null || true)
  owned=0
  case "$cmd" in *"$root/"*) owned=1 ;; esac
  case "$cwd/" in "$root/"*) owned=1 ;; esac
  [ "$owned" = 1 ] || continue
  printf '%s %s\n' "$pid" "${cmd:0:200}"
  found=1
done
exit $found
