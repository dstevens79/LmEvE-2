#!/usr/bin/env bash
# The complete bootstrap is parsed before switching stdin to the terminal.
lmeve_bootstrap() (
  set -Eeuo pipefail
  umask 022
  case ${1:-} in ''|--preview|--status) ;; *) echo "Usage: bash install.sh [--preview | --status]" >&2; exit 2;; esac
  (( $# <= 1 )) || exit 2
  if [[ ${1:-} != --status ]]; then
    [[ -t 1 ]] || { echo "Open an interactive terminal." >&2; exit 1; }
    if [[ ! -t 0 ]]; then exec </dev/tty; fi
    [[ -t 0 ]] || exit 1
  fi
  local root temp=''
  if [[ -n ${BASH_SOURCE[0]:-} && -f ${BASH_SOURCE[0]} ]]; then
    root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
  else
    temp=$(mktemp -d /tmp/lmeve-source.XXXXXXXX)
    trap 'rm -rf -- "$temp"' EXIT
    root=$temp/source
    mkdir "$root"
    echo "Fetching dstevens79/LmEvE-2 (main)..."
    curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
      --connect-timeout 15 --max-time 180 --retry 2 \
      https://codeload.github.com/dstevens79/LmEvE-2/tar.gz/refs/heads/main -o "$temp/source.tar.gz"
    tar -xzf "$temp/source.tar.gz" --strip-components=1 --no-same-owner -C "$root"
  fi
  [[ -s $root/scripts/installer/launch.sh && -s $root/server/schema/lmeve-schema.sql ]] ||
    { echo "Missing LMeve sources. Run from the repository root or use the one-line command." >&2; exit 1; }
  bash "$root/scripts/installer/launch.sh" "$@"
)
lmeve_bootstrap "$@"
