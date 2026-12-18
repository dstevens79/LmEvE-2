#!/usr/bin/env bash
set -eu
entry="$(cd -- "$(dirname -- "$0")" && pwd)/installer/setup.sh"
[[ -f $entry ]] || { echo "Run install.sh from the repository root." >&2; exit 1; }
exec bash "$entry" web "$@"
