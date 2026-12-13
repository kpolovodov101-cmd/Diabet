#!/bin/zsh
set -eu
cd -- "${0:A:h}"
export LEVEL_PORT="${LEVEL_PORT:-8875}"
exec python3 launch.py
