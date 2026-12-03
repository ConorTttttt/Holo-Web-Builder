#!/usr/bin/env bash
# Run a command with a PRIVATE virtual X display (Xvfb from the pinned nixpkgs), for headed
# browser acceptance (actual browser zoom). The owner's desktop session is never used:
# WAYLAND_DISPLAY and DISPLAY are removed, xvfb-run picks a free display, and the child gets
# OPENWEB_XVFB_DISPLAY so tests can refuse any other display.
#
#   bash scripts/run-headed.sh <command> [args...]
set -euo pipefail
cd "$(dirname "$0")/.."
exec nix shell --inputs-from . nixpkgs#xvfb-run nixpkgs#xdotool -c \
  env -u WAYLAND_DISPLAY -u DISPLAY xvfb-run -a -s "-screen 0 1920x1200x24" \
  bash -c 'export OPENWEB_XVFB_DISPLAY="$DISPLAY"; exec "$@"' _ "$@"
